import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import { toDbAmount } from "@/lib/money";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { findByReference, mapModuleRecord } from "@/modules/platform/registry/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { getFileMeta, storeFile } from "@/modules/platform/files/service";
import { financeGuard } from "./access";
import { onChangeOrderApproved } from "./handover";
import { currency, money, nextNumber, optDateOnly, optText, reqText, requireReason } from "./common";
import { projectFinancials } from "./calculations";

export const projectInput = z.object({
  name: reqText(2, 200, "Project name is required"),
  jobNumber: optText(40),
  companyReference: optText(40),
  clientName: optText(200),
  projectAddress: optText(300),
  currency,
  originalContractValue: money("Original contract value"),
  notes: optText(4000),
});

/** Manual creation by Finance (awards normally arrive through the C → D handover in Phase 6). */
export async function createFinProject(actor: Actor, input: z.input<typeof projectInput>) {
  await financeGuard(actor, "finance.edit", "project.create");
  const d = projectInput.parse(input);
  const cp = d.companyReference ? await findByReference(d.companyReference.toUpperCase()) : null;
  if (d.companyReference && !cp) throw validation("Unknown company project reference.", { companyReference: "No permanent project reference with this value exists." });
  if (cp && cp.mappings.some((m) => m.module === "finance")) throw conflict(`${cp.reference} already has a financial project.`);
  return db.$transaction(async (tx) => {
    const jobNumber = d.jobNumber ?? (await nextNumber(tx, "J"));
    if (await tx.finProject.findUnique({ where: { jobNumber } })) throw validation("This job number is already used.", { jobNumber: "Must be unique." });
    const p = await tx.finProject.create({
      data: { name: d.name, jobNumber, companyProjectId: cp?.id ?? null, companyReference: cp?.reference ?? null, clientName: d.clientName, projectAddress: d.projectAddress, currency: d.currency, originalContractValue: toDbAmount(d.originalContractValue), notes: d.notes, createdById: actor.userId! },
    });
    if (cp) await mapModuleRecord(tx, actor, cp.id, "finance", "FinProject", p.id);
    await recordAudit(tx, actor, { module: "finance", action: "project.create", entityType: "FinProject", entityId: p.id, after: p, result: "SUCCESS" });
    return p;
  });
}

export async function updateFinProject(actor: Actor, id: string, expectedVersion: number, input: z.input<typeof projectInput>) {
  await financeGuard(actor, "finance.edit", "project.update", { type: "FinProject", id });
  const before = await db.finProject.findUnique({ where: { id } });
  if (!before) throw notFound("Financial project");
  if (before.status === "CLOSED_OUT") throw rule("This project has been financially closed out.");
  const d = projectInput.parse(input);
  if (before.status !== "SETUP" && (d.currency !== before.currency || !d.originalContractValue.equals(before.originalContractValue.toString()))) {
    throw rule("The original contract value and currency are locked once the project is active. Record changes as change orders.");
  }
  if (d.companyReference !== (before.companyReference ?? null) && before.companyReference) throw rule("The permanent company reference cannot be changed.");
  const cp = !before.companyReference && d.companyReference ? await findByReference(d.companyReference.toUpperCase()) : null;
  if (!before.companyReference && d.companyReference && !cp) throw validation("Unknown company project reference.", { companyReference: "No permanent project reference with this value exists." });
  return db.$transaction(async (tx) => {
    const r = await tx.finProject.updateMany({
      where: { id, version: expectedVersion },
      data: { name: d.name, jobNumber: d.jobNumber ?? before.jobNumber, clientName: d.clientName, projectAddress: d.projectAddress, currency: d.currency, originalContractValue: toDbAmount(d.originalContractValue), notes: d.notes, ...(cp ? { companyProjectId: cp.id, companyReference: cp.reference } : {}), version: { increment: 1 } },
    });
    if (!r.count) throw conflict("This project was changed by someone else. Reload and try again.");
    if (cp) await mapModuleRecord(tx, actor, cp.id, "finance", "FinProject", id);
    const after = await tx.finProject.findUniqueOrThrow({ where: { id } });
    await recordAudit(tx, actor, { module: "finance", action: "project.update", entityType: "FinProject", entityId: id, before, after, result: "SUCCESS" });
    return after;
  });
}

