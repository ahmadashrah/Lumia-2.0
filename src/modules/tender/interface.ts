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

// ── C → A: drawings & specifications for OPS Materials & Submittals (restricted, read-only) ─────────
/**
 * Only these folders are ever exposed. Estimates, takeoffs, submitted pricing, purchase orders, correspondence and
 * every price/labour/margin field stay inside System C.
 */
const SPEC_FOLDERS = ["DRAWINGS", "SPECIFICATIONS", "ADDENDUMS"] as const;
/** Safety Hub may also read the invitation folder (instructions and safety requirements). Never estimates, pricing, takeoffs, POs or correspondence. */
const SAFETY_FOLDERS = ["INVITATION", "DRAWINGS", "SPECIFICATIONS", "ADDENDUMS"] as const;
export type SpecPurpose = "materials" | "safety";
const PURPOSE: Record<SpecPurpose, { key: string; folders: readonly string[] }> = {
  materials: { key: "integration.c_a.materials_documents", folders: SPEC_FOLDERS },
  safety: { key: "integration.safety.tender_documents", folders: SAFETY_FOLDERS },
};

export interface SpecDocumentRef {
  documentId: string;
  folder: (typeof SAFETY_FOLDERS)[number];
  title: string;
  versions: { versionId: string; version: number; fileId: string; uploadedAt: Date; notes: string | null; isLatest: boolean }[];
}

/** Tenders linked to the company project through a CONFIRMED (not cancelled) award. */
async function tendersForCompanyProject(companyProjectId: string) {
  const awards = await db.tdrAward.findMany({ where: { companyProjectId, status: "CONFIRMED" }, select: { tenderId: true } });
  return [...new Set(awards.map((a) => a.tenderId))];
}

/** Drawing/specification/addendum documents of the tender awarded as this company project. No other fields leave C. */
export async function listSpecDocumentsForCompanyProject(companyProjectId: string, purpose: SpecPurpose = "materials"): Promise<SpecDocumentRef[]> {
  const p = PURPOSE[purpose];
  await assertIntegrationEnabled(p.key);
  if (!companyProjectId) return [];
  const tenderIds = await tendersForCompanyProject(companyProjectId);
  if (!tenderIds.length) return [];
  const docs = await db.tdrDocument.findMany({
    where: { tenderId: { in: tenderIds }, archived: false, folder: { in: [...p.folders] as (typeof SAFETY_FOLDERS)[number][] } },
    include: { versions: { orderBy: { version: "desc" } } },
    orderBy: [{ folder: "asc" }, { title: "asc" }],
  });
  return docs.map((d) => ({
    documentId: d.id,
    folder: d.folder as SpecDocumentRef["folder"],
    title: d.title,
    versions: d.versions.map((v, i) => ({ versionId: v.id, version: v.version, fileId: v.fileId, uploadedAt: v.uploadedAt, notes: v.notes, isLatest: i === 0 })),
  }));
}

/** One version, re-validated against the company project (the caller cannot reach a version of another project). */
export async function getSpecDocumentVersion(companyProjectId: string, versionId: string, purpose: SpecPurpose = "materials") {
  const docs = await listSpecDocumentsForCompanyProject(companyProjectId, purpose);
  for (const d of docs) {
    const v = d.versions.find((x) => x.versionId === versionId);
    if (v) return { documentId: d.documentId, folder: d.folder, title: d.title, ...v, latestVersion: d.versions[0].version };
  }
  return null;
}

/** Latest version number per tender document id (for outdated-source detection). Returns only spec folders. */
export async function latestSpecVersions(companyProjectId: string, documentIds: string[]) {
  const docs = await listSpecDocumentsForCompanyProject(companyProjectId);
  const out: Record<string, number> = {};
  for (const d of docs) if (documentIds.includes(d.documentId)) out[d.documentId] = d.versions[0]?.version ?? 0;
  return out;
}
