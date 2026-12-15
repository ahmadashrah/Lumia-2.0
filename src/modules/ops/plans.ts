import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import { parseDateOnly, toDateOnlyString } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { opsGuard, visibleProjectIds, MANAGEMENT_PERMS } from "./access";
import { invalidateTranslations, planDraftTranslations, planTaskKey, TRANSLATION_LANGUAGES } from "./translations";

export const ACK_STATEMENT = "I have read and understood this daily work plan.";

const taskInput = z.object({
  description: z.string().trim().min(1).max(1000),
  workArea: z.string().trim().max(200).optional().transform((s) => s || null),
  priority: z.enum(["HIGH", "MEDIUM", "LOW"]).default("MEDIUM"),
  expectedOutcome: z.string().trim().max(1000).optional().transform((s) => s || null),
  assigneeIds: z.array(z.string()).default([]),
});

export const planInput = z.object({
  siteId: z.string().optional().transform((s) => s || null),
  notes: z.string().trim().max(4000).optional().transform((s) => s || null),
  assigneeIds: z.array(z.string()).max(200).default([]),
  documentIds: z.array(z.string()).max(100).default([]),
  tasks: z.array(taskInput).max(100).default([]),
  /** Language the manager wrote the plan in (translations are entered separately). */
  contentLanguage: z.string().optional().transform((l) => (l && TRANSLATION_LANGUAGES.includes(l) ? l : undefined)),
});

export type PlanTranslations = Record<string, { notes?: string; tasks: Record<number, { description?: string; workArea?: string; expectedOutcome?: string }> }>;

export interface PlanSnapshot {
  projectId: string;
  projectName: string;
  siteId: string | null;
  siteName: string | null;
  siteAddress: string | null;
  planDate: string;
  notes: string | null;
  assignees: Array<{ id: string; name: string }>;
  tasks: Array<{ description: string; workArea: string | null; priority: string; expectedOutcome: string | null; assignees: string[] }>;
  documents: Array<{ id: string; title: string; category: string }>;
  /** Added with the employee portal; absent in older snapshots (treated as English, no translations). */
  contentLanguage?: string;
  translations?: PlanTranslations;
  responsibleManager?: { id: string; name: string };
}

export async function createPlan(actor: Actor, projectId: string, planDate: string, input: z.input<typeof planInput> = {}) {
  await opsGuard(actor, "ops.plans.manage", "plan.create", projectId);
  const date = parseDateOnly(planDate);
  const data = planInput.parse(input);
  return db.$transaction(async (tx) => {
    const plan = await tx.opsDailyPlan.create({ data: { projectId, siteId: data.siteId, planDate: date, notes: data.notes, contentLanguage: data.contentLanguage ?? "en", createdById: actor.userId! } });
    await writePlanContent(tx, plan.id, projectId, data);
    await recordAudit(tx, actor, { module: "ops", action: "plan.create", entityType: "OpsDailyPlan", entityId: plan.id, after: { projectId, planDate, ...data }, result: "SUCCESS" });
    return plan;
  });
}

async function writePlanContent(tx: Prisma.TransactionClient, planId: string, projectId: string, data: z.output<typeof planInput>) {
  if (data.siteId && !(await tx.opsSite.findFirst({ where: { id: data.siteId, projectId } }))) throw validation("Site does not belong to this project.");
  const users = await getUsersBasic(data.assigneeIds);
  if (users.length !== new Set(data.assigneeIds).size || users.some((u) => u.status !== "ACTIVE")) throw validation("All assigned employees must be active users.");
  for (const t of data.tasks) if (t.assigneeIds.some((id) => !data.assigneeIds.includes(id))) throw validation("Task assignees must be assigned to the plan.");
  if (data.documentIds.length) {
    const n = await tx.opsDocument.count({ where: { id: { in: data.documentIds }, projectId } });
    if (n !== new Set(data.documentIds).size) throw validation("Documents must belong to this project.");
  }
  await tx.opsPlanTask.deleteMany({ where: { planId } });
  await tx.opsPlanAssignee.deleteMany({ where: { planId } });
  await tx.opsPlanDocument.deleteMany({ where: { planId } });
  if (data.tasks.length) await tx.opsPlanTask.createMany({ data: data.tasks.map((t, i) => ({ ...t, planId, sortOrder: i })) });
  if (data.assigneeIds.length) await tx.opsPlanAssignee.createMany({ data: [...new Set(data.assigneeIds)].map((userId) => ({ planId, userId })) });
  if (data.documentIds.length) await tx.opsPlanDocument.createMany({ data: [...new Set(data.documentIds)].map((opsDocumentId) => ({ planId, opsDocumentId })) });
}

/**
 * Edit plan content. Edits to a published plan do NOT change what employees see until the
 * plan is re-published (which creates a new version and requires new acknowledgements).
 */
