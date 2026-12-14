/**
 * Public interface of System C (Tender & Estimating). Other modules may import ONLY from this file.
 */
import { db } from "@/lib/db";
import type { Actor } from "@/modules/platform/context";
import { can, canAny } from "@/modules/platform/permissions/check";
import { assertIntegrationEnabled, isModuleEnabled } from "@/modules/platform/switches/service";

export type TenderRef = { id: string; code: string; projectName: string; status: string; closingAt: Date; submittedPrice: string | null; submittedCurrency: string | null; awardedValue: string | null; awardedCurrency: string | null };

/** C → B: authoritative tender / estimate / award records for CRM company pages (read-only). */
export async function listTendersForCompanies(companyIds: string[]): Promise<TenderRef[]> {
  await assertIntegrationEnabled("integration.b_c.award_info");
  if (!companyIds.length) return [];
  const rows = await db.tdrTender.findMany({ where: { clientCompanyId: { in: companyIds } }, include: { opportunity: { select: { projectName: true } } }, orderBy: { closingAt: "desc" }, take: 200 });
  return rows.map((t) => ({ id: t.id, code: t.code, projectName: t.opportunity.projectName, status: t.status, closingAt: t.closingAt, submittedPrice: t.submittedPrice?.toFixed(2) ?? null, submittedCurrency: t.submittedCurrency, awardedValue: t.awardedValue?.toFixed(2) ?? null, awardedCurrency: t.awardedCurrency }));
}

/** Global search (Tender part). */
export async function tenderSearch(actor: Actor, q: string) {
  const term = q.trim();
  if (term.length < 2 || !(await isModuleEnabled("tender")) || !can(actor, "tender.read")) return [];
  const rows = await db.tdrTender.findMany({
    where: { OR: [{ code: { contains: term, mode: "insensitive" } }, { opportunity: { projectName: { contains: term, mode: "insensitive" } } }, { opportunity: { addressLine1: { contains: term, mode: "insensitive" } } }] },
    include: { opportunity: { select: { projectName: true } } },
    orderBy: { closingAt: "desc" },
    take: 15,
  });
  return rows.map((t) => ({ id: t.id, code: t.code, projectName: t.opportunity.projectName, status: t.status }));
}

/** File download authorization for tender documents. */
export async function canAccessTenderFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const [v, est, award] = await Promise.all([db.tdrDocumentVersion.findFirst({ where: { fileId }, select: { id: true } }), db.tdrEstimateRevision.findFirst({ where: { documentId: fileId }, select: { id: true } }), db.tdrAwardDocument.findFirst({ where: { fileId }, select: { id: true } })]);
  if (!v && !est && !award) return null;
  return (await isModuleEnabled("tender")) && canAny(actor, ["tender.read"]);
}

/** Award handover: integration-layer and receiving-department entry points. */
export { recordHandoverOutcome, acknowledgeReceipt, handoverReceipts, handoverSummary, HANDOVER_META } from "./awards";
export { dispatchDueReminders, recordReminderDelivery } from "./reminders";

// ── Command Centre (read-only; caller authorizes the CEO / platform.dashboard.read) ─────────────────
import { tenderDashboardSummary } from "./dashboard";
import { isModuleEnabled as _dashModuleOn, isSwitchOn as _dashSwitchOn } from "@/modules/platform/switches/service";
export async function getDashboardSummary(now: Date) {
  if (!(await _dashModuleOn("tender"))) return { available: false as const, reason: "Module switched off by the CEO." };
  if (!(await _dashSwitchOn("integration.dashboard.summaries"))) return { available: false as const, reason: "Command Centre summaries are switched off." };
  return { available: true as const, data: await tenderDashboardSummary(now) };
}
