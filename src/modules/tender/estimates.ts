import { z } from "zod";
import { db } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import { CURRENCIES, parseAmount, toDbAmount } from "@/lib/money";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { tenderGuard } from "./access";
import { calculateEstimate, LINE_CATEGORIES } from "./calc";

const amount = (dp: number, label: string, opts: { allowNegative?: boolean } = {}) =>
  z.string().trim().transform((s, ctx) => {
    const v = parseAmount(s === "" ? "0" : s, dp);
    if (!v || (!opts.allowNegative && v.isNegative())) {
      ctx.addIssue({ code: "custom", message: `${label}: enter a number${opts.allowNegative ? "" : " ≥ 0"} with at most ${dp} decimals` });
      return z.NEVER;
    }
    return v;
  });

export const estimateInput = z.object({
  currency: z.enum(CURRENCIES),
  overheadMode: z.enum(["PERCENT", "FIXED"]),
  overheadValue: amount(4, "Overhead"),
  markupPercent: amount(4, "Markup %"),
  manualBidPrice: z.string().trim().optional().nullable().transform((s, ctx) => {
    if (!s) return null;
    const v = parseAmount(s, 2);
    if (!v || v.isNegative()) {
      ctx.addIssue({ code: "custom", message: "Bid price: enter an amount ≥ 0 with at most 2 decimals" });
      return z.NEVER;
    }
    return v;
  }),
  notes: z.string().trim().max(4000).optional().nullable().transform((s) => s || null),
  lines: z
    .array(z.object({ category: z.enum(LINE_CATEGORIES), description: z.string().trim().min(1, "Each line needs a description").max(300), quantity: amount(4, "Quantity"), unit: z.string().trim().max(20).optional().nullable().transform((s) => s || null), unitCost: amount(4, "Unit cost") }))
    .max(500),
});

export async function listEstimates(actor: Actor, tenderId: string) {
  await tenderGuard(actor, "tender.read", "estimate.list", { type: "TdrTender", id: tenderId });
  return db.tdrEstimateRevision.findMany({ where: { tenderId }, orderBy: { revision: "desc" } });
}

export async function getEstimate(actor: Actor, revisionId: string) {
  const r = await db.tdrEstimateRevision.findUnique({ where: { id: revisionId }, include: { lines: { orderBy: { sortOrder: "asc" } }, tender: { select: { id: true, code: true, status: true, submittedRevisionId: true, opportunity: { select: { projectName: true } } } } } });
  if (!r) throw notFound("Estimate");
  await tenderGuard(actor, "tender.read", "estimate.view", { type: "TdrTender", id: r.tenderId });
  const people = await getUsersBasic([r.createdById, r.finalizedById].filter((x): x is string => !!x));
  return { ...r, people };
}

/** New revision: a copy of the latest revision (or empty). Old revisions are never changed. */
export async function createRevision(actor: Actor, tenderId: string, currency?: string) {
  await tenderGuard(actor, "tender.estimate.edit", "estimate.create", { type: "TdrTender", id: tenderId });
  const t = await db.tdrTender.findUnique({ where: { id: tenderId } });
  if (!t) throw notFound("Tender");
  if (!["INVITED", "IN_PROGRESS", "SUBMITTED"].includes(t.status)) throw rule("Estimates can only be revised while the tender is open or submitted.");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tdr-est:${tenderId}`}))`;
    const last = await tx.tdrEstimateRevision.findFirst({ where: { tenderId }, orderBy: { revision: "desc" }, include: { lines: true } });
    const cur = last?.currency ?? currency;
    if (!cur || !(CURRENCIES as readonly string[]).includes(cur)) throw validation("Choose the estimate currency.", { currency: "Required" });
    const r = await tx.tdrEstimateRevision.create({
      data: {
        tenderId, revision: (last?.revision ?? 0) + 1, currency: cur, overheadMode: last?.overheadMode ?? "PERCENT", overheadValue: last?.overheadValue ?? 0, markupPercent: last?.markupPercent ?? 0,
        manualBidPrice: null, notes: null, createdById: actor.userId!,
        lines: { create: (last?.lines ?? []).map((l) => ({ category: l.category, description: l.description, quantity: l.quantity, unit: l.unit, unitCost: l.unitCost, amount: l.amount, sortOrder: l.sortOrder })) },
      },
    });
    if (t.status === "INVITED") {
      await tx.tdrTender.update({ where: { id: tenderId }, data: { status: "IN_PROGRESS", version: { increment: 1 } } });
      await tx.tdrStatusChange.create({ data: { tenderId, fromStatus: "INVITED", toStatus: "IN_PROGRESS", reason: "Estimate started", changedById: actor.userId! } });
    }
    await recordAudit(tx, actor, { module: "tender", action: "estimate.create", entityType: "TdrTender", entityId: tenderId, after: { revisionId: r.id, revision: r.revision, copiedFrom: last?.revision ?? null }, result: "SUCCESS" });
    return r;
  });
}