export async function updatePlan(actor: Actor, planId: string, expectedVersion: number, input: z.input<typeof planInput>) {
  const plan = await db.opsDailyPlan.findUnique({ where: { id: planId } });
  if (!plan) throw notFound("Plan");
  await opsGuard(actor, "ops.plans.manage", "plan.update", plan.projectId);
  if (plan.status === "CANCELLED") throw rule("A cancelled plan cannot be edited.");
  const data = planInput.parse(input);
  const oldTasks = await db.opsPlanTask.findMany({ where: { planId }, orderBy: { sortOrder: "asc" } });
  return db.$transaction(async (tx) => {
    const r = await tx.opsDailyPlan.updateMany({ where: { id: planId, version: expectedVersion }, data: { siteId: data.siteId, notes: data.notes, contentLanguage: data.contentLanguage, hasUnpublishedChanges: true, version: { increment: 1 } } });
    if (r.count === 0) throw conflict("This plan was changed by someone else. Reload and try again.");
    // A translation must always match its original: drop translations whose original text changed.
    if (data.contentLanguage && data.contentLanguage !== plan.contentLanguage) {
      await invalidateTranslations(tx, "PLAN", planId);
      await invalidateTranslations(tx, "PLAN_TASK", { startsWith: `${planId}:` });
    } else {
      if ((plan.notes ?? null) !== data.notes) await invalidateTranslations(tx, "PLAN", planId, "notes");
      const n = Math.max(oldTasks.length, data.tasks.length);
      for (let i = 0; i < n; i++) {
        const o = oldTasks[i];
        const t = data.tasks[i];
        for (const f of ["description", "workArea", "expectedOutcome"] as const) {
          if (!o || !t || (o[f] ?? null) !== (t[f] ?? null)) await invalidateTranslations(tx, "PLAN_TASK", planTaskKey(planId, i), f);
        }
      }
    }
    await writePlanContent(tx, planId, plan.projectId, data);
    await recordAudit(tx, actor, { module: "ops", action: "plan.update", entityType: "OpsDailyPlan", entityId: planId, after: data, result: "SUCCESS" });
  });
}

