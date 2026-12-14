import { z } from "zod";
import { db } from "@/lib/db";
import { conflict, notFound, rule } from "@/lib/errors";
import { normalizeText } from "@/lib/text";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { mapModuleRecord } from "@/modules/platform/registry/service";
import { assertIntegrationEnabled } from "@/modules/platform/switches/service";
import { requirePermission } from "@/modules/platform/permissions/check";
import { hasProjectAccess } from "./access";
import { nextProjectCode } from "./projects";

/**
 * C → A and D → A receivers. Called only by the integration layer through ops/interface.ts.
 * Permitted fields are validated here; every receiver is idempotent (unique source keys), so a replayed or duplicate
 * event never creates a second record. Projects start in Pending Setup — no employees, budgets or schedules are created.
 */

const awardProjectInput = z.object({
  sourceTenderId: z.string().min(1),
  companyProjectId: z.string().min(1),
  companyReference: z.string().min(1),
  name: z.string().trim().min(1).max(200),
  clientCompanyId: z.string().nullable(),
  scope: z.string().max(5000).nullable(),
  site: z.object({ name: z.string().max(200), addressLine1: z.string().min(1).max(200), addressLine2: z.string().max(200).nullable(), city: z.string().min(1).max(100), region: z.string().max(100).nullable(), postalCode: z.string().max(20).nullable() }),
  associateProjectId: z.string().nullable(),
});

export async function receiveAwardProject(actor: Actor, input: z.input<typeof awardProjectInput>) {
  await assertIntegrationEnabled("integration.c_a.handover");
  const d = awardProjectInput.parse(input);
  return db.$transaction(async (tx) => {
    const already = await tx.opsProject.findFirst({ where: { OR: [{ sourceTenderId: d.sourceTenderId }, { companyProjectId: d.companyProjectId }] } });
    if (already) {
      await mapModuleRecord(tx, actor, d.companyProjectId, "ops", "OpsProject", already.id);
      return { id: already.id, code: already.code, created: false };
    }
    if (d.associateProjectId) {
      const p = await tx.opsProject.findUnique({ where: { id: d.associateProjectId } });
      if (!p) throw notFound("Operations project to associate");
      if (p.companyProjectId && p.companyProjectId !== d.companyProjectId) throw conflict(`${p.code} already carries reference ${p.companyReference}.`);
      const u = await tx.opsProject.update({ where: { id: p.id }, data: { companyProjectId: d.companyProjectId, companyReference: d.companyReference, sourceTenderId: d.sourceTenderId, clientCompanyId: p.clientCompanyId ?? d.clientCompanyId, version: { increment: 1 } } });
      await mapModuleRecord(tx, actor, d.companyProjectId, "ops", "OpsProject", u.id);
      await recordAudit(tx, actor, { module: "ops", action: "handover.associate", entityType: "OpsProject", entityId: u.id, before: { companyReference: p.companyReference }, after: { companyReference: d.companyReference, sourceTenderId: d.sourceTenderId }, result: "SUCCESS" });
      return { id: u.id, code: u.code, created: false };
    }
    const code = await nextProjectCode(tx);
    const p = await tx.opsProject.create({
      data: {
        code, name: d.name, status: "PENDING_SETUP", description: d.scope, clientCompanyId: d.clientCompanyId, companyProjectId: d.companyProjectId, companyReference: d.companyReference,
        sourceTenderId: d.sourceTenderId, createdById: actor.userId ?? actor.name,
        sites: { create: { name: d.site.name || d.name, addressLine1: d.site.addressLine1, addressLine2: d.site.addressLine2, city: d.site.city, region: d.site.region, postalCode: d.site.postalCode, isPrimary: true } },
      },
    });
    await mapModuleRecord(tx, actor, d.companyProjectId, "ops", "OpsProject", p.id);
    await recordAudit(tx, actor, { module: "ops", action: "handover.project.create", entityType: "OpsProject", entityId: p.id, after: { code, name: d.name, status: "PENDING_SETUP", companyReference: d.companyReference }, result: "SUCCESS" });
    return { id: p.id, code, created: true };
  });
}

export async function opsProjectForCompanyProject(companyProjectId: string) {
  return db.opsProject.findUnique({ where: { companyProjectId }, select: { id: true, code: true, name: true, status: true } });
}

const CATEGORY: Record<string, "DRAWING" | "SPECIFICATION" | "ADDENDUM" | "OTHER"> = { DRAWINGS: "DRAWING", SPECIFICATIONS: "SPECIFICATION", ADDENDUMS: "ADDENDUM" };
const docsInput = z.object({
  projectId: z.string().min(1),
  docs: z.array(z.object({ sourceRef: z.string().min(1), title: z.string().min(1).max(300), folder: z.string(), fileId: z.string().min(1), label: z.string().max(60).nullable() })).max(500),
});

