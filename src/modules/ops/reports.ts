import { z } from "zod";
import { db } from "@/lib/db";
import { notFound, rule, validation } from "@/lib/errors";
import { parseDateOnly, toDateOnlyString } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { opsGuard, visibleProjectIds, hasProjectAccess } from "./access";

const text = (max: number) => z.string().trim().max(max).optional().transform((s) => s || null);

export const reportInput = z.object({
  clientSubmissionId: z.string().uuid(),
  projectId: z.string().min(1),
  siteId: z.string().optional().transform((s) => s || null),
  planId: z.string().optional().transform((s) => s || null),
  reportDate: z.string().transform(parseDateOnly),
  language: z.string().trim().min(2).max(10).default("en"),
  workCompleted: z.string().trim().min(1, "Describe the work completed").max(8000),
  workRemaining: text(8000),
  problems: text(8000),
  materialsNeeded: text(8000),
  notes: text(8000),
});

/**
 * Submit an employee daily report. Idempotent by the device-generated `clientSubmissionId`,
 * so an offline device retrying a submission never creates a duplicate. Text is stored verbatim
 * in the author's language (revision 1 = original, preserved forever).
 */
export async function submitReport(actor: Actor, input: z.input<typeof reportInput>) {
  const data = reportInput.parse(input);
  await opsGuard(actor, "ops.field.use", "report.submit", data.projectId);
  const existing = await db.opsReport.findUnique({ where: { clientSubmissionId: data.clientSubmissionId } });
  if (existing) {
    if (existing.authorId !== actor.userId) throw validation("Submission key already used.");
    return { report: existing, duplicate: true };
  }
  if (data.siteId && !(await db.opsSite.findFirst({ where: { id: data.siteId, projectId: data.projectId } }))) throw validation("Site does not belong to this project.");
  if (data.planId && !(await db.opsDailyPlan.findFirst({ where: { id: data.planId, projectId: data.projectId } }))) throw validation("Plan does not belong to this project.");
  try {
    const report = await db.$transaction(async (tx) => {
      const r = await tx.opsReport.create({ data: { ...data, authorId: actor.userId! } });
      await tx.opsReportRevision.create({
        data: { reportId: r.id, revision: 1, language: data.language, workCompleted: data.workCompleted, workRemaining: data.workRemaining, problems: data.problems, materialsNeeded: data.materialsNeeded, notes: data.notes, reason: "Original submission", editedById: actor.userId! },
      });
      await recordAudit(tx, actor, { module: "ops", action: "report.submit", entityType: "OpsReport", entityId: r.id, after: r, result: "SUCCESS" });
      return r;
    });
    return { report, duplicate: false };
  } catch (e) {
    const winner = await db.opsReport.findUnique({ where: { clientSubmissionId: data.clientSubmissionId } });
    if (winner && winner.authorId === actor.userId) return { report: winner, duplicate: true };
    throw e;
  }
}

/** Only the author may revise; every revision is kept. */
export async function reviseReport(actor: Actor, reportId: string, input: { workCompleted: string; workRemaining?: string; problems?: string; materialsNeeded?: string; notes?: string; language?: string; reason: string }) {
  const r = await db.opsReport.findUnique({ where: { id: reportId } });
  if (!r) throw notFound("Report");
  await opsGuard(actor, "ops.field.use", "report.revise", r.projectId);
  if (r.authorId !== actor.userId) throw rule("Only the author can revise a report.");
  const data = z.object({ workCompleted: z.string().trim().min(1).max(8000), workRemaining: text(8000), problems: text(8000), materialsNeeded: text(8000), notes: text(8000), language: z.string().trim().min(2).max(10).default(r.language), reason: z.string().trim().min(3).max(500) }).parse(input);
  return db.$transaction(async (tx) => {
    const rev = r.currentRevision + 1;
    await tx.opsReportRevision.create({ data: { reportId, revision: rev, language: data.language, workCompleted: data.workCompleted, workRemaining: data.workRemaining, problems: data.problems, materialsNeeded: data.materialsNeeded, notes: data.notes, reason: data.reason, editedById: actor.userId! } });
    const updated = await tx.opsReport.update({ where: { id: reportId }, data: { workCompleted: data.workCompleted, workRemaining: data.workRemaining, problems: data.problems, materialsNeeded: data.materialsNeeded, notes: data.notes, language: data.language, currentRevision: rev } });
    await recordAudit(tx, actor, { module: "ops", action: "report.revise", entityType: "OpsReport", entityId: reportId, before: r, after: updated, reason: data.reason, result: "SUCCESS" });
    return updated;
  });
}