export async function publishPlan(actor: Actor, planId: string, changeNote?: string) {
  const plan = await db.opsDailyPlan.findUnique({
    where: { id: planId },
    include: { tasks: { orderBy: { sortOrder: "asc" } }, assignees: true, documents: true, project: { select: { name: true } } },
  });
  if (!plan) throw notFound("Plan");
  await opsGuard(actor, "ops.plans.manage", "plan.publish", plan.projectId);
  if (plan.status === "CANCELLED") throw rule("A cancelled plan cannot be published.");
  if (plan.status === "PUBLISHED" && !plan.hasUnpublishedChanges) throw rule("There are no changes to publish.");
  if (plan.tasks.length === 0) throw validation("Add at least one task before publishing.");
  if (plan.assignees.length === 0) throw validation("Assign at least one employee before publishing.");
  if (plan.publishedVersion > 0 && !changeNote?.trim()) throw validation("Describe what changed in this revision.");
  const users = await getUsersBasic(plan.assignees.map((a) => a.userId));
  const site = plan.siteId ? await db.opsSite.findUnique({ where: { id: plan.siteId } }) : null;
  const docs = plan.documents.length ? await db.opsDocument.findMany({ where: { id: { in: plan.documents.map((d) => d.opsDocumentId) } } }) : [];
  const nameOf = (id: string) => users.find((u) => u.id === id)?.name ?? "Unknown";
  const draftTr = await planDraftTranslations(planId);
  const translations: PlanTranslations = {};
  for (const [lang, tr] of Object.entries(draftTr)) {
    if (lang === plan.contentLanguage) continue;
    if (tr.notes || Object.keys(tr.tasks).length) translations[lang] = { ...(tr.notes ? { notes: tr.notes } : {}), tasks: tr.tasks };
  }
  const snapshot: PlanSnapshot = {
    projectId: plan.projectId,
    projectName: plan.project.name,
    siteId: plan.siteId,
    siteName: site?.name ?? null,
    siteAddress: site ? [site.addressLine1, site.addressLine2, site.city, site.region, site.postalCode].filter(Boolean).join(", ") : null,
    planDate: toDateOnlyString(plan.planDate)!,
    notes: plan.notes,
    assignees: plan.assignees.map((a) => ({ id: a.userId, name: nameOf(a.userId) })),
    tasks: plan.tasks.map((t) => ({ description: t.description, workArea: t.workArea, priority: t.priority, expectedOutcome: t.expectedOutcome, assignees: t.assigneeIds.map(nameOf) })),
    documents: docs.map((d) => ({ id: d.id, title: d.title, category: d.category })),
    contentLanguage: plan.contentLanguage,
    translations,
    responsibleManager: { id: actor.userId!, name: actor.name },
  };
  return db.$transaction(async (tx) => {
    const version = plan.publishedVersion + 1;
    const r = await tx.opsDailyPlan.updateMany({ where: { id: planId, publishedVersion: plan.publishedVersion }, data: { status: "PUBLISHED", publishedVersion: version, hasUnpublishedChanges: false, version: { increment: 1 } } });
    if (r.count === 0) throw conflict("The plan was published concurrently. Reload and try again.");
    await tx.opsPlanVersion.create({ data: { planId, version, snapshot: snapshot as unknown as Prisma.InputJsonValue, changeNote: changeNote?.trim() || null, publishedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: version === 1 ? "plan.publish" : "plan.republish", entityType: "OpsDailyPlan", entityId: planId, after: { version, snapshot }, reason: changeNote, result: "SUCCESS" });
    return { version };
  });
}

export async function cancelPlan(actor: Actor, planId: string, reason: string) {
  const plan = await db.opsDailyPlan.findUnique({ where: { id: planId } });
  if (!plan) throw notFound("Plan");
  await opsGuard(actor, "ops.plans.manage", "plan.cancel", plan.projectId);
  if (!reason?.trim()) throw validation("A reason is required.");
  await db.$transaction(async (tx) => {
    await tx.opsDailyPlan.update({ where: { id: planId }, data: { status: "CANCELLED", version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "ops", action: "plan.cancel", entityType: "OpsDailyPlan", entityId: planId, reason, result: "SUCCESS" });
  });
}

async function latestVersion(planId: string) {
  return db.opsPlanVersion.findFirst({ where: { planId }, orderBy: { version: "desc" } });
}

/**
 * Employee acknowledgement of the CURRENT published version. Records identity, timestamp, version, IP and device.
 * Acknowledging an outdated version is refused so revised plans always require a fresh acknowledgement.
 */
export async function acknowledgePlan(actor: Actor, planId: string, version: number, meta: { ip?: string | null; userAgent?: string | null } = {}) {
  const plan = await db.opsDailyPlan.findUnique({ where: { id: planId } });
  if (!plan) throw notFound("Plan");
  await opsGuard(actor, "ops.field.use", "plan.acknowledge", plan.projectId);
  if (plan.status !== "PUBLISHED") throw rule("This plan is not published.");
  if (version !== plan.publishedVersion) throw conflict("This plan has been revised. Please read the latest version before acknowledging.");
  const v = await latestVersion(planId);
  const snap = v?.snapshot as unknown as PlanSnapshot | undefined;
  if (!snap?.assignees.some((a) => a.id === actor.userId)) throw rule("You are not assigned to this plan.");
  const existing = await db.opsPlanAck.findUnique({ where: { planId_version_userId: { planId, version, userId: actor.userId! } } });
  if (existing) return existing;
  return db.$transaction(async (tx) => {
    const ack = await tx.opsPlanAck.create({ data: { planId, version, userId: actor.userId!, statement: ACK_STATEMENT, ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null } });
    await recordAudit(tx, actor, { module: "ops", action: "plan.acknowledge", entityType: "OpsDailyPlan", entityId: planId, after: { version, statement: ACK_STATEMENT }, result: "SUCCESS" });
    return ack;
  });
}

export async function getPlan(actor: Actor, planId: string) {
  const plan = await db.opsDailyPlan.findUnique({
    where: { id: planId },
    include: { tasks: { orderBy: { sortOrder: "asc" } }, assignees: true, documents: true, versions: { orderBy: { version: "desc" } }, acks: { orderBy: { acknowledgedAt: "desc" } }, project: { select: { id: true, name: true, code: true } } },
  });
  if (!plan) throw notFound("Plan");
  await opsGuard(actor, MANAGEMENT_PERMS, "plan.view", plan.projectId);
  const current = plan.versions[0];
  const snap = current?.snapshot as unknown as PlanSnapshot | undefined;
  const acked = new Set(plan.acks.filter((a) => a.version === plan.publishedVersion).map((a) => a.userId));
  const missing = snap ? snap.assignees.filter((a) => !acked.has(a.id)) : [];
  const users = await getUsersBasic([...new Set([...plan.assignees.map((a) => a.userId), ...plan.acks.map((a) => a.userId), ...plan.versions.map((v) => v.publishedById)])]);
  return { plan, current: snap ?? null, missingAcks: missing, users };
}

/** Published plans (latest version) for an employee on a date. */
export async function myPlans(actor: Actor, date: Date) {
  await opsGuard(actor, "ops.field.use", "plan.mine");
  const plans = await db.opsDailyPlan.findMany({
    // Filter by the published snapshot below, not by draft assignees.
    where: { planDate: date, status: "PUBLISHED" },
    include: { versions: { orderBy: { version: "desc" }, take: 1 }, acks: { where: { userId: actor.userId! } } },
  });
  return plans
    .map((p) => {
      const snap = p.versions[0]?.snapshot as unknown as PlanSnapshot | undefined;
      // Only show if the employee is in the latest PUBLISHED version (draft edits are invisible).
      if (!snap || !snap.assignees.some((a) => a.id === actor.userId)) return null;
      return { id: p.id, version: p.publishedVersion, snapshot: snap, acknowledged: p.acks.some((a) => a.version === p.publishedVersion), publishedAt: p.versions[0].publishedAt };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export async function listPlans(actor: Actor, opts: { from: Date; to: Date; projectId?: string }) {
  await opsGuard(actor, MANAGEMENT_PERMS, "plan.list", opts.projectId);
  const ids = await visibleProjectIds(actor);
  const plans = await db.opsDailyPlan.findMany({
    where: { planDate: { gte: opts.from, lte: opts.to }, ...(opts.projectId ? { projectId: opts.projectId } : ids === "all" ? {} : { projectId: { in: ids } }) },
    include: { project: { select: { name: true, code: true } }, versions: { orderBy: { version: "desc" }, take: 1 }, acks: true, assignees: true, tasks: { select: { id: true } } },
    orderBy: [{ planDate: "desc" }, { createdAt: "desc" }],
  });
  return plans.map((p) => {
    const snap = p.versions[0]?.snapshot as unknown as PlanSnapshot | undefined;
    const acked = new Set(p.acks.filter((a) => a.version === p.publishedVersion).map((a) => a.userId));
    const missing = p.status === "PUBLISHED" && snap ? snap.assignees.filter((a) => !acked.has(a.id)) : [];
    return { ...p, missingAcks: missing, ackedCount: acked.size, assigneeCount: snap?.assignees.length ?? p.assignees.length };
  });
}

/** Missing acknowledgements across all visible published plans for a date (management + CEO dashboard). */
export async function missingAcknowledgements(actor: Actor, date: Date) {
  const plans = await listPlans(actor, { from: date, to: date });
  return plans.filter((p) => p.status === "PUBLISHED" && p.missingAcks.length > 0).map((p) => ({ planId: p.id, project: p.project.name, version: p.publishedVersion, missing: p.missingAcks }));
}

/**
 * Field view of a plan: only the latest PUBLISHED version, only for employees named in it.
 * Includes the employee's acknowledgement state for that exact version and the revision note.
 */
export async function getMyPlan(actor: Actor, planId: string) {
  const plan = await db.opsDailyPlan.findUnique({
    where: { id: planId },
    include: { versions: { orderBy: { version: "desc" }, take: 1 }, acks: { where: { userId: actor.userId ?? "" }, orderBy: { version: "desc" } } },
  });
  if (!plan) throw notFound("Plan");
  await opsGuard(actor, "ops.field.use", "plan.view_mine", plan.projectId);
  const v = plan.versions[0];
  const snap = v?.snapshot as unknown as PlanSnapshot | undefined;
  if (plan.status !== "PUBLISHED" || !snap || !snap.assignees.some((a) => a.id === actor.userId)) throw notFound("Plan");
  const ack = plan.acks.find((a) => a.version === plan.publishedVersion) ?? null;
  const previouslyAcked = !ack && plan.acks.length > 0;
  const docs = snap.documents.length
    ? await db.opsDocument.findMany({ where: { id: { in: snap.documents.map((d) => d.id) }, projectId: plan.projectId }, include: { revisions: { orderBy: { revision: "desc" }, take: 1 } } })
    : [];
  // An open clarification request for THIS version (it is not an acknowledgement).
  const question = await db.opsMessageThread.findFirst({ where: { employeeId: actor.userId!, planId, planVersion: plan.publishedVersion }, orderBy: { createdAt: "desc" }, select: { id: true, status: true } });
  const publisher = snap.responsibleManager ?? (await getUsersBasic([v.publishedById]).then(([u]) => (u ? { id: u.id, name: u.name } : null)));
  return {
    question,
    responsibleManager: publisher,
    id: plan.id,
    projectId: plan.projectId,
    version: plan.publishedVersion,
    snapshot: snap,
    changeNote: v.changeNote,
    publishedAt: v.publishedAt,
    acknowledgedAt: ack?.acknowledgedAt ?? null,
    previouslyAcked,
    documents: docs.map((d) => ({ id: d.id, title: d.title, category: d.category, fileId: d.revisions[0]?.fileId ?? null, label: d.revisions[0]?.label ?? null, revision: d.revisions[0]?.revision ?? null })),
  };
}
