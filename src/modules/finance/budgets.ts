import { z } from "zod";
import { db } from "@/lib/db";
import { conflict, notFound, rule } from "@/lib/errors";
import { add, toDbAmount } from "@/lib/money";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { financeGuard } from "./access";
import { money, optText } from "./common";
import { COST_CATEGORIES } from "./calculations";

export const budgetInput = z.object({
  notes: optText(4000),
  lines: z.array(z.object({ category: z.enum(COST_CATEGORIES as [string, ...string[]]), description: optText(200), amount: money("Amount") })).max(200),
});

/** New draft revision, copying the latest revision's lines. Approved revisions are never changed. */
export async function createBudgetRevision(actor: Actor, projectId: string) {
  await financeGuard(actor, "finance.edit", "budget.create", { type: "FinProject", id: projectId });
  const p = await db.finProject.findUnique({ where: { id: projectId } });
  if (!p) throw notFound("Financial project");
  if (p.status === "CLOSED_OUT") throw rule("This project has been financially closed out.");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fin-budget:${projectId}`}))`;
    if (await tx.finBudgetRevision.findFirst({ where: { projectId, status: "DRAFT" } })) throw rule("A draft budget revision already exists. Finish or approve it first.");
    const last = await tx.finBudgetRevision.findFirst({ where: { projectId }, orderBy: { revision: "desc" }, include: { lines: true } });
    const r = await tx.finBudgetRevision.create({
      data: { projectId, revision: (last?.revision ?? 0) + 1, createdById: actor.userId!, lines: { create: (last?.lines ?? []).map((l) => ({ category: l.category, description: l.description, amount: l.amount, sortOrder: l.sortOrder })) } },
    });
    await recordAudit(tx, actor, { module: "finance", action: "budget.create", entityType: "FinProject", entityId: projectId, after: { revisionId: r.id, revision: r.revision }, result: "SUCCESS" });
    return r;
  });
}

export async function saveBudgetDraft(actor: Actor, revisionId: string, expectedVersion: number, input: z.input<typeof budgetInput>) {
  const r = await db.finBudgetRevision.findUnique({ where: { id: revisionId } });
  if (!r) throw notFound("Budget revision");
  await financeGuard(actor, "finance.edit", "budget.save", { type: "FinProject", id: r.projectId });
  if (r.status !== "DRAFT") throw rule("Approved budget revisions cannot be changed. Create a new revision.");
  const d = budgetInput.parse(input);
  return db.$transaction(async (tx) => {
    const u = await tx.finBudgetRevision.updateMany({ where: { id: revisionId, version: expectedVersion, status: "DRAFT" }, data: { notes: d.notes, version: { increment: 1 } } });
    if (!u.count) throw conflict("This budget was changed by someone else. Reload and try again.");
    await tx.finBudgetLine.deleteMany({ where: { revisionId } });
    if (d.lines.length) await tx.finBudgetLine.createMany({ data: d.lines.map((l, i) => ({ revisionId, category: l.category as "LABOUR", description: l.description, amount: toDbAmount(l.amount), sortOrder: i })) });
    await recordAudit(tx, actor, { module: "finance", action: "budget.save", entityType: "FinProject", entityId: r.projectId, after: { revision: r.revision, lines: d.lines.length, total: add(...d.lines.map((l) => l.amount)).toFixed(2) }, result: "SUCCESS" });
    return tx.finBudgetRevision.findUniqueOrThrow({ where: { id: revisionId } });
  });
}

/** Approving revision N supersedes the previously approved revision (kept for history; revision 1 = original budget). */
export async function approveBudgetRevision(actor: Actor, revisionId: string, expectedVersion: number) {
  const r = await db.finBudgetRevision.findUnique({ where: { id: revisionId }, include: { lines: true } });
  if (!r) throw notFound("Budget revision");
  await financeGuard(actor, "finance.budget.approve", "budget.approve", { type: "FinProject", id: r.projectId });
  if (r.status !== "DRAFT") throw rule("Only draft revisions can be approved.");
  if (r.lines.length === 0) throw rule("Add budget lines before approving.");
  if (r.createdById === actor.userId && actor.role !== "CEO") throw rule("You cannot approve a budget revision you created.");
  return db.$transaction(async (tx) => {
    const u = await tx.finBudgetRevision.updateMany({ where: { id: revisionId, version: expectedVersion, status: "DRAFT" }, data: { status: "APPROVED", approvedById: actor.userId!, approvedAt: new Date(), version: { increment: 1 } } });
    if (!u.count) throw conflict("This budget was changed meanwhile. Reload and review before approving.");
    await tx.finBudgetRevision.updateMany({ where: { projectId: r.projectId, status: "APPROVED", id: { not: revisionId } }, data: { status: "SUPERSEDED" } });
    await recordAudit(tx, actor, { module: "finance", action: "budget.approve", entityType: "FinProject", entityId: r.projectId, after: { revision: r.revision, lines: r.lines.length, total: add(...r.lines.map((l) => l.amount)).toFixed(2) }, result: "SUCCESS" });
  });
}
