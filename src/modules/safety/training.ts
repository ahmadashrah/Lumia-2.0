import { z } from "zod";
import type { Prisma, Role, SfyAttemptStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, forbidden, notFound, rule, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { can, isCeo } from "@/modules/platform/permissions/check";
import { recordAudit } from "@/modules/platform/audit/service";
import { storeFile } from "@/modules/platform/files/service";
import { getUsersBasic, listActiveUsersBasic } from "@/modules/platform/users/service";
import { projectPeopleForSafety } from "@/modules/ops/interface";
import { EMPLOYEE, isStaffReader, safetyGuard, STAFF_READ } from "./access";
import { confirmSigner, contentHash, recordSignature } from "./signatures";

/**
 * Training centre. Internal completion is an internal record only — never an external certification.
 * Objective questions are graded by conventional logic; written answers by a person. Nothing here touches points.
 */
const MANAGE = "safety.training.manage";
const LEARN = [EMPLOYEE, ...STAFF_READ];

export const questionSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,40}$/i),
  type: z.enum(["MC", "TF", "WRITTEN"]),
  prompt: z.string().trim().min(3).max(2000),
  options: z.array(z.string().trim().min(1).max(500)).max(10).optional(),
  /** MC: index of the correct option. TF: true/false. WRITTEN: none (human graded). */
  answer: z.union([z.number().int().min(0), z.boolean()]).optional(),
  points: z.number().int().min(1).max(100).default(1),
  photoFileId: z.string().optional(),
  translations: z.record(z.string(), z.object({ prompt: z.string().max(2000), options: z.array(z.string().max(500)).optional() })).optional(),
});
export type Question = z.infer<typeof questionSchema>;

const questionsSchema = z.array(questionSchema).max(100).superRefine((qs, ctx) => {
  const ids = new Set<string>();
  qs.forEach((q, i) => {
    if (ids.has(q.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: `Duplicate question id ${q.id}.` });
    ids.add(q.id);
    if (q.type === "MC" && (!q.options || q.options.length < 2 || typeof q.answer !== "number" || q.answer >= q.options.length)) ctx.addIssue({ code: "custom", path: [i], message: `Question ${i + 1}: multiple choice needs at least two options and the correct one.` });
    if (q.type === "TF" && typeof q.answer !== "boolean") ctx.addIssue({ code: "custom", path: [i], message: `Question ${i + 1}: choose whether the statement is true or false.` });
  });
});

const courseInput = z.object({
  title: z.string().trim().min(3).max(200),
  topic: z.string().trim().min(2).max(80),
  renewalMonths: z.coerce.number().int().min(1).max(120).optional().nullable().or(z.literal("").transform(() => null)),
});

