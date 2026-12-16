import { z } from "zod";
import type { Role } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, forbidden, notFound, rule, validation } from "@/lib/errors";
import { automationActor, type Actor } from "@/modules/platform/context";
import { can, isCeo } from "@/modules/platform/permissions/check";
import { recordAudit } from "@/modules/platform/audit/service";
import { storeFile } from "@/modules/platform/files/service";
import { getUsersBasic, listActiveUsersBasic, usersWithPermission } from "@/modules/platform/users/service";
import { checkAutomationGate } from "@/modules/platform/switches/service";
import { projectPeopleForSafety } from "@/modules/ops/interface";
import { EMPLOYEE, isStaffReader, normalize, safetyGuard, STAFF_READ } from "./access";

/**
 * Certification register. Expiry dates are only what is recorded from the certificate — never calculated or assumed.
 * Required qualifications exist only when management records them. Nothing assigns anyone to hazardous work.
 */
const MANAGE = "safety.certifications.manage";

const dateOrNull = z.union([z.coerce.date(), z.literal("")]).optional().nullable().transform((d) => (d instanceof Date && !isNaN(d.getTime()) ? d : null));
const certInput = z.object({
  name: z.string().trim().min(2, "Name the certification.").max(200),
  issuer: z.string().trim().max(200).optional().nullable().transform((s) => s || null),
  number: z.string().trim().max(100).optional().nullable().transform((s) => s || null),
  completedOn: dateOrNull,
  expiresOn: dateOrNull,
  notes: z.string().trim().max(2000).optional().nullable().transform((s) => s || null),
});