export async function activateFinProject(actor: Actor, id: string) {
  await financeGuard(actor, "finance.edit", "project.activate", { type: "FinProject", id });
  const p = await db.finProject.findUnique({ where: { id } });
  if (!p) throw notFound("Financial project");
  if (p.status !== "SETUP") throw rule("Only projects in setup can be activated.");
  return db.$transaction(async (tx) => {
    const after = await tx.finProject.update({ where: { id }, data: { status: "ACTIVE", version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "finance", action: "project.activate", entityType: "FinProject", entityId: id, before: { status: p.status }, after: { status: "ACTIVE" }, result: "SUCCESS" });
    return after;
  });
}

/** Closeout blockers: anything still open that would change the project's numbers. */
export async function closeoutBlockers(projectId: string) {
  const [pendingPos, openPos, draftCos, draftDocs] = await Promise.all([
    db.finInternalPo.count({ where: { projectId, status: { in: ["DRAFT", "PENDING_APPROVAL"] } } }),
    db.finInternalPo.count({ where: { projectId, status: "APPROVED" } }),
    db.finChangeOrder.count({ where: { projectId, status: "DRAFT" } }),
    db.finExpenseDoc.count({ where: { status: "DRAFT", allocations: { some: { projectId } } } }),
  ]);
  const out: string[] = [];
  if (pendingPos) out.push(`${pendingPos} internal PO(s) in draft or awaiting approval`);
  if (openPos) out.push(`${openPos} approved internal PO(s) still open — close or cancel them`);
  if (draftCos) out.push(`${draftCos} change order(s) still in draft`);
  if (draftDocs) out.push(`${draftDocs} unposted expense document(s) allocated to this project`);
  return out;
}

export async function closeoutFinProject(actor: Actor, id: string, notes: string) {
  await financeGuard(actor, "finance.closeout", "project.closeout", { type: "FinProject", id });
  const p = await db.finProject.findUnique({ where: { id } });
  if (!p) throw notFound("Financial project");
  if (p.status !== "ACTIVE") throw rule("Only active projects can be closed out.");
  requireReason(notes, 5, "Closeout notes are required.", "notes");
  const blockers = await closeoutBlockers(id);
  if (blockers.length) throw rule(`Cannot close out yet: ${blockers.join("; ")}.`);
  const f = await getProjectFinancials(id);
  return db.$transaction(async (tx) => {
    const after = await tx.finProject.update({ where: { id }, data: { status: "CLOSED_OUT", closedAt: new Date(), closedById: actor.userId!, closeoutNotes: notes.trim(), version: { increment: 1 } } });
    await recordAudit(tx, actor, {
      module: "finance", action: "project.closeout", entityType: "FinProject", entityId: id, before: { status: p.status }, reason: notes.trim(),
      after: { status: "CLOSED_OUT", revisedContractValue: f.revisedContractValue.toFixed(2), actual: f.actual.toFixed(2), outstandingReceivable: f.outstandingReceivable.toFixed(2), currency: p.currency }, result: "SUCCESS",
    });
    return after;
  });
}

/** Loads everything needed for the calculations of one project. */
export async function getProjectFinancials(projectId: string) {
  const p = await db.finProject.findUniqueOrThrow({ where: { id: projectId } });
  const [cos, budget, entries, pos, invoices] = await Promise.all([
    db.finChangeOrder.findMany({ where: { projectId } }),
    db.finBudgetRevision.findFirst({ where: { projectId, status: "APPROVED" }, orderBy: { revision: "desc" }, include: { lines: true } }),
    db.finExpenseEntry.findMany({ where: { projectId } }),
    db.finInternalPo.findMany({ where: { projectId } }),
    db.finClientInvoice.findMany({ where: { projectId }, include: { payments: true, credits: true } }),
  ]);
  return projectFinancials({
    originalContractValue: p.originalContractValue,
    changeOrders: cos,
    approvedBudget: budget ? budget.lines : null,
    expenses: entries,
    internalPos: pos,
    invoices: invoices.map((v) => ({ status: v.status, subtotal: v.subtotal, total: v.total, holdbackAmount: v.holdbackAmount, holdbackReleased: !!v.holdbackReleasedAt, payments: v.payments.filter((x) => !x.reversedAt).map((x) => x.amount), credits: v.credits.map((c) => c.amount) })),
  });
}

export async function listFinProjects(actor: Actor, filter: { q?: string; status?: string } = {}) {
  await financeGuard(actor, "finance.read", "project.list");
  const q = filter.q?.trim();
  const where: Prisma.FinProjectWhereInput = {
    ...(filter.status && filter.status !== "ALL" ? { status: filter.status as "ACTIVE" } : {}),
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { jobNumber: { contains: q, mode: "insensitive" } }, { companyReference: { contains: q, mode: "insensitive" } }, { clientName: { contains: q, mode: "insensitive" } }] } : {}),
  };
  const rows = await db.finProject.findMany({ where, orderBy: { createdAt: "desc" }, take: 300 });
  return Promise.all(rows.map(async (p) => ({ ...p, financials: await getProjectFinancials(p.id) })));
}

