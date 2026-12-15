import { z } from "zod";
import { db } from "@/lib/db";
import { notFound, rule, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getUsersBasic, listActiveUsersBasic } from "@/modules/platform/users/service";
import { storeFile } from "@/modules/platform/files/service";
import { opsGuard } from "./access";

/**
 * Manual scoreboard. Points are entered by authorized people only — no AI, no automatic penalties.
 * Entries are immutable; corrections reverse an entry with a new, reasoned entry.
 */
export async function addScore(actor: Actor, input: { userId: string; points: number; reason: string; projectId?: string; evidence?: { bytes: Buffer; filename: string } | null }) {
  const data = z.object({ userId: z.string().min(1), points: z.coerce.number().int().min(-1000).max(1000).refine((n) => n !== 0, "Points cannot be zero"), reason: z.string().trim().min(3, "A reason is required").max(1000), projectId: z.string().optional() }).parse(input);
  await opsGuard(actor, "ops.scores.manage", "score.add", data.projectId || undefined);
  if (data.userId === actor.userId) throw rule("You cannot change your own score.");
  const [u] = await getUsersBasic([data.userId]);
  if (!u) throw validation("Unknown employee.");
  const evidence = input.evidence ? await storeFile(actor, { bytes: input.evidence.bytes, filename: input.evidence.filename, ownerModule: "ops" }) : null;
  return db.$transaction(async (tx) => {
    const e = await tx.opsScoreEntry.create({ data: { userId: data.userId, points: data.points, reason: data.reason, projectId: data.projectId || null, evidenceFileId: evidence?.id ?? null, responsibleUserId: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "score.add", entityType: "OpsScoreEntry", entityId: e.id, after: { ...e, employee: u.name }, reason: data.reason, result: "SUCCESS" });
    return e;
  });
}

export async function reverseScore(actor: Actor, entryId: string, reason: string) {
  await opsGuard(actor, "ops.scores.manage", "score.reverse");
  const e = await db.opsScoreEntry.findUnique({ where: { id: entryId } });
  if (!e) throw notFound("Score entry");
  if (e.reversesEntryId) throw rule("A reversal cannot itself be reversed.");
  if (e.userId === actor.userId) throw rule("You cannot change your own score.");
  if (!reason?.trim()) throw validation("A reason is required.");
  const already = await db.opsScoreEntry.findUnique({ where: { reversesEntryId: entryId } });
  if (already) throw rule("This entry has already been reversed.");
  return db.$transaction(async (tx) => {
    const r = await tx.opsScoreEntry.create({ data: { userId: e.userId, points: -e.points, reason: `Reversal: ${reason.trim()}`, projectId: e.projectId, reversesEntryId: e.id, responsibleUserId: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "score.reverse", entityType: "OpsScoreEntry", entityId: r.id, before: e, after: r, reason, result: "SUCCESS" });
    return r;
  });
}

export async function scoreboard(actor: Actor) {
  await opsGuard(actor, "ops.scores.manage", "score.board");
  const [sums, users] = await Promise.all([db.opsScoreEntry.groupBy({ by: ["userId"], _sum: { points: true }, _count: true }), listActiveUsersBasic(["FIELD", "MANAGER", "C_AREA", "ESTIMATOR", "FINANCE", "EXECUTIVE"])]);
  return users.map((u) => {
    const s = sums.find((x) => x.userId === u.id);
    return { userId: u.id, name: u.name, role: u.role, total: s?._sum.points ?? 0, entries: s?._count ?? 0 };
  }).sort((a, b) => b.total - a.total);
}

export async function scoreHistory(actor: Actor, userId: string) {
  if (userId !== actor.userId) await opsGuard(actor, "ops.scores.manage", "score.history");
  else await opsGuard(actor, "ops.field.use", "score.mine");
  const entries = await db.opsScoreEntry.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
  const people = await getUsersBasic([...new Set(entries.map((e) => e.responsibleUserId))]);
  const reversed = new Set(entries.filter((e) => e.reversesEntryId).map((e) => e.reversesEntryId));
  const projectIds = [...new Set(entries.map((e) => e.projectId).filter((x): x is string => Boolean(x)))];
  const [projects, questions] = await Promise.all([
    projectIds.length ? db.opsProject.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [],
    // Only the employee's own clarification requests (the thread belongs to them).
    db.opsMessageThread.findMany({ where: { employeeId: userId, category: "SCORE_CLARIFICATION", scoreEntryId: { in: entries.map((e) => e.id) } }, select: { id: true, scoreEntryId: true, status: true } }),
  ]);
  return {
    total: entries.reduce((s, e) => s + e.points, 0),
    earned: entries.filter((e) => e.points > 0).reduce((s, e) => s + e.points, 0),
    deducted: entries.filter((e) => e.points < 0).reduce((s, e) => s + e.points, 0),
    entries: entries.map((e) => ({
      ...e,
      responsibleName: people.find((p) => p.id === e.responsibleUserId)?.name ?? "Unknown",
      projectName: projects.find((p) => p.id === e.projectId)?.name ?? null,
      reversed: reversed.has(e.id),
      question: questions.find((q) => q.scoreEntryId === e.id) ?? null,
    })),
  };
}