/** Managers record anyone's certification; employees may submit their own for verification. */
export async function addCertification(actor: Actor, userId: string, raw: z.input<typeof certInput> & { file?: { bytes: Buffer; filename: string } | null }) {
  const own = userId === actor.userId;
  await safetyGuard(actor, own ? [MANAGE, EMPLOYEE, ...STAFF_READ] : MANAGE, "safety.certification.add");
  const d = certInput.parse(raw);
  if (d.completedOn && d.expiresOn && d.expiresOn < d.completedOn) throw validation("The expiry date is before the completion date.");
  const [u] = await getUsersBasic([userId]);
  if (!u) throw notFound("Person");
  const file = raw.file ? await storeFile(actor, { bytes: raw.file.bytes, filename: raw.file.filename, ownerModule: "safety" }) : null;
  return db.$transaction(async (tx) => {
    const c = await tx.sfyCertification.create({ data: { ...d, userId, fileId: file?.id ?? null, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.certification.add", entityType: "SfyCertification", entityId: c.id, after: { ...d, userId, fileId: file?.id ?? null, sha256: file?.sha256 ?? null }, result: "SUCCESS" });
    return c;
  });
}

/** Editing details returns the record to Unverified: a verification covers exactly what was checked. */
export async function updateCertification(actor: Actor, id: string, raw: z.input<typeof certInput> & { expectedVersion: number; file?: { bytes: Buffer; filename: string } | null }) {
  await safetyGuard(actor, MANAGE, "safety.certification.update");
  const d = certInput.parse(raw);
  const file = raw.file ? await storeFile(actor, { bytes: raw.file.bytes, filename: raw.file.filename, ownerModule: "safety" }) : null;
  return db.$transaction(async (tx) => {
    const before = await tx.sfyCertification.findUnique({ where: { id } });
    if (!before) throw notFound("Certification");
    const u = await tx.sfyCertification.updateMany({ where: { id, version: Number(raw.expectedVersion) }, data: { ...d, ...(file ? { fileId: file.id } : {}), verification: "UNVERIFIED", verifiedById: null, verifiedAt: null, verificationNote: null, version: { increment: 1 } } });
    if (!u.count) throw conflict("Changed by someone else. Reload and try again.");
    await recordAudit(tx, actor, { module: "safety", action: "safety.certification.update", entityType: "SfyCertification", entityId: id, before, after: { ...d, fileId: file?.id ?? before.fileId }, result: "SUCCESS" });
  });
}

export async function verifyCertification(actor: Actor, id: string, input: { decision: "VERIFIED" | "REJECTED"; note?: string | null; expectedVersion: number }) {
  await safetyGuard(actor, MANAGE, "safety.certification.verify");
  const c = await db.sfyCertification.findUnique({ where: { id } });
  if (!c) throw notFound("Certification");
  if (c.userId === actor.userId) throw forbidden("You cannot verify your own certification.");
  if (input.decision === "VERIFIED" && !c.fileId) throw rule("Attach the certificate before verifying it.");
  if (input.decision === "REJECTED" && !input.note?.trim()) throw validation("Say why it is rejected.");
  await db.$transaction(async (tx) => {
    const u = await tx.sfyCertification.updateMany({ where: { id, version: Number(input.expectedVersion) }, data: { verification: input.decision, verifiedById: actor.userId, verifiedAt: new Date(), verificationNote: input.note?.trim() || null, version: { increment: 1 } } });
    if (!u.count) throw conflict("Changed meanwhile. Review it again.");
    await recordAudit(tx, actor, { module: "safety", action: "safety.certification.verify", entityType: "SfyCertification", entityId: id, after: { decision: input.decision, note: input.note?.trim() || null }, result: "SUCCESS" });
  });
}

export async function setCertificationArchived(actor: Actor, id: string, archived: boolean, reason: string) {
  await safetyGuard(actor, MANAGE, "safety.certification.archive");
  if (!reason?.trim()) throw validation("Give a reason.");
  await db.$transaction(async (tx) => {
    await tx.sfyCertification.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await recordAudit(tx, actor, { module: "safety", action: archived ? "safety.certification.archive" : "safety.certification.restore", entityType: "SfyCertification", entityId: id, reason, result: "SUCCESS" });
  });
}

export async function myCertifications(actor: Actor) {
  await safetyGuard(actor, [EMPLOYEE, ...STAFF_READ], "safety.certification.mine");
  return db.sfyCertification.findMany({ where: { userId: actor.userId!, archivedAt: null }, orderBy: { createdAt: "desc" } });
}

// ── Requirements ──

const reqInput = z.object({ name: z.string().trim().min(2).max(200), role: z.string().optional().nullable().transform((s) => s || null), projectId: z.string().optional().nullable().transform((s) => s || null), notes: z.string().trim().max(1000).optional().nullable().transform((s) => s || null) });

export async function addRequirement(actor: Actor, raw: z.input<typeof reqInput>) {
  const d = reqInput.parse(raw);
  await safetyGuard(actor, MANAGE, "safety.requirement.add", d.projectId);
  if (!d.role && !d.projectId) throw validation("Choose a role or a project the requirement applies to.");
  if (d.role && !["EXECUTIVE", "MANAGER", "FINANCE", "ESTIMATOR", "C_AREA", "FIELD"].includes(d.role)) throw validation("Unknown role.");
  return db.$transaction(async (tx) => {
    const r = await tx.sfyRequirement.create({ data: { name: d.name, role: d.role as Role | null, projectId: d.projectId, notes: d.notes, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.requirement.add", entityType: "SfyRequirement", entityId: r.id, after: d, result: "SUCCESS" });
    return r;
  });
}

export async function removeRequirement(actor: Actor, id: string, reason: string) {
  await safetyGuard(actor, MANAGE, "safety.requirement.remove");
  if (!reason?.trim()) throw validation("Give a reason.");
  await db.$transaction(async (tx) => {
    await tx.sfyRequirement.update({ where: { id }, data: { removedAt: new Date() } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.requirement.remove", entityType: "SfyRequirement", entityId: id, reason, result: "SUCCESS" });
  });
}

export type CertState = "VALID" | "NO_EXPIRY_RECORDED" | "EXPIRING" | "EXPIRED" | "UNVERIFIED" | "REJECTED" | "MISSING";

export function certState(c: { verification: string; expiresOn: Date | null } | null, today: Date, withinDays: number): CertState {
  if (!c) return "MISSING";
  if (c.verification === "REJECTED") return "REJECTED";
  if (c.expiresOn && c.expiresOn < today) return "EXPIRED";
  if (c.verification !== "VERIFIED") return "UNVERIFIED";
  if (c.expiresOn && c.expiresOn.getTime() - today.getTime() <= withinDays * 86400_000) return "EXPIRING";
  return c.expiresOn ? "VALID" : "NO_EXPIRY_RECORDED";
}

/** Missing, expired and upcoming items against the recorded requirements, plus every recorded certification. */
export async function certificationRegister(actor: Actor, f: { projectId?: string; withinDays?: number; userId?: string } = {}) {
  await safetyGuard(actor, [MANAGE, ...STAFF_READ], "safety.certification.register", f.projectId);
  const within = Math.min(Math.max(f.withinDays ?? 30, 1), 365);
  const today = new Date(new Date().toISOString().slice(0, 10));
  const reqs = await db.sfyRequirement.findMany({ where: { removedAt: null, ...(f.projectId ? { projectId: f.projectId } : {}) }, orderBy: { name: "asc" } });
  const users = await listActiveUsersBasic();
  const people = new Map<string, string[]>(); // requirement id → user ids
  for (const r of reqs) {
    if (r.projectId) people.set(r.id, await projectPeopleForSafety(r.projectId).catch(() => []));
    else people.set(r.id, users.filter((u) => u.role === r.role).map((u) => u.id));
  }
  const certs = await db.sfyCertification.findMany({ where: { archivedAt: null, ...(f.userId ? { userId: f.userId } : {}) }, orderBy: { createdAt: "desc" } });
  const names = Object.fromEntries(users.map((u) => [u.id, u.name]));
  const rows: { requirementId: string; requirement: string; projectId: string | null; role: string | null; userId: string; userName: string; certificationId: string | null; state: CertState; expiresOn: Date | null }[] = [];
  for (const r of reqs) {
    for (const uid of people.get(r.id) ?? []) {
      if (f.userId && uid !== f.userId) continue;
      const match = certs.filter((c) => c.userId === uid && normalize(c.name) === normalize(r.name)).sort((a, b) => (b.expiresOn?.getTime() ?? Infinity) - (a.expiresOn?.getTime() ?? Infinity))[0] ?? null;
      rows.push({ requirementId: r.id, requirement: r.name, projectId: r.projectId, role: r.role, userId: uid, userName: names[uid] ?? "—", certificationId: match?.id ?? null, state: certState(match, today, within), expiresOn: match?.expiresOn ?? null });
    }
  }
  return {
    withinDays: within,
    requirements: reqs,
    rows,
    certifications: certs.map((c) => ({ ...c, userName: names[c.userId] ?? "—", state: certState(c, today, within) })),
  };
}

// ── Reminder rules and the reminder automation (internal, in-app only) ──

const ruleInput = z.object({ kind: z.enum(["TRAINING_DUE", "CERT_EXPIRY"]), daysBefore: z.coerce.number().int().min(0).max(365), notifyManagers: z.boolean().default(false) });

export async function addReminderRule(actor: Actor, raw: z.input<typeof ruleInput>) {
  await safetyGuard(actor, [MANAGE, "safety.training.manage"], "safety.reminder_rule.add");
  const d = ruleInput.parse(raw);
  return db.$transaction(async (tx) => {
    const r = await tx.sfyReminderRule.create({ data: { ...d, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.reminder_rule.add", entityType: "SfyReminderRule", entityId: r.id, after: d, result: "SUCCESS" });
    return r;
  });
}

export async function removeReminderRule(actor: Actor, id: string) {
  await safetyGuard(actor, [MANAGE, "safety.training.manage"], "safety.reminder_rule.remove");
  await db.$transaction(async (tx) => {
    await tx.sfyReminderRule.update({ where: { id }, data: { removedAt: new Date() } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.reminder_rule.remove", entityType: "SfyReminderRule", entityId: id, result: "SUCCESS" });
  });
}

export async function listReminderRules(actor: Actor) {
  await safetyGuard(actor, [MANAGE, "safety.training.manage", ...STAFF_READ], "safety.reminder_rule.list");
  return db.sfyReminderRule.findMany({ where: { removedAt: null }, orderBy: { createdAt: "asc" } });
}

/**
 * Worker step (automation.safety.reminders, default OFF). Creates in-app notices only — no email, SMS or points —
 * and never changes training, certification or assignment records. One notice per person, item, due date and rule.
 */
export async function runSafetyReminders(now = new Date()) {
  const gate = await checkAutomationGate("automation.safety.reminders");
  if (!gate.allowed) return { ran: false, reason: gate.reason, created: 0 };
  const rules = await db.sfyReminderRule.findMany({ where: { removedAt: null } });
  if (!rules.length) return { ran: true, reason: "no rules configured", created: 0 };
  const today = new Date(now.toISOString().slice(0, 10));
  const managers = (await usersWithPermission(["safety.training.manage", MANAGE])).map((u) => u.id);
  const notices: { userId: string; kind: string; refId: string; dueOn: Date; ruleId: string; message: string }[] = [];
  for (const r of rules) {
    const horizon = new Date(today.getTime() + r.daysBefore * 86400_000);
    if (r.kind === "TRAINING_DUE") {
      const due = await db.sfyAssignment.findMany({ where: { cancelledAt: null, dueDate: { not: null, lte: horizon }, course: { archivedAt: null } }, include: { course: { select: { title: true } } } });
      const done = new Set((await db.sfyCompletion.findMany({ where: { userId: { in: due.map((d) => d.userId) } }, select: { userId: true, courseId: true } })).map((c) => `${c.userId}:${c.courseId}`));
      for (const a of due.filter((x) => !done.has(`${x.userId}:${x.courseId}`))) {
        const msg = `Training "${a.course.title}" is due ${a.dueDate!.toISOString().slice(0, 10)}.`;
        for (const uid of [a.userId, ...(r.notifyManagers ? managers : [])]) notices.push({ userId: uid, kind: "TRAINING_DUE", refId: a.id, dueOn: a.dueDate!, ruleId: r.id, message: msg });
      }
    } else {
      const exp = await db.sfyCertification.findMany({ where: { archivedAt: null, expiresOn: { not: null, lte: horizon } } });
      for (const c of exp) {
        const msg = `Certification "${c.name}" ${c.expiresOn! < today ? "expired" : "expires"} ${c.expiresOn!.toISOString().slice(0, 10)}.`;
        for (const uid of [c.userId, ...(r.notifyManagers ? managers : [])]) notices.push({ userId: uid, kind: "CERT_EXPIRY", refId: c.id, dueOn: c.expiresOn!, ruleId: r.id, message: msg });
      }
    }
  }
  const res = notices.length ? await db.sfyNotice.createMany({ data: notices, skipDuplicates: true }) : { count: 0 };
  if (res.count) await recordAudit(db, automationActor("automation.safety.reminders", "1.0.0"), { module: "safety", action: "safety.reminders.run", after: { created: res.count, rules: rules.length }, result: "SUCCESS" });
  return { ran: true, reason: null, created: res.count };
}

export async function myNotices(actor: Actor) {
  if (!actor.userId) return [];
  return db.sfyNotice.findMany({ where: { userId: actor.userId, readAt: null }, orderBy: { dueOn: "asc" }, take: 50 });
}

export async function markNoticeRead(actor: Actor, id: string) {
  await db.sfyNotice.updateMany({ where: { id, userId: actor.userId ?? "" }, data: { readAt: new Date() } });
}

/** Certificate files: the holder and safety staff. */
export async function canAccessCertFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const c = await db.sfyCertification.findFirst({ where: { fileId } });
  if (!c) return null;
  return c.userId === actor.userId || isStaffReader(actor) || isCeo(actor) || can(actor, MANAGE);
}