export async function listReports(actor: Actor, opts: { from: Date; to: Date; projectId?: string; authorId?: string }) {
  await opsGuard(actor, "ops.reports.read", "report.list", opts.projectId);
  const ids = await visibleProjectIds(actor);
  const reports = await db.opsReport.findMany({
    where: { reportDate: { gte: opts.from, lte: opts.to }, ...(opts.authorId ? { authorId: opts.authorId } : {}), ...(opts.projectId ? { projectId: opts.projectId } : ids === "all" ? {} : { projectId: { in: ids } }) },
    include: { project: { select: { name: true, code: true } }, photos: true, revisions: { orderBy: { revision: "asc" } } },
    orderBy: [{ reportDate: "desc" }, { submittedAt: "desc" }],
    take: 500,
  });
  const authors = await getUsersBasic([...new Set(reports.map((r) => r.authorId))]);
  return reports.map((r) => ({ ...r, authorName: authors.find((a) => a.id === r.authorId)?.name ?? "Unknown" }));
}

export async function getReport(actor: Actor, reportId: string) {
  const r = await db.opsReport.findUnique({ where: { id: reportId }, include: { project: { select: { name: true, code: true } }, photos: true, revisions: { orderBy: { revision: "asc" } } } });
  if (!r) throw notFound("Report");
  if (r.authorId === actor.userId) await opsGuard(actor, "ops.field.use", "report.view", r.projectId);
  else await opsGuard(actor, "ops.reports.read", "report.view", r.projectId);
  const [author] = await getUsersBasic([r.authorId]);
  return { ...r, authorName: author?.name ?? "Unknown" };
}

export async function myReports(actor: Actor, take = 20) {
  await opsGuard(actor, "ops.field.use", "report.mine");
  return db.opsReport.findMany({ where: { authorId: actor.userId! }, include: { project: { select: { name: true } }, photos: { select: { id: true } } }, orderBy: { submittedAt: "desc" }, take });
}

/** Employees assigned (by schedule) on a date who have not submitted a report for that project and date. */
export async function missingReports(actor: Actor, date: Date) {
  await opsGuard(actor, "ops.reports.read", "report.missing");
  const ids = await visibleProjectIds(actor);
  const assignments = await db.opsAssignment.findMany({
    where: { cancelledAt: null, startDate: { lte: date }, endDate: { gte: date }, project: { status: { in: ["ACTIVE", "PENDING_SETUP"] }, ...(ids === "all" ? {} : { id: { in: ids } }) } },
    include: { project: { select: { id: true, name: true } } },
  });
  const reports = await db.opsReport.findMany({ where: { reportDate: date }, select: { authorId: true, projectId: true } });
  const done = new Set(reports.map((r) => `${r.authorId}:${r.projectId}`));
  const missing = assignments.filter((a) => !done.has(`${a.userId}:${a.projectId}`));
  const uniq = new Map(missing.map((m) => [`${m.userId}:${m.projectId}`, m]));
  const users = await getUsersBasic([...new Set([...uniq.values()].map((m) => m.userId))]);
  return [...uniq.values()].map((m) => ({ userId: m.userId, name: users.find((u) => u.id === m.userId)?.name ?? "Unknown", projectId: m.projectId, projectName: m.project.name, date: toDateOnlyString(date) }));
}

export { hasProjectAccess };