export async function getFinProject(actor: Actor, id: string) {
  await financeGuard(actor, "finance.read", "project.view", { type: "FinProject", id });
  const p = await db.finProject.findUnique({
    where: { id },
    include: {
      clientPos: { orderBy: { createdAt: "asc" } },
      changeOrders: { orderBy: { number: "desc" } },
      budgets: { orderBy: { revision: "desc" }, include: { lines: { orderBy: { sortOrder: "asc" } } } },
      internalPos: { orderBy: { createdAt: "desc" } },
      clientInvoices: { orderBy: { issueDate: "desc" }, include: { payments: { orderBy: { receivedDate: "asc" } }, credits: { orderBy: { issueDate: "asc" } } } },
      documents: { orderBy: { uploadedAt: "desc" } },
    },
  });
  if (!p) throw notFound("Financial project");
  const financials = await getProjectFinancials(id);
  const userIds = [p.createdById, p.closedById, ...p.changeOrders.flatMap((c) => [c.createdById, c.decidedById]), ...p.budgets.flatMap((b) => [b.createdById, b.approvedById]), ...p.internalPos.flatMap((x) => [x.createdById, x.decidedById, x.responsibleUserId]), ...p.documents.map((d) => d.uploadedById)];
  const people = await getUsersBasic([...new Set(userIds.filter((x): x is string => !!x))]);
  const fileIds = [...p.documents.map((d) => d.fileId), ...p.clientPos.map((c) => c.fileId), ...p.clientInvoices.map((c) => c.fileId), ...p.internalPos.map((c) => c.fileId), ...p.changeOrders.map((c) => c.fileId)].filter((x): x is string => !!x);
  const files = new Map((await Promise.all(fileIds.map((f) => getFileMeta(f)))).filter(Boolean).map((f) => [f!.id, f!]));
  const suppliers = await db.finSupplier.findMany({ where: { id: { in: p.internalPos.map((x) => x.supplierId) } } });
  const entries = await db.finExpenseEntry.findMany({ where: { projectId: id }, orderBy: { createdAt: "desc" }, take: 500 });
  const docs = await db.finExpenseDoc.findMany({ where: { id: { in: [...new Set(entries.map((e) => e.docId))] } }, select: { id: true, type: true, documentNumber: true, documentDate: true, supplierId: true, status: true } });
  const docSuppliers = await db.finSupplier.findMany({ where: { id: { in: docs.map((d) => d.supplierId).filter((x): x is string => !!x) } } });
  return { ...p, financials, people, files, suppliers: [...suppliers, ...docSuppliers], entries, expenseDocs: docs, blockers: p.status === "ACTIVE" ? await closeoutBlockers(id) : [] };
}

// ── Client POs (issued by the client to Ashrah Painting) ──
export const clientPoInput = z.object({ poNumber: reqText(1, 60, "PO number is required"), issuedDate: optDateOnly, amount: z.string().trim().optional().nullable(), description: optText(1000) });

