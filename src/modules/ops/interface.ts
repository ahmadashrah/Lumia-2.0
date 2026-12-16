/**
 * System A — Operations: authorized integration surface.
 * Other modules may import ONLY this file. Every function validates permitted fields and its switch.
 */
import { db } from "@/lib/db";
import type { Actor } from "@/modules/platform/context";
import { can } from "@/modules/platform/permissions/check";
import { hasProjectAccess, visibleProjectIds } from "./access";
import { assertIntegrationEnabled, isModuleEnabled, isSwitchOn } from "@/modules/platform/switches/service";
import { canAccessMaterialFile } from "./materials";
import { canAccessDrawdownFile } from "./drawdowns";

/** File download authorization for files owned by OPS records. */
export async function canAccessOpsFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const [rev, photo, score] = await Promise.all([
    db.opsDocumentRevision.findFirst({ where: { fileId }, include: { document: { select: { projectId: true } } } }),
    db.opsPhoto.findFirst({ where: { fileId } }),
    db.opsScoreEntry.findFirst({ where: { evidenceFileId: fileId } }),
  ]);
  if (!rev && !photo && !score) return canAccessMaterialsFile(actor, fileId); // Materials & Submittals, or not an OPS file
  const anyOps = can(actor, "ops.field.use") || can(actor, "ops.projects.manage") || can(actor, "ops.projects.read_all") || can(actor, "ops.reports.read");
  if (!anyOps) return false;
  if (rev) return hasProjectAccess(actor, rev.document.projectId);
  if (photo) return hasProjectAccess(actor, photo.projectId);
  if (score) return score.userId === actor.userId || can(actor, "ops.scores.manage");
  return false;
}

export interface OpsProjectRef {
  id: string;
  code: string;
  reference: string | null;
  name: string;
  status: string;
  role?: string;
  linkedFrom?: string;
  removed?: boolean;
}

/** A ↔ B: OPS projects where the given CRM contact ids are linked as PM/superintendent (read-only basics). */
export async function listProjectsForContacts(contactIds: string[]): Promise<OpsProjectRef[]> {
  await assertIntegrationEnabled("integration.a_b.project_contacts");
  if (!contactIds.length) return [];
  const links = await db.opsProjectContact.findMany({ where: { crmContactId: { in: contactIds } }, include: { project: true }, orderBy: { addedAt: "desc" } });
  return links.map((l) => ({ id: l.project.id, code: l.project.code, reference: l.project.companyReference, name: l.project.name, status: l.project.status, role: l.role, removed: !!l.removedAt }));
}

/** A ↔ B: OPS projects whose client is one of the given CRM company ids. */
export async function listProjectsForCompanies(companyIds: string[]): Promise<OpsProjectRef[]> {
  await assertIntegrationEnabled("integration.a_b.project_contacts");
  if (!companyIds.length) return [];
  const rows = await db.opsProject.findMany({ where: { clientCompanyId: { in: companyIds } }, orderBy: { createdAt: "desc" } });
  return rows.map((p) => ({ id: p.id, code: p.code, reference: p.companyReference, name: p.name, status: p.status }));
}

/** Global search (OPS part): only projects the actor can see. */
export async function opsSearch(actor: Actor, q: string) {
  const term = q.trim();
  if (term.length < 2 || !(await isModuleEnabled("ops"))) return [];
  if (!["ops.field.use", "ops.projects.manage", "ops.projects.read_all", "ops.plans.manage", "ops.reports.read"].some((p) => can(actor, p))) return [];
  const ids = await visibleProjectIds(actor);
  return db.opsProject.findMany({
    where: { ...(ids === "all" ? {} : { id: { in: ids } }), OR: [{ name: { contains: term, mode: "insensitive" } }, { code: { contains: term, mode: "insensitive" } }, { companyReference: { contains: term, mode: "insensitive" } }] },
    select: { id: true, code: true, name: true, status: true, companyReference: true },
    take: 15,
  });
}

/** C → A / D → A receivers (integration layer only). */
export { receiveAwardProject, receiveHandoverDocuments, receiveScopeChange, opsProjectForCompanyProject, findSimilarOpsProjects } from "./handover";

/** C → A: OPS project lookup for associating an award with an existing project (basic fields only). */
export async function opsSearchBasic(q: string) {
  await assertIntegrationEnabled("integration.c_a.handover");
  const term = q.trim();
  if (term.length < 2) return [];
  const rows = await db.opsProject.findMany({ where: { OR: [{ name: { contains: term, mode: "insensitive" } }, { code: { contains: term, mode: "insensitive" } }] }, select: { id: true, code: true, name: true, status: true, companyReference: true }, take: 15, orderBy: { createdAt: "desc" } });
  return rows.map((r) => ({ id: r.id, label: `${r.code} — ${r.name}${r.companyReference ? ` (${r.companyReference})` : ""}`, status: r.status, hasReference: !!r.companyReference }));
}
export { recordClientReportDelivery, clientReportCounts } from "./client-reports";
export { recordDrawdownDelivery } from "./drawdowns";

/** Materials & Submittals files: library data sheets, selected source documents, templates, drawdown PDFs and uploads. */
async function canAccessMaterialsFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const material = await canAccessMaterialFile(actor, fileId);
  if (material !== null) return material;
  const [source, template] = await Promise.all([db.opsSourceDocument.findFirst({ where: { fileId }, select: { projectId: true } }), db.opsPdfTemplateVersion.findFirst({ where: { fileId }, select: { id: true } })]);
  if (source) {
    if (!(await isSwitchOn("module.ops.materials"))) return false;
    if (!can(actor, "ops.paint_schedules.manage") && !can(actor, "ops.drawdowns.manage") && !can(actor, "ops.ai.paint_extraction")) return false;
    return hasProjectAccess(actor, source.projectId);
  }
  if (template) return (await isSwitchOn("module.ops.materials")) && (can(actor, "ops.pdf_templates.manage") || can(actor, "ops.drawdowns.manage"));
  const dd = await canAccessDrawdownFile(actor, fileId, (p) => can(actor, p), (p) => hasProjectAccess(actor, p));
  if (dd !== null) return dd && (await isSwitchOn("module.ops.materials"));
  return null;
}

// ── Command Centre (read-only; caller authorizes the CEO / platform.dashboard.read) ─────────────────
import { opsDashboardSummary } from "./dashboard";
import { isModuleEnabled as _dashModuleOn, isSwitchOn as _dashSwitchOn } from "@/modules/platform/switches/service";
export async function getDashboardSummary(today: Date) {
  if (!(await _dashModuleOn("ops"))) return { available: false as const, reason: "Module switched off by the CEO." };
  if (!(await _dashSwitchOn("integration.dashboard.summaries"))) return { available: false as const, reason: "Command Centre summaries are switched off." };
  return { available: true as const, data: await opsDashboardSummary(today) };
}