export async function saveDraft(actor: Actor, revisionId: string, expectedVersion: number, input: z.input<typeof estimateInput>) {
  const r = await db.tdrEstimateRevision.findUnique({ where: { id: revisionId } });
  if (!r) throw notFound("Estimate");
  await tenderGuard(actor, "tender.estimate.edit", "estimate.save", { type: "TdrTender", id: r.tenderId });
  if (r.status !== "DRAFT") throw rule("A finalized revision cannot be changed. Create a new revision.");
  const d = estimateInput.parse(input);
  const totals = calculateEstimate({ lines: d.lines, overheadMode: d.overheadMode, overheadValue: d.overheadValue, markupPercent: d.markupPercent, manualBidPrice: d.manualBidPrice });
  return db.$transaction(async (tx) => {
    const u = await tx.tdrEstimateRevision.updateMany({
      where: { id: revisionId, version: expectedVersion, status: "DRAFT" },
      data: { currency: d.currency, overheadMode: d.overheadMode, overheadValue: d.overheadValue.toFixed(4), markupPercent: d.markupPercent.toFixed(4), manualBidPrice: d.manualBidPrice ? toDbAmount(d.manualBidPrice) : null, notes: d.notes, version: { increment: 1 } },
    });
    if (!u.count) throw conflict("This estimate was changed by someone else (or finalized). Reload and try again.");
    await tx.tdrEstimateLine.deleteMany({ where: { revisionId } });
    if (d.lines.length) {
      await tx.tdrEstimateLine.createMany({ data: d.lines.map((l, i) => ({ revisionId, category: l.category, description: l.description, quantity: l.quantity.toFixed(4), unit: l.unit, unitCost: l.unitCost.toFixed(4), amount: toDbAmount(totals.lineAmounts[i]), sortOrder: i })) });
    }
    await recordAudit(tx, actor, { module: "tender", action: "estimate.save", entityType: "TdrTender", entityId: r.tenderId, after: { revisionId, revision: r.revision, lines: d.lines.length, bidPrice: totals.bidPrice.toFixed(2), currency: d.currency }, result: "SUCCESS" });
    return tx.tdrEstimateRevision.findUniqueOrThrow({ where: { id: revisionId } });
  });
}

/** Freezes the revision and stores the computed totals. */
export async function finalizeRevision(actor: Actor, revisionId: string, expectedVersion: number) {
  const r = await db.tdrEstimateRevision.findUnique({ where: { id: revisionId }, include: { lines: true } });
  if (!r) throw notFound("Estimate");
  await tenderGuard(actor, "tender.estimate.edit", "estimate.finalize", { type: "TdrTender", id: r.tenderId });
  if (r.status !== "DRAFT") throw rule("Already finalized.");
  if (r.lines.length === 0 && r.manualBidPrice === null) throw rule("Add estimate lines or a bid price before finalizing.");
  const t = calculateEstimate({ lines: r.lines.map((l) => ({ category: l.category, quantity: l.quantity, unitCost: l.unitCost })), overheadMode: r.overheadMode as "PERCENT", overheadValue: r.overheadValue, markupPercent: r.markupPercent, manualBidPrice: r.manualBidPrice });
  return db.$transaction(async (tx) => {
    const u = await tx.tdrEstimateRevision.updateMany({
      where: { id: revisionId, version: expectedVersion, status: "DRAFT" },
      data: { status: "FINAL", directCost: toDbAmount(t.directCost), overheadAmount: toDbAmount(t.overheadAmount), totalCost: toDbAmount(t.totalCost), markupAmount: toDbAmount(t.markupAmount), calculatedBid: toDbAmount(t.calculatedBid), bidPrice: toDbAmount(t.bidPrice), finalizedById: actor.userId!, finalizedAt: new Date(), version: { increment: 1 } },
    });
    if (!u.count) throw conflict("This estimate was changed meanwhile. Reload and review before finalizing.");
    await recordAudit(tx, actor, { module: "tender", action: "estimate.finalize", entityType: "TdrTender", entityId: r.tenderId, after: { revisionId, revision: r.revision, bidPrice: t.bidPrice.toFixed(2), totalCost: t.totalCost.toFixed(2), currency: r.currency }, result: "SUCCESS" });
    return tx.tdrEstimateRevision.findUniqueOrThrow({ where: { id: revisionId } });
  });
}