/** Approved operational document transfer. Each tender document version is transferred once (unique source reference). */
export async function receiveHandoverDocuments(actor: Actor, input: z.input<typeof docsInput>) {
  await assertIntegrationEnabled("integration.c_a.handover");
  const d = docsInput.parse(input);
  return db.$transaction(async (tx) => {
    const p = await tx.opsProject.findUnique({ where: { id: d.projectId } });
    if (!p) throw notFound("Operations project");
    let created = 0;
    for (const doc of d.docs) {
      const exists = await tx.opsDocument.findUnique({ where: { sourceRef: doc.sourceRef } });
      if (exists) continue;
      const row = await tx.opsDocument.create({
        data: { projectId: p.id, category: CATEGORY[doc.folder] ?? "OTHER", title: doc.title, source: "tender-handover", sourceRef: doc.sourceRef, createdById: actor.userId ?? actor.name, revisions: { create: { revision: 1, label: doc.label, fileId: doc.fileId, notes: "Transferred from the tender at award handover", uploadedById: actor.userId ?? actor.name } } },
      });
      created++;
      await recordAudit(tx, actor, { module: "ops", action: "handover.document.receive", entityType: "OpsDocument", entityId: row.id, after: { title: doc.title, sourceRef: doc.sourceRef, fileId: doc.fileId }, result: "SUCCESS" });
    }
    return { created, total: d.docs.length };
  });
}

const scopeInput = z.object({ sourceKey: z.string().min(1), projectId: z.string().min(1), reference: z.string().max(40).nullable(), title: z.string().min(1).max(300), description: z.string().min(1).max(5000), approvedAt: z.coerce.date() });

/** D → A: approved operational scope change. Only the scope text travels — never amounts. */
export async function receiveScopeChange(actor: Actor, input: z.input<typeof scopeInput>) {
  await assertIntegrationEnabled("integration.d_a.change_orders");
  const d = scopeInput.parse(input);
  return db.$transaction(async (tx) => {
    const existing = await tx.opsScopeChange.findUnique({ where: { sourceKey: d.sourceKey } });
    if (existing) return { id: existing.id, created: false };
    const p = await tx.opsProject.findUnique({ where: { id: d.projectId } });
    if (!p) throw notFound("Operations project");
    const row = await tx.opsScopeChange.create({ data: { projectId: p.id, sourceKey: d.sourceKey, reference: d.reference, title: d.title, description: d.description, approvedAt: d.approvedAt } });
    await recordAudit(tx, actor, { module: "ops", action: "scope_change.receive", entityType: "OpsScopeChange", entityId: row.id, after: { projectId: p.id, reference: d.reference, title: d.title }, result: "SUCCESS" });
    return { id: row.id, created: true };
  });
}

/** OPS managers acknowledge receipt of a scope change. */
export async function acknowledgeScopeChange(actor: Actor, id: string) {
  const sc = await db.opsScopeChange.findUnique({ where: { id } });
  if (!sc) throw notFound("Scope change");
  await requirePermission(actor, "ops.projects.manage", { module: "ops", action: "scope_change.acknowledge", entityType: "OpsScopeChange", entityId: id });
  if (!(await hasProjectAccess(actor, sc.projectId))) throw notFound("Scope change");
  if (sc.acknowledgedAt) throw rule("Already acknowledged.");
  return db.$transaction(async (tx) => {
    const u = await tx.opsScopeChange.update({ where: { id }, data: { acknowledgedAt: new Date(), acknowledgedById: actor.userId } });
    await recordAudit(tx, actor, { module: "ops", action: "scope_change.acknowledge", entityType: "OpsScopeChange", entityId: id, result: "SUCCESS" });
    return u;
  });
}

/** Duplicate check support for the award workflow: OPS projects with the same normalized name or site address. */
export async function findSimilarOpsProjects(name: string, addressLine1: string | null, city: string | null) {
  await assertIntegrationEnabled("integration.c_a.handover");
  const n = normalizeText(name);
  const addr = addressLine1 ? normalizeText(`${addressLine1} ${city ?? ""}`) : null;
  const projects = await db.opsProject.findMany({ select: { id: true, code: true, name: true, status: true, companyReference: true, sites: { select: { addressLine1: true, city: true } } } });
  return projects
    .filter((p) => normalizeText(p.name) === n || (addr && p.sites.some((s) => normalizeText(`${s.addressLine1} ${s.city}`) === addr)))
    .map((p) => ({ id: p.id, code: p.code, name: p.name, status: p.status, reference: p.companyReference }));
}
