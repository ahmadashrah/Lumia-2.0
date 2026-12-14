import { z } from "zod";
import { db, type Tx } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import { add, dec, toDbAmount } from "@/lib/money";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { storeFile } from "@/modules/platform/files/service";
import { financeGuard } from "./access";
import { dateOnly, money, optDateOnly, optText, reqText, requireReason } from "./common";
import { invoiceBalance } from "./calculations";
import { ADJUSTMENT_NOTE, assertPeriodOpen, periodKeyOf } from "./periods";

/**
 * Client invoices are RECORDED here after being issued in the company's accounting system.
 * LUMIA never issues invoices, sends them, or processes payments.
 */
export const clientInvoiceInput = z.object({
  invoiceNumber: reqText(1, 60, "Invoice number is required"),
  issueDate: dateOnly("Issue date"),
  dueDate: optDateOnly,
  subtotal: money("Subtotal", { allowZero: false }),
  tax: money("Tax"),
  holdbackAmount: money("Holdback"),
  description: optText(2000),
});

async function balanceOf(invoiceId: string, client: Tx | typeof db = db) {
  const inv = await client.finClientInvoice.findUnique({ where: { id: invoiceId }, include: { payments: true, credits: true, project: true } });
  if (!inv) throw notFound("Invoice");
  return { inv, ...invoiceBalance({ total: inv.total, payments: inv.payments.filter((p) => !p.reversedAt).map((p) => p.amount), credits: inv.credits.map((c) => c.amount) }) };
}

export async function recordClientInvoice(actor: Actor, projectId: string, input: z.input<typeof clientInvoiceInput>, file?: { bytes: Buffer; filename: string } | null) {
  await financeGuard(actor, "finance.edit", "invoice.record", { type: "FinProject", id: projectId });
  const p = await db.finProject.findUnique({ where: { id: projectId } });
  if (!p) throw notFound("Financial project");
  if (p.status === "CLOSED_OUT") throw rule("This project has been financially closed out.");
  const d = clientInvoiceInput.parse(input);
  const total = add(d.subtotal, d.tax);
  if (d.holdbackAmount.greaterThan(total)) throw validation("Holdback cannot exceed the invoice total.", { holdbackAmount: "Too large" });
  if (d.dueDate && d.dueDate < d.issueDate) throw validation("Due date is before the issue date.", { dueDate: "Check the date" });
  if (await db.finClientInvoice.findUnique({ where: { invoiceNumber: d.invoiceNumber } })) throw conflict(`Invoice ${d.invoiceNumber} is already recorded.`);
  const stored = file ? await storeFile(actor, { bytes: file.bytes, filename: file.filename, ownerModule: "finance" }) : null;
  const periodKey = periodKeyOf(d.issueDate);
  return db.$transaction(async (tx) => {
    const { reopened } = await assertPeriodOpen(tx, periodKey, "This invoice");
    const inv = await tx.finClientInvoice.create({
      data: { projectId, invoiceNumber: d.invoiceNumber, issueDate: d.issueDate, dueDate: d.dueDate, periodKey, currency: p.currency, subtotal: toDbAmount(d.subtotal), tax: toDbAmount(d.tax), total: toDbAmount(total), holdbackAmount: toDbAmount(d.holdbackAmount), description: d.description, fileId: stored?.id ?? null, createdById: actor.userId! },
    });
    await recordAudit(tx, actor, { module: "finance", action: "invoice.record", entityType: "FinClientInvoice", entityId: inv.id, after: inv, reason: reopened ? ADJUSTMENT_NOTE : undefined, result: "SUCCESS" });
    return inv;
  });
}

export const paymentInput = z.object({ receivedDate: dateOnly("Received date"), amount: money("Amount", { allowZero: false }), method: optText(60), reference: optText(120) });

/** Partial payments allowed; applying more than the open balance is rejected. */
export async function recordPayment(actor: Actor, invoiceId: string, input: z.input<typeof paymentInput>) {
  await financeGuard(actor, "finance.edit", "payment.record", { type: "FinClientInvoice", id: invoiceId });
  const d = paymentInput.parse(input);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fin-inv:${invoiceId}`}))`;
    const { inv, balance } = await balanceOf(invoiceId, tx);
    if (inv.status !== "ISSUED") throw rule("Payments cannot be applied to a void invoice.");
    if (d.amount.greaterThan(balance)) throw validation(`Payment exceeds the open balance (${balance.toFixed(2)} ${inv.currency}).`, { amount: "Over-application is not allowed." });
    const periodKey = periodKeyOf(d.receivedDate);
    const { reopened } = await assertPeriodOpen(tx, periodKey, "This payment");
    const pay = await tx.finPayment.create({ data: { invoiceId, receivedDate: d.receivedDate, periodKey, amount: toDbAmount(d.amount), method: d.method, reference: d.reference, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "finance", action: "payment.record", entityType: "FinClientInvoice", entityId: invoiceId, after: { ...pay, currency: inv.currency, balanceAfter: balance.minus(d.amount).toFixed(2) }, reason: reopened ? ADJUSTMENT_NOTE : undefined, result: "SUCCESS" });
    return pay;
  });
}

export async function reversePayment(actor: Actor, paymentId: string, reason: string) {
  const pay = await db.finPayment.findUnique({ where: { id: paymentId } });
  if (!pay) throw notFound("Payment");
  await financeGuard(actor, "finance.edit", "payment.reverse", { type: "FinClientInvoice", id: pay.invoiceId });
  requireReason(reason, 5, "Explain the reversal.");
  if (pay.reversedAt) throw rule("This payment is already reversed.");
  return db.$transaction(async (tx) => {
    await assertPeriodOpen(tx, pay.periodKey, "This payment");
    const r = await tx.finPayment.updateMany({ where: { id: paymentId, reversedAt: null }, data: { reversedAt: new Date(), reversedById: actor.userId!, reversalReason: reason.trim() } });
    if (!r.count) throw conflict("The payment changed meanwhile.");
    await recordAudit(tx, actor, { module: "finance", action: "payment.reverse", entityType: "FinClientInvoice", entityId: pay.invoiceId, before: { paymentId, amount: pay.amount.toString() }, reason, result: "SUCCESS" });
  });
}