export async function createCourse(actor: Actor, raw: z.input<typeof courseInput>) {
  await safetyGuard(actor, MANAGE, "safety.course.create");
  const d = courseInput.parse(raw);
  return db.$transaction(async (tx) => {
    const c = await tx.sfyCourse.create({ data: { title: d.title, topic: d.topic, renewalMonths: d.renewalMonths ?? null, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.course.create", entityType: "SfyCourse", entityId: c.id, after: d, result: "SUCCESS" });
    return c;
  });
}

export async function updateCourseSettings(actor: Actor, id: string, raw: z.input<typeof courseInput>) {
  await safetyGuard(actor, MANAGE, "safety.course.update");
  const d = courseInput.parse(raw);
  return db.$transaction(async (tx) => {
    const before = await tx.sfyCourse.findUnique({ where: { id } });
    if (!before) throw notFound("Course");
    await tx.sfyCourse.update({ where: { id }, data: { title: d.title, topic: d.topic, renewalMonths: d.renewalMonths ?? null } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.course.update", entityType: "SfyCourse", entityId: id, before, after: d, result: "SUCCESS" });
  });
}

const versionInput = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(5000).optional().nullable().transform((s) => s || null),
  instructions: z.string().trim().max(10000).optional().nullable().transform((s) => s || null),
  translations: z.record(z.string(), z.object({ title: z.string().max(200).optional(), description: z.string().max(5000).optional(), instructions: z.string().max(10000).optional() })).optional(),
  readingRevisionIds: z.array(z.string()).max(30).default([]),
  keepMediaFileIds: z.array(z.string()).max(30).default([]),
  questions: questionsSchema.default([]),
  passScore: z.coerce.number().int().min(1).max(100).optional().nullable(),
  maxAttempts: z.coerce.number().int().min(1).max(20).optional().nullable(),
  changeNote: z.string().trim().max(1000).optional().nullable().transform((s) => s || null),
});

/** Publish an immutable course version. Reading must be approved safety document revisions. */
export async function publishCourseVersion(actor: Actor, courseId: string, raw: z.input<typeof versionInput> & { media?: { bytes: Buffer; filename: string }[] }) {
  await safetyGuard(actor, MANAGE, "safety.course.publish");
  const d = versionInput.parse(raw);
  const course = await db.sfyCourse.findUnique({ where: { id: courseId }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  if (!course) throw notFound("Course");
  if (course.archivedAt) throw rule("Restore the course first.");
  if (d.questions.length && !d.passScore) throw validation("Set the pass score for the test.");
  const revs = d.readingRevisionIds.length ? await db.sfyDocumentRevision.findMany({ where: { id: { in: d.readingRevisionIds } } }) : [];
  if (revs.length !== new Set(d.readingRevisionIds).size || revs.some((r) => r.status !== "APPROVED")) throw validation("Required reading must be current approved safety documents.");
  const prevMedia = course.versions[0]?.mediaFileIds ?? [];
  if (d.keepMediaFileIds.some((id) => !prevMedia.includes(id))) throw validation("Unknown media file.");
  const added: string[] = [];
  for (const f of raw.media ?? []) {
    const s = await storeFile(actor, { bytes: f.bytes, filename: f.filename, ownerModule: "safety", allowVideo: true });
    if (!["image", "video"].some((k) => s.mimeType.startsWith(k))) throw validation(`"${s.originalName}": course media must be photos or videos.`);
    added.push(s.id);
  }
  const media = [...d.keepMediaFileIds, ...added];
  for (const q of d.questions) if (q.photoFileId && !media.includes(q.photoFileId)) throw validation(`Question ${q.id}: its photo must be one of the course media.`);
  return db.$transaction(async (tx) => {
    const v = await tx.sfyCourseVersion.create({
      data: { courseId, version: (course.versions[0]?.version ?? 0) + 1, title: d.title, description: d.description, instructions: d.instructions, translations: (d.translations ?? undefined) as Prisma.InputJsonValue | undefined, readingRevisionIds: d.readingRevisionIds, mediaFileIds: media, questions: d.questions.length ? (d.questions as unknown as Prisma.InputJsonValue) : undefined, passScore: d.questions.length ? d.passScore! : null, maxAttempts: d.questions.length ? (d.maxAttempts ?? null) : null, publishedById: actor.userId!, changeNote: d.changeNote },
    });
    await tx.sfyCourse.update({ where: { id: courseId }, data: { title: d.title } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.course.publish", entityType: "SfyCourse", entityId: courseId, after: { version: v.version, questions: d.questions.length, passScore: v.passScore, maxAttempts: v.maxAttempts, reading: d.readingRevisionIds, media, changeNote: d.changeNote }, result: "SUCCESS" });
    return v;
  });
}

/** Management decision after a material procedure change: earlier completions stop counting; retraining and a retest are needed. */
export async function requireRetraining(actor: Actor, courseId: string, reason: string) {
  await safetyGuard(actor, MANAGE, "safety.course.requalify");
  if (!reason?.trim() || reason.trim().length < 5) throw validation("Explain why retraining is required.");
  await db.$transaction(async (tx) => {
    await tx.sfyCourse.update({ where: { id: courseId }, data: { requalifyAfter: new Date(), requalifyReason: reason.trim() } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.course.requalify", entityType: "SfyCourse", entityId: courseId, reason: reason.trim(), result: "SUCCESS" });
  });
}

export async function setCourseArchived(actor: Actor, id: string, archived: boolean, reason: string) {
  await safetyGuard(actor, MANAGE, "safety.course.archive");
  if (!reason?.trim()) throw validation("Give a reason.");
  await db.$transaction(async (tx) => {
    await tx.sfyCourse.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await recordAudit(tx, actor, { module: "safety", action: archived ? "safety.course.archive" : "safety.course.restore", entityType: "SfyCourse", entityId: id, reason, result: "SUCCESS" });
  });
}

// ── Assignments ──

const assignInput = z.object({
  via: z.enum(["USER", "ROLE", "PROJECT"]),
  userIds: z.array(z.string()).max(500).default([]),
  role: z.string().optional().nullable(),
  projectId: z.string().optional().nullable(),
  activity: z.string().trim().max(120).optional().nullable().transform((s) => s || null),
  dueDate: z.union([z.coerce.date(), z.literal("")]).optional().nullable().transform((x) => (x instanceof Date && !isNaN(x.getTime()) ? x : null)),
});

export async function assignCourse(actor: Actor, courseId: string, raw: z.input<typeof assignInput>) {
  const d = assignInput.parse(raw);
  await safetyGuard(actor, MANAGE, "safety.course.assign", d.via === "PROJECT" ? d.projectId : null);
  const course = await db.sfyCourse.findUnique({ where: { id: courseId }, include: { versions: { take: 1 } } });
  if (!course || course.archivedAt) throw notFound("Course");
  if (!course.versions.length) throw rule("Publish the course before assigning it.");
  let userIds: string[] = [];
  let viaRef: string | null = null;
  if (d.via === "USER") userIds = d.userIds;
  else if (d.via === "ROLE") {
    const roles = ["EXECUTIVE", "MANAGER", "FINANCE", "ESTIMATOR", "C_AREA", "FIELD"];
    if (!d.role || !roles.includes(d.role)) throw validation("Choose a role.");
    userIds = (await listActiveUsersBasic([d.role as Role])).map((u) => u.id);
    viaRef = d.role;
  } else {
    if (!d.projectId) throw validation("Choose a project.");
    userIds = await projectPeopleForSafety(d.projectId);
    viaRef = d.projectId;
  }
  const active = (await getUsersBasic([...new Set(userIds)])).filter((u) => u.status === "ACTIVE" && u.role !== "CEO").map((u) => u.id);
  if (!active.length) throw validation("Nobody matches this assignment.");
  const existing = new Set((await db.sfyAssignment.findMany({ where: { courseId, userId: { in: active }, cancelledAt: null }, select: { userId: true } })).map((a) => a.userId));
  const fresh = active.filter((u) => !existing.has(u));
  await db.$transaction(async (tx) => {
    if (fresh.length) await tx.sfyAssignment.createMany({ data: fresh.map((userId) => ({ courseId, userId, via: d.via, viaRef, activity: d.activity, dueDate: d.dueDate, assignedById: actor.userId! })) });
    await recordAudit(tx, actor, { module: "safety", action: "safety.course.assign", entityType: "SfyCourse", entityId: courseId, after: { via: d.via, viaRef, activity: d.activity, dueDate: d.dueDate, assigned: fresh, alreadyAssigned: [...existing] }, result: "SUCCESS" });
  });
  return { assigned: fresh.length, alreadyAssigned: existing.size };
}

export async function cancelAssignment(actor: Actor, id: string, reason: string) {
  await safetyGuard(actor, MANAGE, "safety.assignment.cancel");
  if (!reason?.trim()) throw validation("Give a reason.");
  await db.$transaction(async (tx) => {
    const u = await tx.sfyAssignment.updateMany({ where: { id, cancelledAt: null }, data: { cancelledAt: new Date(), cancelReason: reason.trim() } });
    if (!u.count) throw conflict("Already cancelled.");
    await recordAudit(tx, actor, { module: "safety", action: "safety.assignment.cancel", entityType: "SfyAssignment", entityId: id, reason, result: "SUCCESS" });
  });
}

// ── Status ──

export type TrainingStatus = "COMPLETED" | "DUE" | "OVERDUE" | "RETRAINING_REQUIRED" | "RENEWAL_DUE" | "AWAITING_GRADING" | "NO_ATTEMPTS_LEFT";

function addMonths(d: Date, m: number) {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + m);
  return x;
}

type CourseLite = { id: string; requalifyAfter: Date | null; renewalMonths: number | null };
type VersionLite = { id: string; questions: unknown; maxAttempts: number | null };

export function computeStatus(course: CourseLite, current: VersionLite | null, a: { dueDate: Date | null }, completions: { completedAt: Date }[], attempts: { courseVersionId: string; status: SfyAttemptStatus; submittedAt: Date }[], now = new Date()): { status: TrainingStatus; validUntil: Date | null; lastCompletedAt: Date | null } {
  const valid = completions.filter((c) => !course.requalifyAfter || c.completedAt > course.requalifyAfter).sort((x, y) => y.completedAt.getTime() - x.completedAt.getTime());
  const last = valid[0] ?? null;
  const anyEarlier = completions.length > 0;
  if (last) {
    const until = course.renewalMonths ? addMonths(last.completedAt, course.renewalMonths) : null;
    if (!until || until > now) return { status: "COMPLETED", validUntil: until, lastCompletedAt: last.completedAt };
    return { status: "RENEWAL_DUE", validUntil: until, lastCompletedAt: last.completedAt };
  }
  const mine = current ? attempts.filter((t) => t.courseVersionId === current.id && (!course.requalifyAfter || t.submittedAt > course.requalifyAfter)) : [];
  if (mine.some((t) => t.status === "AWAITING_GRADING")) return { status: "AWAITING_GRADING", validUntil: null, lastCompletedAt: null };
  if (current?.maxAttempts && Array.isArray(current.questions) && mine.length >= current.maxAttempts && !mine.some((t) => t.status === "PASSED")) return { status: "NO_ATTEMPTS_LEFT", validUntil: null, lastCompletedAt: null };
  if (anyEarlier) return { status: "RETRAINING_REQUIRED", validUntil: null, lastCompletedAt: completions[0]!.completedAt };
  if (a.dueDate && a.dueDate < new Date(now.toISOString().slice(0, 10))) return { status: "OVERDUE", validUntil: null, lastCompletedAt: null };
  return { status: "DUE", validUntil: null, lastCompletedAt: null };
}

async function statusRows(where: Prisma.SfyAssignmentWhereInput) {
  const rows = await db.sfyAssignment.findMany({ where: { ...where, cancelledAt: null, course: { archivedAt: null } }, include: { course: { include: { versions: { orderBy: { version: "desc" }, take: 1 } } } }, orderBy: { assignedAt: "desc" }, take: 2000 });
  const users = [...new Set(rows.map((r) => r.userId))];
  const courses = [...new Set(rows.map((r) => r.courseId))];
  const [completions, attempts] = await Promise.all([
    db.sfyCompletion.findMany({ where: { userId: { in: users }, courseId: { in: courses } }, orderBy: { completedAt: "desc" } }),
    db.sfyTestAttempt.findMany({ where: { userId: { in: users }, courseVersion: { courseId: { in: courses } } }, select: { userId: true, courseVersionId: true, status: true, submittedAt: true, scorePercent: true, courseVersion: { select: { courseId: true } } } }),
  ]);
  return rows.map((a) => {
    const cur = a.course.versions[0] ?? null;
    const st = computeStatus(a.course, cur, a, completions.filter((c) => c.userId === a.userId && c.courseId === a.courseId), attempts.filter((t) => t.userId === a.userId && t.courseVersion.courseId === a.courseId));
    return { ...a, current: cur, ...st };
  });
}

/** Training matrix for managers (optionally one course or one project's people). */
export async function trainingMatrix(actor: Actor, f: { courseId?: string; projectId?: string; userId?: string } = {}) {
  await safetyGuard(actor, [MANAGE, ...STAFF_READ], "safety.training.matrix", f.projectId);
  const people = f.projectId ? await projectPeopleForSafety(f.projectId) : null;
  const rows = await statusRows({ ...(f.courseId ? { courseId: f.courseId } : {}), ...(f.userId ? { userId: f.userId } : {}), ...(people ? { userId: { in: people } } : {}) });
  const names = Object.fromEntries((await getUsersBasic([...new Set(rows.map((r) => r.userId))])).map((u) => [u.id, u.name]));
  return rows.map((r) => ({ ...r, userName: names[r.userId] ?? "—" }));
}

export async function myTraining(actor: Actor) {
  await safetyGuard(actor, LEARN, "safety.training.mine");
  return statusRows({ userId: actor.userId! });
}

export async function listCourses(actor: Actor, opts: { includeArchived?: boolean } = {}) {
  await safetyGuard(actor, [MANAGE, ...STAFF_READ], "safety.course.list");
  const rows = await db.sfyCourse.findMany({ where: opts.includeArchived ? {} : { archivedAt: null }, include: { versions: { orderBy: { version: "desc" }, take: 1 }, _count: { select: { assignments: { where: { cancelledAt: null } } } } }, orderBy: { title: "asc" } });
  return rows.map((c) => ({ ...c, current: c.versions[0] ?? null }));
}

/** Courses whose required reading has a newer approved revision marked as a material change (management decides). */
export async function procedureChanges(actor: Actor) {
  await safetyGuard(actor, [MANAGE, ...STAFF_READ], "safety.course.procedure_changes");
  const courses = await db.sfyCourse.findMany({ where: { archivedAt: null }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  const out: { courseId: string; title: string; documentTitle: string; pinned: number; current: number; approvedAt: Date | null }[] = [];
  for (const c of courses) {
    const v = c.versions[0];
    if (!v?.readingRevisionIds.length) continue;
    const pinned = await db.sfyDocumentRevision.findMany({ where: { id: { in: v.readingRevisionIds } }, include: { document: { select: { title: true } } } });
    for (const p of pinned) {
      const newer = await db.sfyDocumentRevision.findFirst({ where: { documentId: p.documentId, status: "APPROVED", revision: { gt: p.revision }, materialChange: true }, orderBy: { revision: "desc" } });
      if (newer && (!c.requalifyAfter || c.requalifyAfter < (newer.publishedAt ?? newer.uploadedAt))) out.push({ courseId: c.id, title: c.title, documentTitle: p.document.title, pinned: p.revision, current: newer.revision, approvedAt: newer.publishedAt });
    }
  }
  return out;
}

export async function getCourse(actor: Actor, id: string) {
  await safetyGuard(actor, [MANAGE, ...STAFF_READ], "safety.course.read");
  const c = await db.sfyCourse.findUnique({ where: { id }, include: { versions: { orderBy: { version: "desc" } } } });
  if (!c) throw notFound("Course");
  const cur = c.versions[0] ?? null;
  const reading = cur?.readingRevisionIds.length ? await db.sfyDocumentRevision.findMany({ where: { id: { in: cur.readingRevisionIds } }, include: { document: { select: { id: true, title: true } } } }) : [];
  const attempts = await db.sfyTestAttempt.findMany({ where: { courseVersion: { courseId: id } }, orderBy: { submittedAt: "desc" }, take: 300, include: { courseVersion: { select: { version: true } } } });
  const names = Object.fromEntries((await getUsersBasic([...new Set(attempts.map((a) => a.userId))])).map((u) => [u.id, u.name]));
  return { ...c, current: cur, questions: ((cur?.questions as Question[] | null) ?? []), reading, attempts: attempts.map((a) => ({ ...a, userName: names[a.userId] ?? "—" })) };
}

// ── Learner ──

async function learnerAssignment(actor: Actor, courseId: string) {
  const a = await db.sfyAssignment.findFirst({ where: { courseId, userId: actor.userId!, cancelledAt: null } });
  if (!a && !(isCeo(actor) || can(actor, MANAGE))) throw notFound("Course");
  return a;
}

/** Reading list resolved to the CURRENT approved revision of each document (so nobody studies a superseded procedure). */
async function currentReading(revisionIds: string[]) {
  if (!revisionIds.length) return [];
  const pinned = await db.sfyDocumentRevision.findMany({ where: { id: { in: revisionIds } }, select: { documentId: true } });
  const docs = await db.sfyDocument.findMany({ where: { id: { in: pinned.map((p) => p.documentId) }, archivedAt: null }, include: { revisions: { where: { status: "APPROVED" }, take: 1 } } });
  return docs.filter((d) => d.revisions[0]).map((d) => ({ documentId: d.id, title: d.title, revisionId: d.revisions[0]!.id, revision: d.revisions[0]!.revision, fileId: d.revisions[0]!.fileId, mimeType: d.revisions[0]!.mimeType }));
}

function stripAnswers(qs: Question[]) {
  return qs.map(({ answer: _a, ...q }) => q);
}

export async function getCourseForLearner(actor: Actor, courseId: string) {
  await safetyGuard(actor, LEARN, "safety.course.learn");
  const assignment = await learnerAssignment(actor, courseId);
  const course = await db.sfyCourse.findUnique({ where: { id: courseId }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  if (!course || course.archivedAt || !course.versions[0]) throw notFound("Course");
  const v = course.versions[0];
  const [reading, attempts, completions] = await Promise.all([
    currentReading(v.readingRevisionIds),
    db.sfyTestAttempt.findMany({ where: { userId: actor.userId!, courseVersionId: v.id }, orderBy: { attemptNo: "asc" }, select: { id: true, attemptNo: true, status: true, scorePercent: true, submittedAt: true } }),
    db.sfyCompletion.findMany({ where: { userId: actor.userId!, courseId }, orderBy: { completedAt: "desc" } }),
  ]);
  const st = computeStatus(course, v, { dueDate: assignment?.dueDate ?? null }, completions, attempts.map((a) => ({ ...a, courseVersionId: v.id })));
  const sinceRequalify = attempts.filter((a) => !course.requalifyAfter || a.submittedAt > course.requalifyAfter);
  return {
    course: { id: course.id, title: course.title, topic: course.topic, renewalMonths: course.renewalMonths, requalifyReason: course.requalifyAfter ? course.requalifyReason : null },
    version: { id: v.id, version: v.version, title: v.title, description: v.description, instructions: v.instructions, translations: (v.translations as Record<string, { title?: string; description?: string; instructions?: string }> | null) ?? {}, mediaFileIds: v.mediaFileIds, passScore: v.passScore, maxAttempts: v.maxAttempts },
    questions: stripAnswers((v.questions as Question[] | null) ?? []),
    reading,
    attempts,
    attemptsLeft: v.maxAttempts ? Math.max(0, v.maxAttempts - sinceRequalify.length) : null,
    passedAttempt: sinceRequalify.find((a) => a.status === "PASSED") ?? null,
    assignment,
    ...st,
  };
}

export function gradeObjective(qs: Question[], answers: Record<string, unknown>) {
  let auto = 0;
  let max = 0;
  let hasWritten = false;
  const notes: Record<string, { correct: boolean | null }> = {};
  for (const q of qs) {
    max += q.points;
    const a = answers[q.id];
    if (q.type === "WRITTEN") {
      hasWritten = true;
      notes[q.id] = { correct: null };
      continue;
    }
    const ok = q.type === "MC" ? Number(a) === q.answer && a !== "" && a !== undefined : (a === true || a === "true") === q.answer && a !== undefined && a !== "";
    if (ok) auto += q.points;
    notes[q.id] = { correct: ok };
  }
  return { auto, max, hasWritten, notes };
}

export async function submitAttempt(actor: Actor, courseId: string, input: { courseVersionId: string; answers: Record<string, unknown> }) {
  await safetyGuard(actor, LEARN, "safety.test.submit");
  const assignment = await db.sfyAssignment.findFirst({ where: { courseId, userId: actor.userId!, cancelledAt: null } });
  if (!assignment) throw forbidden("This course is not assigned to you.");
  const course = await db.sfyCourse.findUnique({ where: { id: courseId }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  const v = course?.versions[0];
  if (!course || !v) throw notFound("Course");
  if (v.id !== input.courseVersionId) throw conflict("The course was updated. Reload it and take the current test.");
  const qs = (v.questions as Question[] | null) ?? [];
  if (!qs.length) throw rule("This course has no test.");
  const answers: Record<string, string | boolean | number | null> = {};
  for (const q of qs) {
    const raw = input.answers[q.id];
    if (raw === undefined || raw === null || raw === "") throw validation("Answer every question before submitting.");
    answers[q.id] = q.type === "WRITTEN" ? String(raw).trim().slice(0, 5000) : q.type === "MC" ? Number(raw) : raw === true || raw === "true";
  }
  const previous = await db.sfyTestAttempt.findMany({ where: { userId: actor.userId!, courseVersionId: v.id }, orderBy: { attemptNo: "desc" } });
  const counted = previous.filter((p) => !course.requalifyAfter || p.submittedAt > course.requalifyAfter);
  if (counted.some((p) => p.status === "PASSED")) throw rule("You have already passed this test.");
  if (counted.some((p) => p.status === "AWAITING_GRADING")) throw rule("Your last attempt is waiting to be graded.");
  if (v.maxAttempts && counted.length >= v.maxAttempts) throw rule("No attempts left. Ask your manager.");
  const g = gradeObjective(qs, answers);
  const percent = Math.round((g.auto / g.max) * 100);
  const status: SfyAttemptStatus = g.hasWritten ? "AWAITING_GRADING" : percent >= (v.passScore ?? 100) ? "PASSED" : "FAILED";
  return db.$transaction(async (tx) => {
    const a = await tx.sfyTestAttempt.create({ data: { courseVersionId: v.id, userId: actor.userId!, attemptNo: (previous[0]?.attemptNo ?? 0) + 1, answers: answers as Prisma.InputJsonValue, autoPoints: g.auto, maxPoints: g.max, scorePercent: g.hasWritten ? null : percent, status, gradeNotes: g.notes as Prisma.InputJsonValue } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.test.submit", entityType: "SfyTestAttempt", entityId: a.id, after: { courseId, courseVersion: v.version, attemptNo: a.attemptNo, autoPoints: g.auto, maxPoints: g.max, status }, result: "SUCCESS" });
    return { id: a.id, status, scorePercent: a.scorePercent, attemptNo: a.attemptNo };
  });
}

/** A person grades written answers. Graders cannot grade their own attempt. */
export async function gradeAttempt(actor: Actor, attemptId: string, input: { points: Record<string, number>; note?: string | null }) {
  await safetyGuard(actor, MANAGE, "safety.test.grade");
  const a = await db.sfyTestAttempt.findUnique({ where: { id: attemptId }, include: { courseVersion: true } });
  if (!a) throw notFound("Attempt");
  if (a.userId === actor.userId) throw forbidden("You cannot grade your own test.");
  if (a.status !== "AWAITING_GRADING") throw rule("This attempt is not waiting for grading.");
  const qs = (a.courseVersion.questions as Question[] | null) ?? [];
  let manual = 0;
  const notes = { ...((a.gradeNotes as Record<string, unknown> | null) ?? {}) } as Record<string, unknown>;
  for (const q of qs.filter((x) => x.type === "WRITTEN")) {
    const p = Number(input.points[q.id]);
    if (!Number.isInteger(p) || p < 0 || p > q.points) throw validation(`Give 0–${q.points} points for question ${q.id}.`);
    manual += p;
    notes[q.id] = { correct: p === q.points, points: p };
  }
  const percent = Math.round(((a.autoPoints + manual) / a.maxPoints) * 100);
  const status: SfyAttemptStatus = percent >= (a.courseVersion.passScore ?? 100) ? "PASSED" : "FAILED";
  await db.$transaction(async (tx) => {
    const u = await tx.sfyTestAttempt.updateMany({ where: { id: attemptId, status: "AWAITING_GRADING" }, data: { manualPoints: manual, scorePercent: percent, status, gradedById: actor.userId, gradedAt: new Date(), gradeNotes: { ...notes, _note: input.note?.trim() || null } as Prisma.InputJsonValue } });
    if (!u.count) throw conflict("Graded meanwhile.");
    await recordAudit(tx, actor, { module: "safety", action: "safety.test.grade", entityType: "SfyTestAttempt", entityId: attemptId, after: { manualPoints: manual, scorePercent: percent, status }, result: "SUCCESS" });
  });
  return { status, scorePercent: percent };
}

/** The learner signs that they read and understood the course (and passed its test, if any). */
export async function completeCourse(actor: Actor, courseId: string, input: { courseVersionId: string; password?: string }) {
  await safetyGuard(actor, LEARN, "safety.course.complete");
  const view = await getCourseForLearner(actor, courseId);
  if (!view.assignment) throw forbidden("This course is not assigned to you.");
  if (view.version.id !== input.courseVersionId) throw conflict("The course was updated. Review the current version.");
  if (view.status === "COMPLETED") throw rule("You have already completed this course.");
  if (view.questions.length && !view.passedAttempt) throw rule("Pass the test first.");
  await confirmSigner(actor, input.password, "safety.course.complete");
  const content = { course: courseId, version: view.version.id, reading: view.reading.map((r) => r.revisionId), attempt: view.passedAttempt?.id ?? null };
  const hash = contentHash(content);
  return db.$transaction(async (tx) => {
    const sig = await recordSignature(tx, actor, { subjectType: "SfyCourseVersion", subjectId: view.version.id, contentHash: hash, statement: "I have read and understood this training and its procedures. This is an internal training record, not an external certification." });
    const c = await tx.sfyCompletion.create({ data: { courseId, courseVersionId: view.version.id, userId: actor.userId!, signatureId: sig.id, attemptId: view.passedAttempt?.id ?? null } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.course.complete", entityType: "SfyCourse", entityId: courseId, after: { ...content, completionId: c.id }, result: "SUCCESS" });
    return c;
  });
}

/** Internal training records of a person (shown separately from external certifications). */
export async function internalRecords(actor: Actor, userId: string) {
  if (userId !== actor.userId) await safetyGuard(actor, [MANAGE, "safety.certifications.manage", ...STAFF_READ], "safety.training.records");
  else await safetyGuard(actor, LEARN, "safety.training.records");
  const rows = await db.sfyCompletion.findMany({ where: { userId }, orderBy: { completedAt: "desc" } });
  const courses = Object.fromEntries((await db.sfyCourse.findMany({ where: { id: { in: rows.map((r) => r.courseId) } }, select: { id: true, title: true } })).map((c) => [c.id, c.title]));
  const versions = Object.fromEntries((await db.sfyCourseVersion.findMany({ where: { id: { in: rows.map((r) => r.courseVersionId) } }, select: { id: true, version: true } })).map((v) => [v.id, v.version]));
  return rows.map((r) => ({ ...r, courseTitle: courses[r.courseId] ?? "—", version: versions[r.courseVersionId] ?? null }));
}

/** Course media and question photos: staff, and people with an active assignment to that course. */
export async function canAccessCourseFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const v = await db.sfyCourseVersion.findFirst({ where: { mediaFileIds: { has: fileId } }, select: { courseId: true } });
  if (!v) return null;
  if (isStaffReader(actor)) return true;
  return !!(await db.sfyAssignment.findFirst({ where: { courseId: v.courseId, userId: actor.userId ?? "", cancelledAt: null }, select: { id: true } }));
}


/** Test attempts for the Safety Tests tab (written answers waiting for a person, and recent results). */
export async function listAttempts(actor: Actor, f: { status?: SfyAttemptStatus } = {}) {
  await safetyGuard(actor, [MANAGE, ...STAFF_READ], "safety.test.list");
  const rows = await db.sfyTestAttempt.findMany({ where: f.status ? { status: f.status } : {}, orderBy: { submittedAt: "desc" }, take: 200, include: { courseVersion: { select: { id: true, version: true, title: true, courseId: true, questions: true, passScore: true } } } });
  const names = Object.fromEntries((await getUsersBasic([...new Set(rows.map((r) => r.userId))])).map((u) => [u.id, u.name]));
  return rows.map((r) => ({ ...r, userName: names[r.userId] ?? "—", questions: (r.courseVersion.questions as Question[] | null) ?? [] }));
}
