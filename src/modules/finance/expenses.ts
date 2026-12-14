import { z } from "zod";
import type { FinExpenseDocStatus, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { AppError, conflict, notFound, rule, validation } from "@/lib/errors";
import { add, dec, sumByCurrency, toDbAmount } from "@/lib/money";
import { todayDateOnly } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getFileMeta, storeFile } from "@/modules/platform/files/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { financeGuard } from "./access";
import { currency, dateOnly, money, normalizeDocNumber, optText, reqText, requireReason } from "./common";
import { COST_CATEGORIES } from "./calculations";
import { ADJUSTMENT_NOTE, assertPeriodOpen, isPeriodKey, periodKeyOf } from "./periods";
import { findOrCreateSupplier, normalizeSupplier } from "./purchasing";

// ── Company overhead categories (configured by Finance; none are invented) ──
export async function listOverheadCategories(actor: Actor) {
  await financeGuard(actor, "finance.read", "overhead.list");
  return db.finOverheadCategory.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }] });
}

export async function upsertOverheadCategory(actor: Actor, id: string | null, input: { name: string; active: boolean }) {
  await financeGuard(actor, "finance.edit", id ? "overhead.update" : "overhead.create");
  const d = z.object({ name: reqText(2, 100, "Name is required"), active: z.boolean() }).parse(input);
  return db.$transaction(async (tx) => {
    const before = id ? await tx.finOverheadCategory.findUnique({ where: { id } }) : null;
    if (id && !before) throw notFound("Overhead category");
    const clash = await tx.finOverheadCategory.findFirst({ where: { name: { equals: d.name, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) } });
    if (clash) throw conflict("An overhead category with this name already exists.");
    const after = id ? await tx.finOverheadCategory.update({ where: { id }, data: d }) : await tx.finOverheadCategory.create({ data: { ...d, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "finance", action: id ? "overhead.update" : "overhead.create", entityType: "FinOverheadCategory", entityId: after.id, before, after, result: "SUCCESS" });
    return after;
  });
}

// ── Expense documents ──
const allocationInput = z.object({
  projectId: optText(40),
  overheadCategoryId: optText(40),
  category: z.enum(COST_CATEGORIES as [string, ...string[]]).optional().nullable().transform((s) => s || null),
  internalPoId: optText(40),
  amount: money("Allocation amount", { allowNegative: true }),
  tax: money("Allocation tax", { allowNegative: true }),
  memo: optText(300),
});

export const expenseDocInput = z.object({
  type: z.enum(["SUPPLIER_INVOICE", "PAYROLL", "RECEIPT", "OTHER"]),
  supplier: optText(200),
  documentNumber: optText(80),
  documentDate: dateOnly("Document date"),
  periodKey: optText(7),
  currency,
  subtotal: money("Subtotal", { allowNegative: true }),
  tax: money("Tax", { allowNegative: true }),
  description: optText(2000),
  allocations: z.array(allocationInput).max(100),
  duplicateOverrideReason: optText(500),
  correctsId: optText(40),
});
type DocInput = z.output<typeof expenseDocInput>;

/** Validates the targets of each allocation (project currency, PO belongs to project and is approved, overhead active). */
type AllocTarget = { projectId: string | null; overheadCategoryId: string | null; category: string | null; internalPoId: string | null };
async function checkAllocations(d: { currency: string; allocations: AllocTarget[] }) {
  const errs: Record<string, string> = {};
  const projectIds = [...new Set(d.allocations.map((a) => a.projectId).filter((x): x is string => !!x))];
  const poIds = [...new Set(d.allocations.map((a) => a.internalPoId).filter((x): x is string => !!x))];
  const ohIds = [...new Set(d.allocations.map((a) => a.overheadCategoryId).filter((x): x is string => !!x))];
  const [projects, pos, ohs] = await Promise.all([
    db.finProject.findMany({ where: { id: { in: projectIds } } }),
    db.finInternalPo.findMany({ where: { id: { in: poIds } } }),
    db.finOverheadCategory.findMany({ where: { id: { in: ohIds } } }),
  ]);
  d.allocations.forEach((a, i) => {
    const k = `allocations.${i}`;
    if (!!a.projectId === !!a.overheadCategoryId) return void (errs[k] = "Choose either a project or a company overhead category.");
    if (a.projectId) {
      const p = projects.find((x) => x.id === a.projectId);
      if (!p) return void (errs[k] = "Unknown project.");
      if (p.status === "CLOSED_OUT") return void (errs[k] = `${p.jobNumber} has been financially closed out.`);
      if (p.currency !== d.currency) return void (errs[k] = `${p.jobNumber} is in ${p.currency}; this document is in ${d.currency}. Currencies are never mixed.`);
      if (!a.category) return void (errs[k] = "Choose the cost category.");
      if (a.internalPoId) {
        const po = pos.find((x) => x.id === a.internalPoId);
        if (!po || po.projectId !== p.id) return void (errs[k] = "The internal PO does not belong to this project.");
        if (!["APPROVED", "CLOSED"].includes(po.status)) return void (errs[k] = `${po.number} is ${po.status.toLowerCase().replace("_", " ")}; only approved POs can receive expenses.`);
      }
    } else {
      const oh = ohs.find((x) => x.id === a.overheadCategoryId);
      if (!oh) return void (errs[k] = "Unknown overhead category.");
      if (!oh.active) return void (errs[k] = `Overhead category “${oh.name}” is inactive.`);
      if (a.internalPoId || a.category) return void (errs[k] = "Company overhead allocations take no project cost category or PO.");
    }
  });
  if (Object.keys(errs).length) throw validation("Check the allocations.", errs);
}

/** Σ allocations must equal the document exactly (amount and tax separately) before posting. */
export function reconcile(d: { subtotal: Prisma.Decimal | string | { toString(): string }; tax: Prisma.Decimal | string | { toString(): string }; allocations: Array<{ amount: { toString(): string }; tax: { toString(): string } }> }) {
  const a = add(...d.allocations.map((x) => x.amount));
  const t = add(...d.allocations.map((x) => x.tax));
  return { allocated: a, allocatedTax: t, amountDiff: dec(d.subtotal).minus(a), taxDiff: dec(d.tax).minus(t), ok: a.equals(dec(d.subtotal)) && t.equals(dec(d.tax)) };
}

async function duplicateCheck(d: DocInput, supplierId: string | null, excludeId?: string) {
  if (!supplierId) return;
  const not = excludeId ? { id: { not: excludeId } } : {};
  if (d.documentNumber) {
    const same = await db.finExpenseDoc.findMany({ where: { supplierId, normalizedNumber: normalizeDocNumber(d.documentNumber), ...not } });
    const live = same.filter((s) => s.status !== "REVERSED");
    if (live.length) throw new AppError("CONFLICT", `Duplicate supplier invoice: ${d.documentNumber} from this supplier is already recorded (${live[0].status.toLowerCase()}).`, { documentNumber: "Already recorded for this supplier. To correct a posted invoice, reverse it first and re-enter it." });
    if (same.length && !d.correctsId) d.correctsId = same[0].id; // re-entry of a reversed invoice: keep the correction chain
  }
  const similar = await db.finExpenseDoc.findFirst({ where: { supplierId, documentDate: d.documentDate, total: toDbAmount(add(d.subtotal, d.tax)), status: { not: "REVERSED" }, ...not } });
  if (similar && (d.duplicateOverrideReason?.length ?? 0) < 5) {
    throw new AppError("CONFLICT", "Possible duplicate: this supplier already has a document with the same date and total.", { duplicateOverrideReason: `Similar: ${similar.documentNumber ?? "(no number)"} — confirm with a reason if this is a different invoice.` });
  }
}

function docFields(d: DocInput, supplierId: string | null) {
  const periodKey = d.periodKey ?? periodKeyOf(d.documentDate);
  if (!isPeriodKey(periodKey)) throw validation("Posting period must be YYYY-MM.", { periodKey: "Use YYYY-MM." });
  if (periodKey < periodKeyOf(d.documentDate)) throw validation("The posting period cannot be before the document date.", { periodKey: "Use the document's month or a later open month." });
  return {
    type: d.type, supplierId, documentNumber: d.documentNumber, normalizedNumber: d.documentNumber ? normalizeDocNumber(d.documentNumber) : null, documentDate: d.documentDate, periodKey,
    currency: d.currency, subtotal: toDbAmount(d.subtotal), tax: toDbAmount(d.tax), total: toDbAmount(add(d.subtotal, d.tax)), description: d.description, duplicateOverrideReason: d.duplicateOverrideReason, correctsId: d.correctsId,
  };
}

export async function createExpenseDoc(actor: Actor, input: z.input<typeof expenseDocInput>, file?: { bytes: Buffer; filename: string } | null) {
  await financeGuard(actor, "finance.edit", "expense.create");
  const d = expenseDocInput.parse(input);
  if (d.type === "SUPPLIER_INVOICE" && (!d.supplier || !d.documentNumber)) throw validation("Supplier invoices need the supplier and the invoice number.", { ...(!d.supplier ? { supplier: "Required" } : {}), ...(!d.documentNumber ? { documentNumber: "Required" } : {}) });
  await checkAllocations(d);
  const existingSupplier = d.supplier ? await db.finSupplier.findUnique({ where: { normalizedName: normalizeSupplier(d.supplier) } }) : null;
  await duplicateCheck(d, existingSupplier?.id ?? null);
  const stored = file ? await storeFile(actor, { bytes: file.bytes, filename: file.filename, ownerModule: "finance" }) : null;
  return db.$transaction(async (tx) => {
    const supplier = d.supplier ? await findOrCreateSupplier(tx, actor, d.supplier) : null;
    const doc = await tx.finExpenseDoc.create({ data: { ...docFields(d, supplier?.id ?? null), fileId: stored?.id ?? null, createdById: actor.userId!, allocations: { create: allocRows(d) } } });
    await recordAudit(tx, actor, { module: "finance", action: "expense.create", entityType: "FinExpenseDoc", entityId: doc.id, after: doc, reason: d.duplicateOverrideReason ? `Possible duplicate confirmed: ${d.duplicateOverrideReason}` : undefined, result: "SUCCESS" });
    return doc;
  });
}

function allocRows(d: DocInput) {
  return d.allocations.map((a, i) => ({ projectId: a.projectId, overheadCategoryId: a.overheadCategoryId, category: (a.category as "MATERIALS") ?? null, internalPoId: a.internalPoId, amount: toDbAmount(a.amount), tax: toDbAmount(a.tax), memo: a.memo, sortOrder: i }));
}

export async function updateExpenseDoc(actor: Actor, docId: string, expectedVersion: number, input: z.input<typeof expenseDocInput>) {
  await financeGuard(actor, "finance.edit", "expense.update", { type: "FinExpenseDoc", id: docId });
  const before = await db.finExpenseDoc.findUnique({ where: { id: docId }, include: { allocations: true } });
  if (!before) throw notFound("Expense document");
  if (before.status !== "DRAFT") throw rule("Posted documents are never edited. Reverse it and enter a corrected document.");
  const d = expenseDocInput.parse(input);
  if (d.type === "SUPPLIER_INVOICE" && (!d.supplier || !d.documentNumber)) throw validation("Supplier invoices need the supplier and the invoice number.");
  await checkAllocations(d);
  const existingSupplier = d.supplier ? await db.finSupplier.findUnique({ where: { normalizedName: normalizeSupplier(d.supplier) } }) : null;
  await duplicateCheck(d, existingSupplier?.id ?? null, docId);
  return db.$transaction(async (tx) => {
    const supplier = d.supplier ? await findOrCreateSupplier(tx, actor, d.supplier) : null;
    const r = await tx.finExpenseDoc.updateMany({ where: { id: docId, version: expectedVersion, status: "DRAFT" }, data: { ...docFields(d, supplier?.id ?? null), version: { increment: 1 } } });
    if (!r.count) throw conflict("This document was changed by someone else (or posted). Reload and try again.");
    await tx.finAllocation.deleteMany({ where: { docId } });
    await tx.finAllocation.createMany({ data: allocRows(d).map((a) => ({ ...a, docId })) });
    const after = await tx.finExpenseDoc.findUniqueOrThrow({ where: { id: docId }, include: { allocations: true } });
    await recordAudit(tx, actor, { module: "finance", action: "expense.update", entityType: "FinExpenseDoc", entityId: docId, before, after, result: "SUCCESS" });
    return after;
  });
}

/** Posting writes immutable ledger entries. Requires exact reconciliation and an open period. */
export async function postExpenseDoc(actor: Actor, docId: string, expectedVersion: number) {
  await financeGuard(actor, "finance.edit", "expense.post", { type: "FinExpenseDoc", id: docId });
  const doc = await db.finExpenseDoc.findUnique({ where: { id: docId }, include: { allocations: { orderBy: { sortOrder: "asc" } } } });
  if (!doc) throw notFound("Expense document");
  if (doc.status !== "DRAFT") throw rule("Only draft documents can be posted.");
  if (!doc.allocations.length) throw rule("Allocate the document before posting.");
  const rec = reconcile(doc);
  if (!rec.ok) throw rule(`Allocations do not reconcile with the document: amount difference ${rec.amountDiff.toFixed(2)}, tax difference ${rec.taxDiff.toFixed(2)} ${doc.currency}.`);
  // Re-check targets at posting time (PO may have been cancelled, project closed out, currency changed).
  await checkAllocations(doc);
  return db.$transaction(async (tx) => {
    const { reopened } = await assertPeriodOpen(tx, doc.periodKey, "This document");
    const r = await tx.finExpenseDoc.updateMany({ where: { id: docId, version: expectedVersion, status: "DRAFT" }, data: { status: "POSTED", postedById: actor.userId!, postedAt: new Date(), version: { increment: 1 } } });
    if (!r.count) throw conflict("This document was changed meanwhile. Reload and review before posting.");
    await tx.finExpenseEntry.createMany({
      data: doc.allocations.map((a) => ({ docId, allocationId: a.id, kind: "POST", projectId: a.projectId, category: a.category, internalPoId: a.internalPoId, overheadCategoryId: a.overheadCategoryId, currency: doc.currency, amount: a.amount, tax: a.tax, periodKey: doc.periodKey, createdById: actor.userId! })),
    });
    await recordAudit(tx, actor, { module: "finance", action: "expense.post", entityType: "FinExpenseDoc", entityId: docId, after: { periodKey: doc.periodKey, subtotal: doc.subtotal.toString(), tax: doc.tax.toString(), currency: doc.currency, allocations: doc.allocations.length }, reason: reopened ? ADJUSTMENT_NOTE : undefined, result: "SUCCESS" });
  });
}

/** Reversal: negating entries in an open period (default: the current month). The original stays visible. */
export async function reverseExpenseDoc(actor: Actor, docId: string, reason: string, periodKey?: string) {
  await financeGuard(actor, "finance.edit", "expense.reverse", { type: "FinExpenseDoc", id: docId });
  requireReason(reason, 5, "Explain why the document is reversed.");
  const doc = await db.finExpenseDoc.findUnique({ where: { id: docId } });
  if (!doc) throw notFound("Expense document");
  if (doc.status !== "POSTED") throw rule("Only posted documents can be reversed.");
  const key = periodKey || periodKeyOf(todayDateOnly());
  if (key < doc.periodKey) throw validation("The reversal period cannot be before the original posting period.", { periodKey: `Use ${doc.periodKey} or later.` });
  return db.$transaction(async (tx) => {
    const { reopened } = await assertPeriodOpen(tx, key, "The reversal");
    const r = await tx.finExpenseDoc.updateMany({ where: { id: docId, status: "POSTED" }, data: { status: "REVERSED", reversedById: actor.userId!, reversedAt: new Date(), reversalReason: reason.trim(), reversalPeriodKey: key, version: { increment: 1 } } });
    if (!r.count) throw conflict("This document was changed meanwhile.");
    const entries = await tx.finExpenseEntry.findMany({ where: { docId, kind: "POST" } });
    await tx.finExpenseEntry.createMany({
      data: entries.map((e) => ({ docId, allocationId: e.allocationId, kind: "REVERSAL", projectId: e.projectId, category: e.category, internalPoId: e.internalPoId, overheadCategoryId: e.overheadCategoryId, currency: e.currency, amount: dec(e.amount).negated().toFixed(2), tax: dec(e.tax).negated().toFixed(2), periodKey: key, reversalOfId: e.id, createdById: actor.userId! })),
    });
    await recordAudit(tx, actor, { module: "finance", action: "expense.reverse", entityType: "FinExpenseDoc", entityId: docId, before: { status: "POSTED" }, after: { status: "REVERSED", reversalPeriodKey: key, entries: entries.length }, reason: reopened ? `${reason} · ${ADJUSTMENT_NOTE}` : reason, result: "SUCCESS" });
  });
}

export async function listExpenseDocs(actor: Actor, filter: { q?: string; status?: FinExpenseDocStatus | "ALL"; periodKey?: string } = {}) {
  await financeGuard(actor, "finance.read", "expense.list");
  const q = filter.q?.trim();
  const suppliers = q ? await db.finSupplier.findMany({ where: { name: { contains: q, mode: "insensitive" } }, select: { id: true } }) : [];
  const rows = await db.finExpenseDoc.findMany({
    where: {
      ...(filter.status && filter.status !== "ALL" ? { status: filter.status } : {}),
      ...(filter.periodKey ? { periodKey: filter.periodKey } : {}),
      ...(q ? { OR: [{ documentNumber: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }, { supplierId: { in: suppliers.map((s) => s.id) } }] } : {}),
    },
    orderBy: [{ documentDate: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
  const sup = await db.finSupplier.findMany({ where: { id: { in: rows.map((r) => r.supplierId).filter((x): x is string => !!x) } } });
  return rows.map((r) => ({ ...r, supplierName: r.supplierId ? (sup.find((s) => s.id === r.supplierId)?.name ?? "Unknown") : null }));
}

export async function getExpenseDoc(actor: Actor, docId: string) {
  await financeGuard(actor, "finance.read", "expense.view", { type: "FinExpenseDoc", id: docId });
  const doc = await db.finExpenseDoc.findUnique({ where: { id: docId }, include: { allocations: { orderBy: { sortOrder: "asc" } } } });
  if (!doc) throw notFound("Expense document");
  const [supplier, entries, projects, pos, ohs, file, corrections] = await Promise.all([
    doc.supplierId ? db.finSupplier.findUnique({ where: { id: doc.supplierId } }) : null,
    db.finExpenseEntry.findMany({ where: { docId }, orderBy: { createdAt: "asc" } }),
    db.finProject.findMany({ where: { id: { in: doc.allocations.map((a) => a.projectId).filter((x): x is string => !!x) } }, select: { id: true, name: true, jobNumber: true, currency: true } }),
    db.finInternalPo.findMany({ where: { id: { in: doc.allocations.map((a) => a.internalPoId).filter((x): x is string => !!x) } }, select: { id: true, number: true } }),
    db.finOverheadCategory.findMany({ where: { id: { in: doc.allocations.map((a) => a.overheadCategoryId).filter((x): x is string => !!x) } } }),
    doc.fileId ? getFileMeta(doc.fileId) : null,
    db.finExpenseDoc.findMany({ where: { OR: [{ correctsId: docId }, ...(doc.correctsId ? [{ id: doc.correctsId }] : [])] }, select: { id: true, documentNumber: true, status: true, correctsId: true } }),
  ]);
  const people = await getUsersBasic([doc.createdById, doc.postedById, doc.reversedById].filter((x): x is string => !!x));
  return { ...doc, supplier, entries, projects, pos, ohs, file, corrections, people, reconciliation: reconcile(doc) };
}

/** Options for the allocation editor: active/setup projects, their approved POs, active overhead categories. */
export async function allocationOptions(actor: Actor) {
  await financeGuard(actor, "finance.edit", "expense.options");
  const [projects, pos, ohs] = await Promise.all([
    db.finProject.findMany({ where: { status: { not: "CLOSED_OUT" } }, select: { id: true, name: true, jobNumber: true, currency: true }, orderBy: { jobNumber: "asc" } }),
    db.finInternalPo.findMany({ where: { status: { in: ["APPROVED", "CLOSED"] } }, select: { id: true, number: true, projectId: true, description: true } }),
    db.finOverheadCategory.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
  ]);
  return { projects, pos, overheadCategories: ohs };
}

/** Company overhead (separate from direct project costs), per period and currency. */
export async function overheadSummary(actor: Actor, fromPeriod: string, toPeriod: string) {
  await financeGuard(actor, "finance.read", "overhead.summary");
  const entries = await db.finExpenseEntry.findMany({ where: { overheadCategoryId: { not: null }, periodKey: { gte: fromPeriod, lte: toPeriod } } });
  const cats = await db.finOverheadCategory.findMany();
  const byCat = new Map<string, Map<string, ReturnType<typeof dec>>>();
  for (const e of entries) {
    const m = byCat.get(e.overheadCategoryId!) ?? new Map();
    m.set(e.currency, (m.get(e.currency) ?? dec(0)).plus(dec(e.amount)));
    byCat.set(e.overheadCategoryId!, m);
  }
  return { rows: [...byCat].map(([id, m]) => ({ id, name: cats.find((c) => c.id === id)?.name ?? "Unknown", totals: m })), totals: sumByCurrency(entries, (e) => e.amount, (e) => e.currency) };
}