export const creditInput = z.object({ number: reqText(1, 60, "Credit note number is required"), issueDate: dateOnly("Issue date"), amount: money("Amount", { allowZero: false }), reason: reqText(3, 1000, "A reason is required") });

/** Credit notes reduce the balance; the invoice itself is never changed or deleted. */
export async function recordCredit(actor: Actor, invoiceId: string, input: z.input<typeof creditInput>) {
  await financeGuard(actor, "finance.edit", "credit.record", { type: "FinClientInvoice", id: invoiceId });
  const d = creditInput.parse(input);
  if (await db.finCreditNote.findUnique({ where: { number: d.number } })) throw conflict(`Credit note ${d.number} is already recorded.`);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fin-inv:${invoiceId}`}))`;
    const { inv, balance } = await balanceOf(invoiceId, tx);
    if (inv.status !== "ISSUED") throw rule("Credits cannot be applied to a void invoice.");
    if (d.amount.greaterThan(balance)) throw validation(`Credit exceeds the open balance (${balance.toFixed(2)} ${inv.currency}).`, { amount: "Over-application is not allowed." });
    const periodKey = periodKeyOf(d.issueDate);
    const { reopened } = await assertPeriodOpen(tx, periodKey, "This credit note");
    const c = await tx.finCreditNote.create({ data: { invoiceId, number: d.number, issueDate: d.issueDate, periodKey, amount: toDbAmount(d.amount), reason: d.reason, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "finance", action: "credit.record", entityType: "FinClientInvoice", entityId: invoiceId, after: { ...c, currency: inv.currency }, reason: reopened ? `${d.reason} · ${ADJUSTMENT_NOTE}` : d.reason, result: "SUCCESS" });
    return c;
  });
}

export async function releaseHoldback(actor: Actor, invoiceId: string, note: string) {
  await financeGuard(actor, "finance.edit", "holdback.release", { type: "FinClientInvoice", id: invoiceId });
  requireReason(note, 3, "Record what authorizes the release.", "note");
  const inv = await db.finClientInvoice.findUnique({ where: { id: invoiceId } });
  if (!inv) throw notFound("Invoice");
  if (dec(inv.holdbackAmount).isZero()) throw rule("This invoice has no holdback.");
  if (inv.holdbackReleasedAt) throw rule("Holdback already released.");
  return db.$transaction(async (tx) => {
    await tx.finClientInvoice.update({ where: { id: invoiceId }, data: { holdbackReleasedAt: new Date() } });
    await recordAudit(tx, actor, { module: "finance", action: "holdback.release", entityType: "FinClientInvoice", entityId: invoiceId, after: { holdbackAmount: inv.holdbackAmount.toString(), currency: inv.currency }, reason: note, result: "SUCCESS" });
  });
}

export async function voidClientInvoice(actor: Actor, invoiceId: string, reason: string) {
  await financeGuard(actor, "finance.edit", "invoice.void", { type: "FinClientInvoice", id: invoiceId });
  requireReason(reason, 5, "Explain why the invoice is void.");
  const { inv, paid, credited } = await balanceOf(invoiceId);
  if (inv.status === "VOID") throw rule("Already void.");
  if (!paid.isZero() || !credited.isZero()) throw rule("Payments or credits are applied to this invoice. Reverse the payments (or record a credit note) instead of voiding.");
  return db.$transaction(async (tx) => {
    await assertPeriodOpen(tx, inv.periodKey, "This invoice");
    await tx.finClientInvoice.update({ where: { id: invoiceId }, data: { status: "VOID", voidReason: reason.trim() } });
    await recordAudit(tx, actor, { module: "finance", action: "invoice.void", entityType: "FinClientInvoice", entityId: invoiceId, before: { status: "ISSUED" }, after: { status: "VOID" }, reason, result: "SUCCESS" });
  });
}

export async function listClientInvoices(actor: Actor, filter: { q?: string; open?: boolean } = {}) {
  await financeGuard(actor, "finance.read", "invoice.list");
  const q = filter.q?.trim();
  const rows = await db.finClientInvoice.findMany({
    where: q ? { OR: [{ invoiceNumber: { contains: q, mode: "insensitive" } }, { project: { name: { contains: q, mode: "insensitive" } } }, { project: { jobNumber: { contains: q, mode: "insensitive" } } }] } : {},
    include: { payments: true, credits: true, project: { select: { id: true, name: true, jobNumber: true, clientName: true } } },
    orderBy: { issueDate: "desc" },
    take: 500,
  });
  const out = rows.map((v) => {
    const b = invoiceBalance({ total: v.total, payments: v.payments.filter((p) => !p.reversedAt).map((p) => p.amount), credits: v.credits.map((c) => c.amount) });
    const held = v.holdbackReleasedAt || v.status !== "ISSUED" ? dec(0) : dec(v.holdbackAmount).greaterThan(b.balance) ? b.balance : dec(v.holdbackAmount);
    return { ...v, ...b, holdbackHeld: held, dueNow: v.status === "ISSUED" ? b.balance.minus(held) : dec(0) };
  });
  return filter.open ? out.filter((v) => v.status === "ISSUED" && !v.balance.isZero()) : out;
}