export async function addClientPo(actor: Actor, projectId: string, input: z.input<typeof clientPoInput>, file?: { bytes: Buffer; filename: string } | null) {
  await financeGuard(actor, "finance.edit", "client_po.add", { type: "FinProject", id: projectId });
  const p = await db.finProject.findUnique({ where: { id: projectId } });
  if (!p) throw notFound("Financial project");
  if (p.status === "CLOSED_OUT") throw rule("This project has been financially closed out.");
  const d = clientPoInput.parse(input);
  const amount = d.amount ? money("Amount").parse(d.amount) : null;
  if (await db.finClientPo.findUnique({ where: { projectId_poNumber: { projectId, poNumber: d.poNumber } } })) throw conflict(`Client PO ${d.poNumber} is already recorded on this project.`);
  const stored = file ? await storeFile(actor, { bytes: file.bytes, filename: file.filename, ownerModule: "finance" }) : null;
  return db.$transaction(async (tx) => {
    const po = await tx.finClientPo.create({ data: { projectId, poNumber: d.poNumber, issuedDate: d.issuedDate, amount: amount ? toDbAmount(amount) : null, currency: p.currency, description: d.description, fileId: stored?.id ?? null, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "finance", action: "client_po.add", entityType: "FinProject", entityId: projectId, after: po, result: "SUCCESS" });
    return po;
  });
}

// ── Supporting documents ──
export const FIN_DOC_CATEGORIES = ["Contract", "Client PO", "Change order", "Budget", "Invoice", "Payment", "Correspondence", "Closeout", "Other"] as const;

export async function uploadFinDocument(actor: Actor, projectId: string, input: { title: string; category: string }, file: { bytes: Buffer; filename: string }) {
  await financeGuard(actor, "finance.edit", "document.upload", { type: "FinProject", id: projectId });
  const d = z.object({ title: reqText(2, 200, "Title is required"), category: z.enum(FIN_DOC_CATEGORIES) }).parse(input);
  if (!(await db.finProject.findUnique({ where: { id: projectId } }))) throw notFound("Financial project");
  const stored = await storeFile(actor, { bytes: file.bytes, filename: file.filename, ownerModule: "finance" });
  return db.$transaction(async (tx) => {
    const doc = await tx.finDocument.create({ data: { projectId, title: d.title, category: d.category, fileId: stored.id, uploadedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "finance", action: "document.upload", entityType: "FinProject", entityId: projectId, after: doc, result: "SUCCESS" });
    return doc;
  });
}

// ── Change orders ──
export const changeOrderInput = z.object({
  title: reqText(2, 200, "Title is required"),
  description: optText(4000),
  kind: z.enum(["ADDITION", "DEDUCTION"]),
  amount: money("Amount", { allowZero: false }),
  clientReference: optText(80),
  operationalScope: optText(4000),
});

export async function createChangeOrder(actor: Actor, projectId: string, input: z.input<typeof changeOrderInput>) {
  await financeGuard(actor, "finance.edit", "change_order.create", { type: "FinProject", id: projectId });
  const p = await db.finProject.findUnique({ where: { id: projectId } });
  if (!p) throw notFound("Financial project");
  if (p.status === "CLOSED_OUT") throw rule("This project has been financially closed out.");
  const d = changeOrderInput.parse(input);
  const signed = d.kind === "DEDUCTION" ? d.amount.negated() : d.amount;
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fin-co:${projectId}`}))`;
    const last = await tx.finChangeOrder.findFirst({ where: { projectId }, orderBy: { number: "desc" } });
    const co = await tx.finChangeOrder.create({ data: { projectId, number: (last?.number ?? 0) + 1, title: d.title, description: d.description, amount: toDbAmount(signed), clientReference: d.clientReference, operationalScope: d.operationalScope, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "finance", action: "change_order.create", entityType: "FinProject", entityId: projectId, after: co, result: "SUCCESS" });
    return co;
  });
}

/** Approve / reject a draft change order, or void an approved one (with reason). Only APPROVED ones change contract value. */
export async function decideChangeOrder(actor: Actor, changeOrderId: string, decision: "APPROVED" | "REJECTED" | "VOID", reason?: string) {
  const co = await db.finChangeOrder.findUnique({ where: { id: changeOrderId }, include: { project: true } });
  if (!co) throw notFound("Change order");
  await financeGuard(actor, "finance.budget.approve", `change_order.${decision.toLowerCase()}`, { type: "FinProject", id: co.projectId });
  if (co.project.status === "CLOSED_OUT") throw rule("This project has been financially closed out.");
  const allowed = decision === "VOID" ? ["APPROVED", "DRAFT"].includes(co.status) : co.status === "DRAFT";
  if (!allowed) throw rule(`A ${co.status.toLowerCase()} change order cannot be ${decision === "VOID" ? "voided" : decision.toLowerCase()}.`);
  if (decision !== "APPROVED") requireReason(reason);
  if (decision === "APPROVED" && co.createdById === actor.userId && actor.role !== "CEO") throw rule("You cannot approve a change order you created.");
  return db.$transaction(async (tx) => {
    const r = await tx.finChangeOrder.updateMany({ where: { id: changeOrderId, status: co.status }, data: { status: decision, statusReason: reason?.trim() || null, decidedById: actor.userId!, decidedAt: new Date(), version: { increment: 1 } } });
    if (!r.count) throw conflict("The change order was changed meanwhile.");
    if (decision === "APPROVED") await onChangeOrderApproved(tx, { ...co, decidedAt: new Date() }, co.project, actor.correlationId);
    await recordAudit(tx, actor, { module: "finance", action: `change_order.${decision.toLowerCase()}`, entityType: "FinProject", entityId: co.projectId, before: { number: co.number, status: co.status }, after: { number: co.number, status: decision, amount: co.amount.toString(), currency: co.project.currency }, reason, result: "SUCCESS" });
  });
}
