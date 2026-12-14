/**
 * Public interface of System D (Finance). Other modules may import ONLY from this file.
 */
import { db } from "@/lib/db";
import type { Actor } from "@/modules/platform/context";
import { can } from "@/modules/platform/permissions/check";
import { assertIntegrationEnabled, isModuleEnabled } from "@/modules/platform/switches/service";
import { invoiceBalance } from "./calculations";

export type InvoiceRef = { id: string; invoiceNumber: string; issueDate: Date; dueDate: Date | null; currency: string; total: string; balance: string; status: string; projectId: string; projectName: string; projectReference: string | null };

/** D → B: read-only invoice references for CRM company pages. */
export async function listInvoiceRefsForCompanies(companyIds: string[]): Promise<InvoiceRef[]> {
  await assertIntegrationEnabled("integration.d_b.financial_refs");
  if (!companyIds.length) return [];
  const rows = await db.finClientInvoice.findMany({ where: { project: { clientCompanyId: { in: companyIds } } }, include: { payments: true, credits: true, project: { select: { id: true, name: true, companyReference: true } } }, orderBy: { issueDate: "desc" }, take: 300 });
  return rows.map((v) => ({
    id: v.id, invoiceNumber: v.invoiceNumber, issueDate: v.issueDate, dueDate: v.dueDate, currency: v.currency, total: v.total.toFixed(2), status: v.status,
    balance: invoiceBalance({ total: v.total, payments: v.payments.filter((p) => !p.reversedAt).map((p) => p.amount), credits: v.credits.map((c) => c.amount) }).balance.toFixed(2),
    projectId: v.project.id, projectName: v.project.name, projectReference: v.project.companyReference,
  }));
}

export async function financeSearch(actor: Actor, q: string) {
  const term = q.trim();
  if (term.length < 2 || !(await isModuleEnabled("finance")) || !can(actor, "finance.read")) return [];
  return db.finProject.findMany({
    where: { OR: [{ name: { contains: term, mode: "insensitive" } }, { jobNumber: { contains: term, mode: "insensitive" } }, { companyReference: { contains: term, mode: "insensitive" } }, { clientName: { contains: term, mode: "insensitive" } }] },
    select: { id: true, name: true, jobNumber: true, companyReference: true, status: true },
    take: 15,
  });
}

/** File download authorization for finance documents (finance.read only). */
export async function canAccessFinanceFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const hits = await Promise.all([
    db.finDocument.count({ where: { fileId } }), db.finClientPo.count({ where: { fileId } }), db.finChangeOrder.count({ where: { fileId } }), db.finInternalPo.count({ where: { fileId } }),
    db.finExpenseDoc.count({ where: { fileId } }), db.finClientInvoice.count({ where: { fileId } }), db.finCreditNote.count({ where: { fileId } }),
  ]);
  if (!hits.some((n) => n > 0)) return null;
  return (await isModuleEnabled("finance")) && can(actor, "finance.read");
}

/** C → D / D → A (integration layer only). */
export { receiveAward, recordChangeOrderTransfer, CO_TRANSFER_KIND } from "./handover";

// ── Command Centre (read-only; caller authorizes the CEO / platform.dashboard.read) ─────────────────
import { financeDashboardSummary } from "./dashboard";
import { isModuleEnabled as _dashModuleOn, isSwitchOn as _dashSwitchOn } from "@/modules/platform/switches/service";
export async function getDashboardSummary() {
  if (!(await _dashModuleOn("finance"))) return { available: false as const, reason: "Module switched off by the CEO." };
  if (!(await _dashSwitchOn("integration.dashboard.summaries"))) return { available: false as const, reason: "Command Centre summaries are switched off." };
  return { available: true as const, data: await financeDashboardSummary() };
}
