import { z } from "zod";
import type { OpsThreadCategory, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { forbidden, notFound, rule } from "@/lib/errors";
import { todayDateOnly } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { can, canAny, isCeo, recordDenied, requireCeo } from "@/modules/platform/permissions/check";
import { getUsersBasic } from "@/modules/platform/users/service";
import { assertModuleEnabled } from "@/modules/platform/switches/service";
import { opsGuard, MANAGEMENT_PERMS } from "./access";
import { myPlans, type PlanSnapshot } from "./plans";

/**
 * Internal employee ↔ management communication (OPS amendment V2.1).
 * Every message is written by a person. Nothing is sent outside Lumia (no email, SMS or WhatsApp),
 * and messages are append-only (database trigger).
 */
export const THREAD_CATEGORIES = ["WORK_INSTRUCTIONS", "PLAN_QUESTION", "SITE_PROBLEM", "MATERIALS", "SAFETY", "SCORE_CLARIFICATION", "PHOTO_CORRECTION", "OTHER"] as const;
const MANAGER_ROLES = ["MANAGER", "SUPERINTENDENT"] as const;

const startInput = z.object({
  category: z.enum(THREAD_CATEGORIES),
  projectId: z.string().optional().transform((s) => s || null),
  subject: z.string().trim().max(160).optional().transform((s) => s || ""),
  body: z.string().trim().min(1).max(4000),
  planId: z.string().optional().transform((s) => s || null),
  scoreEntryId: z.string().optional().transform((s) => s || null),
  photoId: z.string().optional().transform((s) => s || null),
});
const bodyInput = z.string().trim().min(1).max(4000);

type Thread = Prisma.OpsMessageThreadGetPayload<object>;

/** Projects the staff member manages (active MANAGER/SUPERINTENDENT membership). */
async function managedProjectIds(userId: string) {
  const m = await db.opsProjectMember.findMany({ where: { userId, removedAt: null, role: { in: [...MANAGER_ROLES] } }, select: { projectId: true } });
  return m.map((x) => x.projectId);
}

/** Staff side: who may read and answer a thread. */
async function staffCanAccess(actor: Actor, t: Thread): Promise<boolean> {
  if (!actor.userId) return false;
  if (isCeo(actor) || can(actor, "ops.messages.manage")) return true;
  if (!canAny(actor, MANAGEMENT_PERMS)) return false;
  if (t.projectId && (await managedProjectIds(actor.userId)).includes(t.projectId)) return true;
  if (t.planId) {
    const v = await db.opsPlanVersion.findFirst({ where: { planId: t.planId, publishedById: actor.userId }, select: { id: true } });
    if (v) return true;
  }
  if (t.scoreEntryId) {
    const e = await db.opsScoreEntry.findUnique({ where: { id: t.scoreEntryId }, select: { responsibleUserId: true } });
    if (e?.responsibleUserId === actor.userId) return true;
  }
  return false;
}

async function loadThreadFor(actor: Actor, threadId: string): Promise<{ thread: Thread; side: "employee" | "staff" }> {
  await assertModuleEnabled("ops");
  const thread = await db.opsMessageThread.findUnique({ where: { id: threadId } });
  if (!thread) throw notFound("Conversation");
  if (thread.employeeId === actor.userId && can(actor, "ops.field.use")) return { thread, side: "employee" };
  if (await staffCanAccess(actor, thread)) return { thread, side: "staff" };
  await recordDenied(actor, { module: "ops", action: "message.thread.view", entityType: "OpsMessageThread", entityId: threadId, reason: "not a participant" });
  throw notFound("Conversation");
}

/** Employee starts a conversation. Related plan / point / photo must belong to the employee. */
export async function startThread(actor: Actor, input: z.input<typeof startInput>) {
  await opsGuard(actor, "ops.field.use", "message.thread.start");
  const data = startInput.parse(input);
  if (data.projectId) await opsGuard(actor, "ops.field.use", "message.thread.start", data.projectId);
  let planVersion: number | null = null;
  let projectId = data.projectId;
  if (data.planId) {
    const plan = await db.opsDailyPlan.findUnique({ where: { id: data.planId }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
    const snap = plan?.versions[0]?.snapshot as unknown as PlanSnapshot | undefined;
    if (!plan || plan.status !== "PUBLISHED" || !snap?.assignees.some((a) => a.id === actor.userId)) throw notFound("Plan");
    planVersion = plan.publishedVersion;
    projectId = plan.projectId;
  }
  if (data.scoreEntryId) {
    const e = await db.opsScoreEntry.findUnique({ where: { id: data.scoreEntryId } });
    if (!e || e.userId !== actor.userId) throw notFound("Point entry");
  }
  if (data.photoId) {
    const ph = await db.opsPhoto.findUnique({ where: { id: data.photoId } });
    if (!ph || ph.uploadedById !== actor.userId) throw notFound("Photo");
    projectId = ph.projectId;
  }
  if (projectId && projectId !== data.projectId) await opsGuard(actor, "ops.field.use", "message.thread.start", projectId);
  const subject = data.subject || data.body.slice(0, 80);
  return db.$transaction(async (tx) => {
    const thread = await tx.opsMessageThread.create({
      data: { employeeId: actor.userId!, projectId, category: data.category as OpsThreadCategory, subject, planId: data.planId, planVersion, scoreEntryId: data.scoreEntryId, photoId: data.photoId },
    });
    await tx.opsMessage.create({ data: { threadId: thread.id, authorId: actor.userId!, body: data.body } });
    await tx.opsThreadRead.create({ data: { threadId: thread.id, userId: actor.userId!, lastReadAt: new Date() } });
    await recordAudit(tx, actor, {
      module: "ops",
      action: data.category === "PLAN_QUESTION" ? "plan.clarification_request" : data.category === "SCORE_CLARIFICATION" ? "score.clarification_request" : data.category === "PHOTO_CORRECTION" ? "photo.correction_request" : "message.thread.start",
      entityType: "OpsMessageThread",
      entityId: thread.id,
      after: { category: data.category, projectId, planId: data.planId, planVersion, scoreEntryId: data.scoreEntryId, photoId: data.photoId, length: data.body.length },
      result: "SUCCESS",
    });
    return thread;
  });
}

export async function postMessage(actor: Actor, threadId: string, body: string) {
  const { thread, side } = await loadThreadFor(actor, threadId);
  const text = bodyInput.parse(body);
  if (thread.status !== "OPEN") throw rule("This conversation is closed.");
  return db.$transaction(async (tx) => {
    const now = new Date();
    const msg = await tx.opsMessage.create({ data: { threadId, authorId: actor.userId!, body: text } });
    await tx.opsMessageThread.update({ where: { id: threadId }, data: { lastMessageAt: now } });
    await tx.opsThreadRead.upsert({ where: { threadId_userId: { threadId, userId: actor.userId! } }, create: { threadId, userId: actor.userId!, lastReadAt: now }, update: { lastReadAt: now } });
    await recordAudit(tx, actor, { module: "ops", action: side === "staff" ? "message.reply" : "message.post", entityType: "OpsMessageThread", entityId: threadId, after: { messageId: msg.id, length: text.length }, result: "SUCCESS" });
    return msg;
  });
}

export async function closeThread(actor: Actor, threadId: string) {
  const { thread, side } = await loadThreadFor(actor, threadId);
  if (side !== "staff") throw forbidden();
  if (thread.status !== "OPEN") return;
  await db.$transaction(async (tx) => {
    await tx.opsMessageThread.update({ where: { id: threadId }, data: { status: "CLOSED", closedAt: new Date(), closedById: actor.userId } });
    await recordAudit(tx, actor, { module: "ops", action: "message.thread.close", entityType: "OpsMessageThread", entityId: threadId, result: "SUCCESS" });
  });
}

/** Thread with messages; marks it read for the viewer. */
export async function getThread(actor: Actor, threadId: string) {
  const { thread, side } = await loadThreadFor(actor, threadId);
  const messages = await db.opsMessage.findMany({ where: { threadId }, orderBy: { createdAt: "asc" } });
  const project = thread.projectId ? await db.opsProject.findUnique({ where: { id: thread.projectId }, select: { name: true, code: true } }) : null;
  const users = await getUsersBasic([...new Set([thread.employeeId, ...messages.map((m) => m.authorId)])]);
  const now = new Date();
  await db.opsThreadRead.upsert({ where: { threadId_userId: { threadId, userId: actor.userId! } }, create: { threadId, userId: actor.userId!, lastReadAt: now }, update: { lastReadAt: now } });
  return {
    thread,
    side,
    project,
    employeeName: users.find((u) => u.id === thread.employeeId)?.name ?? "—",
    messages: messages.map((m) => ({ ...m, authorName: users.find((u) => u.id === m.authorId)?.name ?? "—", mine: m.authorId === actor.userId })),
  };
}

async function withUnread(actor: Actor, threads: Thread[]) {
  const reads = threads.length ? await db.opsThreadRead.findMany({ where: { userId: actor.userId!, threadId: { in: threads.map((t) => t.id) } } }) : [];
  const lastOther = threads.length
    ? await db.opsMessage.groupBy({ by: ["threadId"], where: { threadId: { in: threads.map((t) => t.id) }, authorId: { not: actor.userId! } }, _max: { createdAt: true } })
    : [];
  return threads.map((t) => {
    const read = reads.find((r) => r.threadId === t.id)?.lastReadAt;
    const other = lastOther.find((o) => o.threadId === t.id)?._max.createdAt;
    return { ...t, unread: Boolean(other && (!read || other > read)) };
  });
}

/** Employee's own conversations. */
export async function myThreads(actor: Actor) {
  await opsGuard(actor, "ops.field.use", "message.thread.list_mine");
  const threads = await db.opsMessageThread.findMany({ where: { employeeId: actor.userId! }, orderBy: { lastMessageAt: "desc" }, take: 100 });
  return withUnread(actor, threads);
}

/** Staff inbox: conversations the actor may answer. */
export async function staffInbox(actor: Actor, opts: { status?: "OPEN" | "CLOSED" } = {}) {
  await assertModuleEnabled("ops");
  if (!(isCeo(actor) || can(actor, "ops.messages.manage") || canAny(actor, MANAGEMENT_PERMS))) {
    await recordDenied(actor, { module: "ops", action: "message.inbox", reason: "missing management permission" });
    throw forbidden();
  }
  const status = opts.status ?? "OPEN";
  let where: Prisma.OpsMessageThreadWhereInput = { status };
  if (!(isCeo(actor) || can(actor, "ops.messages.manage"))) {
    const [projects, plans, entries] = await Promise.all([
      managedProjectIds(actor.userId!),
      db.opsPlanVersion.findMany({ where: { publishedById: actor.userId! }, select: { planId: true }, distinct: ["planId"] }),
      db.opsScoreEntry.findMany({ where: { responsibleUserId: actor.userId! }, select: { id: true } }),
    ]);
    where = { status, OR: [{ projectId: { in: projects } }, { planId: { in: plans.map((p) => p.planId) } }, { scoreEntryId: { in: entries.map((e) => e.id) } }] };
  }
  const threads = await db.opsMessageThread.findMany({ where, orderBy: { lastMessageAt: "desc" }, take: 200 });
  const users = await getUsersBasic([...new Set(threads.map((t) => t.employeeId))]);
  const projectIds = [...new Set(threads.map((t) => t.projectId).filter((x): x is string => Boolean(x)))];
  const projects = projectIds.length ? await db.opsProject.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [];
  return (await withUnread(actor, threads)).map((t) => ({ ...t, employeeName: users.find((u) => u.id === t.employeeId)?.name ?? "—", projectName: projects.find((p) => p.id === t.projectId)?.name ?? null }));
}

export async function staffUnreadCount(actor: Actor): Promise<number> {
  try {
    return (await staffInbox(actor)).filter((t) => t.unread).length;
  } catch {
    return 0;
  }
}

/** Badge counts for the employee portal. */
export async function portalBadges(actor: Actor) {
  if (!can(actor, "ops.field.use")) return { unreadMessages: 0, plansToConfirm: 0 };
  const [threads, plans] = await Promise.all([myThreads(actor), myPlans(actor, todayDateOnly())]);
  return { unreadMessages: threads.filter((t) => t.unread).length, plansToConfirm: plans.filter((p) => !p.acknowledged).length };
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

/** Contacts an employee may see: managers/superintendents of their projects, CEO-approved company contacts. */
export async function employeeContacts(actor: Actor) {
  await opsGuard(actor, "ops.field.use", "contacts.view");
  const today = todayDateOnly();
  const [assignments, memberships, plans] = await Promise.all([
    db.opsAssignment.findMany({ where: { userId: actor.userId!, cancelledAt: null, endDate: { gte: today } }, select: { projectId: true } }),
    db.opsProjectMember.findMany({ where: { userId: actor.userId!, removedAt: null }, select: { projectId: true } }),
    myPlans(actor, today),
  ]);
  const projectIds = [...new Set([...assignments.map((a) => a.projectId), ...memberships.map((m) => m.projectId), ...plans.map((p) => p.snapshot.projectId)])];
  const projects = projectIds.length
    ? await db.opsProject.findMany({ where: { id: { in: projectIds }, status: { in: ["ACTIVE", "PENDING_SETUP", "ON_HOLD"] } }, include: { members: { where: { removedAt: null, role: { in: [...MANAGER_ROLES] } } } }, orderBy: { name: "asc" } })
    : [];
  const staffIds = [...new Set(projects.flatMap((p) => p.members.map((m) => m.userId)))];
  const [users, consents, company] = await Promise.all([
    getUsersBasic(staffIds),
    db.opsContactConsent.findMany({ where: { userId: { in: staffIds }, sharePhone: true } }),
    db.opsPortalContact.findMany({ where: { archivedAt: null }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
  ]);
  const shared = new Set(consents.map((c) => c.userId));
  return {
    projects: projects.map((p) => ({
      projectId: p.id,
      projectName: p.name,
      people: p.members
        .map((m) => ({ m, u: users.find((u) => u.id === m.userId && u.status === "ACTIVE") }))
        .filter((x) => x.u)
        .map(({ m, u }) => ({ userId: u!.id, name: u!.name, role: m.role as "MANAGER" | "SUPERINTENDENT", phone: shared.has(u!.id) ? u!.phone : null })),
    })),
    company: company.map((c) => ({ id: c.id, name: c.name, title: c.title, phone: c.phone, email: c.email })),
  };
}

/** A staff member allows (or withdraws) showing their phone number to field employees. Self or CEO. */
export async function setContactConsent(actor: Actor, userId: string, sharePhone: boolean) {
  await assertModuleEnabled("ops");
  if (userId !== actor.userId) await requireCeo(actor, { module: "ops", action: "contact.consent.set", entityType: "User", entityId: userId });
  await db.$transaction(async (tx) => {
    await tx.opsContactConsent.upsert({ where: { userId }, create: { userId, sharePhone, setById: actor.userId! }, update: { sharePhone, setById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "contact.consent.set", entityType: "User", entityId: userId, after: { sharePhone }, result: "SUCCESS" });
  });
}

export async function getContactConsent(userId: string) {
  return (await db.opsContactConsent.findUnique({ where: { userId } }))?.sharePhone ?? false;
}

const contactInput = z.object({
  name: z.string().trim().min(2).max(120),
  title: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(40).optional().transform((s) => s || null),
  email: z.string().trim().max(200).optional().transform((s) => s || null).pipe(z.string().email().nullable()),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
});

export async function listPortalContacts(actor: Actor) {
  await requireCeo(actor, { module: "ops", action: "portal_contact.list" });
  return db.opsPortalContact.findMany({ orderBy: [{ archivedAt: "asc" }, { sortOrder: "asc" }, { name: "asc" }] });
}

/** CEO only: approve a company contact shown to every field employee. */
export async function addPortalContact(actor: Actor, input: z.input<typeof contactInput>) {
  await requireCeo(actor, { module: "ops", action: "portal_contact.add" });
  await assertModuleEnabled("ops");
  const data = contactInput.parse(input);
  return db.$transaction(async (tx) => {
    const c = await tx.opsPortalContact.create({ data: { ...data, approvedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "portal_contact.add", entityType: "OpsPortalContact", entityId: c.id, after: data, result: "SUCCESS" });
    return c;
  });
}

export async function archivePortalContact(actor: Actor, contactId: string) {
  await requireCeo(actor, { module: "ops", action: "portal_contact.archive", entityType: "OpsPortalContact", entityId: contactId });
  await db.$transaction(async (tx) => {
    const c = await tx.opsPortalContact.update({ where: { id: contactId }, data: { archivedAt: new Date() } });
    await recordAudit(tx, actor, { module: "ops", action: "portal_contact.archive", entityType: "OpsPortalContact", entityId: contactId, before: { name: c.name, title: c.title }, result: "SUCCESS" });
  });
}
