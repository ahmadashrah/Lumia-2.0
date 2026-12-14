import { z } from "zod";
import type { Prisma, TdrAward, TdrHandoverKind, TdrHandoverOperation, TdrHandoverStatus } from "@prisma/client";
import { db, type Tx } from "@/lib/db";
import { AppError, conflict, notFound, rule, validation } from "@/lib/errors";
import { CURRENCIES, parseAmount, toDbAmount } from "@/lib/money";
import { parseDateOnly } from "@/lib/dates";
import { normalizeText } from "@/lib/text";
import { newCorrelationId, type Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { can, canAny, recordDenied } from "@/modules/platform/permissions/check";
import { allocateCompanyReference, mapModuleRecord } from "@/modules/platform/registry/service";
import { assertModuleEnabled, checkAutomationGate, isSwitchOn } from "@/modules/platform/switches/service";
import { storeFile, getFileMeta } from "@/modules/platform/files/service";
import { cancelJobsForSource, enqueueJob, runJob, type JobOutcome } from "@/modules/platform/jobs/service";
import { getSetting } from "@/modules/platform/automations/settings";
import { getUsersBasic } from "@/modules/platform/users/service";
import { findSimilarOpsProjects, opsSearchBasic } from "@/modules/ops/interface";
import { getCompaniesBasic } from "@/modules/crm/interface";
import { tenderGuard } from "./access";
import { recalculateReminders } from "./reminders";

/**
 * Award workflow (spec §6): 1 award documents → 2 confirm pricing/scope/client/address → 3 select approved documents →
 * 4 duplicate & overlap check → 5 confirm handover → 6 permanent company reference → 7 enabled handover automations.
 * Each handover operation is tracked independently, executed through persistent integration jobs (automation ON) or
 * manually by an authorized user (automation OFF, D-10), and acknowledged by the receiving department.
 */

export const HANDOVER_KINDS: TdrHandoverKind[] = ["OPS_PROJECT", "DOCUMENT_TRANSFER", "CRM_REGISTRATION", "FINANCE_DELIVERY", "NOTIFICATIONS"];
export const HANDOVER_META: Record<TdrHandoverKind, { label: string; department: "OPS" | "CRM" | "FINANCE" | "ALL"; automation: string; integration: string | null; jobKind: string; receiptPermission: string | null }> = {
  OPS_PROJECT: { label: "Operations project & site", department: "OPS", automation: "automation.handover.ops_project", integration: "integration.c_a.handover", jobKind: "handover.ops_project", receiptPermission: "ops.projects.manage" },
  DOCUMENT_TRANSFER: { label: "Approved documents to Operations", department: "OPS", automation: "automation.handover.document_transfer", integration: "integration.c_a.handover", jobKind: "handover.document_transfer", receiptPermission: "ops.projects.manage" },
  CRM_REGISTRATION: { label: "CRM award registration", department: "CRM", automation: "automation.handover.crm_registration", integration: "integration.c_b.award_registration", jobKind: "handover.crm_registration", receiptPermission: "crm.edit" },
  FINANCE_DELIVERY: { label: "Financial project & client PO", department: "FINANCE", automation: "automation.handover.finance_delivery", integration: "integration.c_d.award", jobKind: "handover.finance_delivery", receiptPermission: "finance.edit" },
  NOTIFICATIONS: { label: "Notify operations & finance personnel", department: "ALL", automation: "automation.handover.notifications", integration: null, jobKind: "handover.notifications", receiptPermission: null },
};
export const AWARD_DOC_KINDS = { CLIENT_PO: "Client purchase order", AWARD_LETTER: "Award / acceptance letter", CONTRACT: "Contract", OTHER: "Other award document" } as const;
const TRANSFER_FOLDERS = ["DRAWINGS", "SPECIFICATIONS", "ADDENDUMS"] as const;

async function loadAward(awardId: string) {
  const a = await db.tdrAward.findUnique({ where: { id: awardId }, include: { tender: { include: { opportunity: true } } } });
  if (!a) throw notFound("Award");
  return a;
}
function assertDraft(a: TdrAward) {
  if (a.status !== "DRAFT") throw rule(a.status === "CONFIRMED" ? "This award has been confirmed; its handover details are locked." : "This award was cancelled.");
}

// ─────────────── Step 0: start ───────────────

export async function startAward(actor: Actor, tenderId: string) {
  await tenderGuard(actor, "tender.award", "award.start", { type: "TdrTender", id: tenderId });
  const t = await db.tdrTender.findUnique({ where: { id: tenderId }, include: { opportunity: true } });
  if (!t) throw notFound("Tender");
  const active = await db.tdrAward.findFirst({ where: { tenderId, status: { not: "CANCELLED" } } });
  if (active) return active;
  if (t.status !== "SUBMITTED") throw rule("Only a submitted tender can be awarded. Record the submission first.");
  let clientName: string | null = null;
  if (t.clientCompanyId) {
    try {
      clientName = (await getCompaniesBasic([t.clientCompanyId], "integration.b_c.client_lookup")).get(t.clientCompanyId)?.name ?? null;
    } catch {
      clientName = null; // CRM lookup unavailable — the user enters the client name in step 2
    }
  }
  const o = t.opportunity;
  try {
    return await db.$transaction(async (tx) => {
      const a = await tx.tdrAward.create({
        data: {
          tenderId, awardedValue: t.submittedPrice, currency: t.submittedCurrency, scope: t.scope, clientCompanyId: t.clientCompanyId, clientName, siteName: o.projectName,
          addressLine1: o.addressLine1, addressLine2: o.addressLine2, city: o.city, region: o.region, postalCode: o.postalCode, correlationId: newCorrelationId(), createdById: actor.userId!,
        },
      });
      await recordAudit(tx, actor, { module: "tender", action: "award.start", entityType: "TdrTender", entityId: tenderId, after: { awardId: a.id }, result: "SUCCESS" });
      return a;
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw conflict("An award for this tender was started meanwhile. Reload the page.");
    throw e;
  }
}

// ─────────────── Step 1: award documents ───────────────

export async function uploadAwardDocuments(actor: Actor, awardId: string, kind: keyof typeof AWARD_DOC_KINDS, files: Array<{ bytes: Buffer; filename: string }>) {
  await tenderGuard(actor, "tender.award", "award.documents", { type: "TdrAward", id: awardId });
  const a = await loadAward(awardId);
  assertDraft(a);
  if (!(kind in AWARD_DOC_KINDS)) throw validation("Choose the document type.", { kind: "Required" });
  if (!files.length) throw validation("Choose at least one file.", { files: "Required" });
  const stored: Array<{ file: Awaited<ReturnType<typeof storeFile>>; filename: string }> = [];
  for (const f of files.slice(0, 20)) stored.push({ file: await storeFile(actor, { bytes: f.bytes, filename: f.filename, ownerModule: "tender" }), filename: f.filename });
  return db.$transaction(async (tx) => {
    for (const s of stored) await tx.tdrAwardDocument.create({ data: { awardId, kind, title: s.filename.replace(/\.[a-z0-9]+$/i, "").slice(0, 200), fileId: s.file.id, uploadedById: actor.userId! } });
    await tx.tdrAward.update({ where: { id: awardId }, data: { version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "tender", action: "award.documents.upload", entityType: "TdrAward", entityId: awardId, after: { kind, files: stored.map((s) => ({ fileId: s.file.id, name: s.filename })) }, result: "SUCCESS" });
    return stored.length;
  });
}

export async function removeAwardDocument(actor: Actor, documentId: string) {
  const d = await db.tdrAwardDocument.findUnique({ where: { id: documentId } });
  if (!d) throw notFound("Award document");
  await tenderGuard(actor, "tender.award", "award.documents.remove", { type: "TdrAward", id: d.awardId });
  assertDraft(await loadAward(d.awardId));
  return db.$transaction(async (tx) => {
    await tx.tdrAwardDocument.delete({ where: { id: documentId } });
    await recordAudit(tx, actor, { module: "tender", action: "award.documents.remove", entityType: "TdrAward", entityId: d.awardId, before: { title: d.title, fileId: d.fileId }, result: "SUCCESS" });
  });
}

// ─────────────── Step 2: pricing, scope, client, address ───────────────

const text = (max: number) => z.string().trim().max(max).optional().nullable().transform((s) => s || null);
export const awardDetailsInput = z.object({
  awardedValue: z.string(),
  currency: z.string(),
  scope: text(5000),
  clientName: text(200),
  siteName: text(200),
  addressLine1: text(200),
  addressLine2: text(200),
  city: text(100),
  region: text(100),
  postalCode: text(20),
  clientPoNumber: text(80),
  clientPoDate: text(10),
});

export async function saveAwardDetails(actor: Actor, awardId: string, expectedVersion: number, input: z.input<typeof awardDetailsInput>) {
  await tenderGuard(actor, "tender.award", "award.details", { type: "TdrAward", id: awardId });
  const d = awardDetailsInput.parse(input);
  const errs: Record<string, string> = {};
  const value = parseAmount(d.awardedValue);
  if (!value || !value.greaterThan(0)) errs.awardedValue = "Enter the awarded value (more than zero, at most 2 decimals).";
  if (!(CURRENCIES as readonly string[]).includes(d.currency)) errs.currency = "Choose the currency.";
  if (d.clientPoDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.clientPoDate)) errs.clientPoDate = "Invalid date.";
  if (Object.keys(errs).length) throw validation("Check the award details.", errs);
  const a = await loadAward(awardId);
  assertDraft(a);
  return db.$transaction(async (tx) => {
    const r = await tx.tdrAward.updateMany({
      where: { id: awardId, version: expectedVersion },
      data: { awardedValue: toDbAmount(value!), currency: d.currency, scope: d.scope, clientName: d.clientName, siteName: d.siteName, addressLine1: d.addressLine1, addressLine2: d.addressLine2, city: d.city, region: d.region, postalCode: d.postalCode, clientPoNumber: d.clientPoNumber, clientPoDate: d.clientPoDate ? parseDateOnly(d.clientPoDate) : null, duplicateCheckedAt: null, version: { increment: 1 } },
    });
    if (!r.count) throw conflict("The award was changed by someone else. Reload and try again.");
    await recordAudit(tx, actor, { module: "tender", action: "award.details", entityType: "TdrAward", entityId: awardId, before: { awardedValue: a.awardedValue?.toString(), currency: a.currency, clientName: a.clientName }, after: { awardedValue: toDbAmount(value!), currency: d.currency, clientName: d.clientName, address: d.addressLine1, clientPoNumber: d.clientPoNumber }, result: "SUCCESS" });
    return tx.tdrAward.findUniqueOrThrow({ where: { id: awardId } });
  });
}

// ─────────────── Step 3: document selection (+ OPS association) ───────────────

export async function saveDocumentSelection(actor: Actor, awardId: string, expectedVersion: number, versionIds: string[], associateOpsProjectId: string | null) {
  await tenderGuard(actor, "tender.award", "award.selection", { type: "TdrAward", id: awardId });
  const a = await loadAward(awardId);
  assertDraft(a);
  const ids = [...new Set(versionIds)].slice(0, 500);
  const versions = await db.tdrDocumentVersion.findMany({ where: { id: { in: ids } }, include: { document: true } });
  const bad = ids.filter((id) => { const v = versions.find((x) => x.id === id); return !v || v.document.tenderId !== a.tenderId || !(TRANSFER_FOLDERS as readonly string[]).includes(v.document.folder); });
  if (bad.length) throw validation("Only drawings, specifications and addendums of this tender can be transferred.");
  return db.$transaction(async (tx) => {
    const r = await tx.tdrAward.updateMany({ where: { id: awardId, version: expectedVersion }, data: { selectedVersionIds: ids, associateOpsProjectId: associateOpsProjectId || null, duplicateCheckedAt: null, version: { increment: 1 } } });
    if (!r.count) throw conflict("The award was changed by someone else. Reload and try again.");
    await recordAudit(tx, actor, { module: "tender", action: "award.selection", entityType: "TdrAward", entityId: awardId, after: { documents: ids.length, associateOpsProjectId }, result: "SUCCESS" });
    return tx.tdrAward.findUniqueOrThrow({ where: { id: awardId } });
  });
}

// ─────────────── Step 4: duplicate projects & overlapping awards ───────────────

export interface DuplicateCheck {
  checkedAt: string;
  opsProjects: Array<{ id: string; code: string; name: string; status: string; reference: string | null }> | null;
  opsUnavailableReason?: string;
  overlappingAwards: Array<{ awardId: string; tenderId: string; tenderCode: string; reference: string | null; clientName: string | null; status: string }>;
}

async function computeDuplicates(a: Awaited<ReturnType<typeof loadAward>>): Promise<DuplicateCheck> {
  let opsProjects: DuplicateCheck["opsProjects"] = null;
  let opsUnavailableReason: string | undefined;
  try {
    opsProjects = await findSimilarOpsProjects(a.siteName ?? a.tender.opportunity.projectName, a.addressLine1, a.city);
  } catch (e) {
    opsUnavailableReason = e instanceof AppError ? e.message : "Operations lookup failed.";
  }
  const addr = a.addressLine1 ? normalizeText(`${a.addressLine1} ${a.city ?? ""}`) : null;
  const confirmed = await db.tdrAward.findMany({ where: { status: "CONFIRMED", id: { not: a.id } }, include: { tender: { select: { id: true, code: true, opportunityId: true } } } });
  const overlapping = confirmed.filter((o) => o.tender.opportunityId === a.tender.opportunityId || (addr && o.addressLine1 && normalizeText(`${o.addressLine1} ${o.city ?? ""}`) === addr));
  return {
    checkedAt: new Date().toISOString(),
    opsProjects: opsProjects?.filter((p) => p.id !== a.associateOpsProjectId) ?? null,
    ...(opsUnavailableReason ? { opsUnavailableReason } : {}),
    overlappingAwards: overlapping.map((o) => ({ awardId: o.id, tenderId: o.tender.id, tenderCode: o.tender.code, reference: o.companyReference, clientName: o.clientName, status: o.status })),
  };
}

const hasMatches = (c: DuplicateCheck) => (c.opsProjects?.length ?? 0) > 0 || c.overlappingAwards.length > 0;

export async function runDuplicateCheck(actor: Actor, awardId: string) {
  await tenderGuard(actor, "tender.award", "award.duplicate_check", { type: "TdrAward", id: awardId });
  const a = await loadAward(awardId);
  assertDraft(a);
  const check = await computeDuplicates(a);
  return db.$transaction(async (tx) => {
    await tx.tdrAward.update({ where: { id: awardId }, data: { duplicateCheck: check as unknown as Prisma.InputJsonValue, duplicateCheckedAt: new Date(), version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "tender", action: "award.duplicate_check", entityType: "TdrAward", entityId: awardId, after: { matches: hasMatches(check), opsProjects: check.opsProjects?.length ?? null, overlappingAwards: check.overlappingAwards.length }, result: "SUCCESS" });
    return check;
  });
}

// ─────────────── Steps 5–7: confirm, reference, handover operations ───────────────

function missingForConfirm(a: TdrAward, docs: number) {
  const m: Record<string, string> = {};
  if (docs === 0) m.documents = "Upload the client PO or approved award documentation (step 1).";
  if (!a.awardedValue || !a.currency) m.awardedValue = "Confirm the awarded value and currency (step 2).";
  if (!a.scope) m.scope = "Confirm the awarded scope (step 2).";
  if (!a.clientName) m.clientName = "Confirm the client (step 2).";
  if (!a.addressLine1 || !a.city) m.addressLine1 = "Confirm the project address (step 2).";
  if (!a.duplicateCheckedAt) m.duplicateCheck = "Run the duplicate and overlap check (step 4) after the last change.";
  return m;
}

async function planOperation(tx: Tx, a: TdrAward, kind: TdrHandoverKind): Promise<{ status: TdrHandoverStatus; reason: string | null; automated: boolean }> {
  const meta = HANDOVER_META[kind];
  if (kind === "CRM_REGISTRATION" && !a.clientCompanyId) return { status: "SKIPPED", reason: "The tender has no CRM client company.", automated: false };
  if (kind === "DOCUMENT_TRANSFER" && a.selectedVersionIds.length === 0) return { status: "SKIPPED", reason: "No documents were selected for transfer.", automated: false };
  if (kind === "NOTIFICATIONS") {
    const r = await getSetting("handover.notify.recipients");
    if (r.ops.length + r.finance.length === 0) return { status: "SKIPPED", reason: "No notification recipients are designated (Administration → Automations).", automated: false };
  }
  const gate = await checkAutomationGate(meta.automation, tx);
  if (!gate.allowed) return { status: "WAITING_MANUAL", reason: gate.reason ?? "Automation off", automated: false };
  if (meta.integration && !(await isSwitchOn(meta.integration, tx))) return { status: "WAITING_MANUAL", reason: "The integration interface is switched off.", automated: false };
  return { status: "QUEUED", reason: null, automated: true };
}

export async function confirmAward(actor: Actor, awardId: string, expectedVersion: number, opts: { duplicateOverrideReason?: string | null; confirm: boolean }) {
  await tenderGuard(actor, "tender.award", "award.confirm", { type: "TdrAward", id: awardId });
  if (!opts.confirm) throw validation("Tick the confirmation to hand over this award.", { confirm: "Required" });
  const a = await loadAward(awardId);
  if (a.status === "CONFIRMED") throw conflict(`This award was already confirmed (${a.companyReference}).`);
  assertDraft(a);
  const docs = await db.tdrAwardDocument.count({ where: { awardId } });
  const missing = missingForConfirm(a, docs);
  if (Object.keys(missing).length) throw validation("The award is not ready to hand over.", missing);
  const check = await computeDuplicates(a);
  const override = opts.duplicateOverrideReason?.trim() ?? "";
  if (hasMatches(check) && override.length < 5) throw validation("Possible duplicate projects or overlapping awards were found. Review them and explain why this award is separate.", { duplicateOverrideReason: "A reason (at least 5 characters) is required." });

  const result = await db.$transaction(async (tx) => {
    // Lock the award row: a second, concurrent confirmation of the same award waits and then fails the version check.
    const locked = await tx.$queryRaw<{ version: number; status: string }[]>`SELECT version, status::text FROM tdr_award WHERE id = ${awardId} FOR UPDATE`;
    if (!locked[0] || locked[0].status !== "DRAFT" || locked[0].version !== expectedVersion) throw conflict("This award was changed or confirmed meanwhile. Reload the page.");
    const t = await tx.tdrTender.findUniqueOrThrow({ where: { id: a.tenderId } });
    if (t.status !== "SUBMITTED") throw rule("The tender is no longer in Submitted status.");
    const cp = await allocateCompanyReference(tx, actor, a.siteName ?? t.code);
    await mapModuleRecord(tx, actor, cp.id, "tender", "TdrTender", t.id);
    const confirmed = await tx.tdrAward.update({
      where: { id: awardId },
      data: { status: "CONFIRMED", confirmedById: actor.userId, confirmedAt: new Date(), companyProjectId: cp.id, companyReference: cp.reference, duplicateCheck: check as unknown as Prisma.InputJsonValue, duplicateOverrideReason: hasMatches(check) ? override : null, version: { increment: 1 } },
    });
    await tx.tdrTender.update({ where: { id: t.id }, data: { status: "WON", statusReason: `Award confirmed — ${cp.reference}`, awardedValue: a.awardedValue, awardedCurrency: a.currency, version: { increment: 1 } } });
    await tx.tdrStatusChange.create({ data: { tenderId: t.id, fromStatus: t.status, toStatus: "WON", reason: `Award confirmed — ${cp.reference}`, changedById: actor.userId! } });
    await recalculateReminders(tx, t.id, actor);
    const ops: TdrHandoverOperation[] = [];
    for (const kind of HANDOVER_KINDS) {
      const plan = await planOperation(tx, confirmed, kind);
      const meta = HANDOVER_META[kind];
      let op = await tx.tdrHandoverOperation.create({ data: { awardId, kind, department: meta.department, status: plan.status, statusReason: plan.reason, receiptRequired: meta.receiptPermission !== null } });
      if (plan.automated) {
        const { job } = await enqueueJob(tx, { kind: meta.jobKind, idempotencyKey: `award:${awardId}:${kind}`, correlationId: a.correlationId, automationKey: meta.automation, payload: await handoverPayload(tx, confirmed, op), source: { module: "tender", type: "TdrHandoverOperation", id: op.id } });
        op = await tx.tdrHandoverOperation.update({ where: { id: op.id }, data: { jobId: job.id } });
      }
      ops.push(op);
    }
    await recordAudit(tx, actor, {
      module: "tender", action: "award.confirm", entityType: "TdrAward", entityId: awardId,
      after: { reference: cp.reference, tenderCode: t.code, awardedValue: a.awardedValue?.toString(), currency: a.currency, operations: ops.map((o) => ({ kind: o.kind, status: o.status, reason: o.statusReason })) },
      reason: hasMatches(check) ? `Possible duplicates acknowledged: ${override}` : undefined, result: "SUCCESS",
    });
    return { award: confirmed, operations: ops };
  });
  return result;
}

/** Payload with permitted fields only, built from the confirmed award (stored on the job = outbox). */
export async function handoverPayload(tx: Tx | typeof db, a: TdrAward, op: { id: string; kind: TdrHandoverKind }): Promise<Prisma.InputJsonValue> {
  const t = await tx.tdrTender.findUniqueOrThrow({ where: { id: a.tenderId }, include: { opportunity: true } });
  const base = { awardId: a.id, opId: op.id, companyProjectId: a.companyProjectId!, companyReference: a.companyReference! };
  const name = a.siteName ?? t.opportunity.projectName;
  switch (op.kind) {
    case "OPS_PROJECT":
      return { ...base, sourceTenderId: t.id, name, clientCompanyId: a.clientCompanyId, scope: a.scope, associateProjectId: a.associateOpsProjectId, site: { name, addressLine1: a.addressLine1!, addressLine2: a.addressLine2, city: a.city!, region: a.region, postalCode: a.postalCode } };
    case "DOCUMENT_TRANSFER": {
      const versions = await tx.tdrDocumentVersion.findMany({ where: { id: { in: a.selectedVersionIds } }, include: { document: true } });
      return { ...base, docs: versions.map((v) => ({ sourceRef: `tdr-version:${v.id}`, title: v.document.title, folder: v.document.folder, fileId: v.fileId, label: `Tender v${v.version}` })) };
    }
    case "CRM_REGISTRATION":
      return { ...base, sourceKey: `tdr-award:${a.id}`, companyId: a.clientCompanyId!, tenderId: t.id, tenderCode: t.code, projectName: name, awardedValue: a.awardedValue!.toFixed(2), currency: a.currency!, awardedAt: (a.confirmedAt ?? new Date()).toISOString() };
    case "FINANCE_DELIVERY": {
      const rev = t.submittedRevisionId ? await tx.tdrEstimateRevision.findUnique({ where: { id: t.submittedRevisionId } }) : null;
      const po = await tx.tdrAwardDocument.findFirst({ where: { awardId: a.id, kind: "CLIENT_PO" }, orderBy: { uploadedAt: "asc" } });
      const address = [a.addressLine1, a.addressLine2, a.city, a.region, a.postalCode].filter(Boolean).join(", ");
      return {
        ...base, sourceTenderId: t.id, name, clientName: a.clientName, clientCompanyId: a.clientCompanyId, projectAddress: address || null, currency: a.currency!, awardedValue: a.awardedValue!.toFixed(2),
        awardSnapshot: { tenderCode: t.code, awardId: a.id, scope: a.scope, confirmedAt: (a.confirmedAt ?? new Date()).toISOString(), awardedEstimate: rev ? { revision: rev.revision, currency: rev.currency, bidPrice: rev.bidPrice?.toFixed(2) ?? null, directCost: rev.directCost?.toFixed(2) ?? null, totalCost: rev.totalCost?.toFixed(2) ?? null } : null },
        clientPo: a.clientPoNumber ? { number: a.clientPoNumber, date: a.clientPoDate ? a.clientPoDate.toISOString().slice(0, 10) : null, fileId: po?.fileId ?? null } : null,
      };
    }
    case "NOTIFICATIONS":
      return { ...base, projectName: name, tenderCode: t.code };
  }
}

// ─────────────── Manual execution, outcomes, receipts ───────────────

/** Run (or re-run) one handover operation now, by an authorized user. Receivers are idempotent, so re-running is safe. */
export async function runHandoverOperation(actor: Actor, opId: string) {
  const op = await db.tdrHandoverOperation.findUnique({ where: { id: opId }, include: { award: true } });
  if (!op) throw notFound("Handover operation");
  await tenderGuard(actor, "tender.award", "handover.run", { type: "TdrAward", id: op.awardId });
  if (op.award.status !== "CONFIRMED") throw rule("Only confirmed awards can be handed over.");
  if (!["WAITING_MANUAL", "FAILED", "SUSPENDED"].includes(op.status)) throw rule(op.status === "QUEUED" ? "This operation is already queued." : `This operation is ${op.status.toLowerCase()}.`);
  const meta = HANDOVER_META[op.kind];
  if (meta.integration && !(await isSwitchOn(meta.integration))) throw new AppError("SWITCH_DISABLED", "The integration interface for this operation is switched off by the CEO.");
  const jobId = await db.$transaction(async (tx) => {
    await cancelJobsForSource(tx, "TdrHandoverOperation", op.id, "Superseded by a manual run", actor.userId);
    const { job } = await enqueueJob(tx, { kind: meta.jobKind, idempotencyKey: `award:${op.awardId}:${op.kind}:manual:${Date.now()}`, correlationId: op.award.correlationId, automationKey: null, requestedById: actor.userId, payload: await handoverPayload(tx, op.award, op), source: { module: "tender", type: "TdrHandoverOperation", id: op.id } });
    await tx.tdrHandoverOperation.update({ where: { id: op.id }, data: { status: "QUEUED", statusReason: "Manual run requested", jobId: job.id } });
    await recordAudit(tx, actor, { module: "tender", action: "handover.run", entityType: "TdrAward", entityId: op.awardId, after: { kind: op.kind, jobId: job.id }, result: "SUCCESS" });
    return job.id;
  });
  await runJob(jobId);
  return db.tdrHandoverOperation.findUniqueOrThrow({ where: { id: opId } });
}

/** Mirror of the job state (integration layer). Never overrides a cancelled award's operations. */
export async function recordHandoverOutcome(opId: string, jobId: string, outcome: JobOutcome) {
  const op = await db.tdrHandoverOperation.findUnique({ where: { id: opId } });
  if (!op || op.jobId !== jobId || op.status === "CANCELLED" || op.status === "SUCCEEDED") return;
  const data: Prisma.TdrHandoverOperationUpdateInput =
    outcome.status === "SUCCEEDED" ? { status: "SUCCEEDED", statusReason: null, resultRef: outcome.result.ref ?? null, resultLabel: outcome.result.label ?? null, completedAt: new Date() }
    : outcome.status === "RETRYING" ? { status: "QUEUED", statusReason: `Retrying: ${outcome.error}` }
    : outcome.status === "CANCELLED" ? { status: "WAITING_MANUAL", statusReason: `Job cancelled: ${outcome.error}` }
    : { status: outcome.status, statusReason: outcome.error };
  await db.tdrHandoverOperation.update({ where: { id: opId }, data });
}

/** Departmental receipt acknowledgement by the receiving department (OPS / CRM / Finance permission). */
export async function acknowledgeReceipt(actor: Actor, opId: string, note?: string) {
  await assertModuleEnabled("tender");
  const op = await db.tdrHandoverOperation.findUnique({ where: { id: opId } });
  if (!op) throw notFound("Handover operation");
  const perm = HANDOVER_META[op.kind].receiptPermission;
  if (!perm || !canAny(actor, [perm])) {
    await recordDenied(actor, { module: "tender", action: "handover.receipt", entityType: "TdrHandoverOperation", entityId: opId, reason: `missing ${perm}` });
    throw new AppError("FORBIDDEN", "Only the receiving department can acknowledge this handover.");
  }
  if (op.status !== "SUCCEEDED") throw rule("Nothing has been delivered yet.");
  if (op.receivedAt) throw rule("Receipt was already acknowledged.");
  return db.$transaction(async (tx) => {
    const r = await tx.tdrHandoverOperation.updateMany({ where: { id: opId, receivedAt: null }, data: { receivedAt: new Date(), receivedById: actor.userId, receiptNote: note?.trim().slice(0, 500) || null } });
    if (!r.count) throw conflict("Receipt was already acknowledged.");
    await recordAudit(tx, actor, { module: "tender", action: "handover.receipt", entityType: "TdrAward", entityId: op.awardId, after: { kind: op.kind, department: op.department }, result: "SUCCESS" });
  });
}

/** Handover operations delivered to a department's record (shown on OPS / Finance project and CRM company pages). */
export async function handoverReceipts(actor: Actor, q: { department: "OPS" | "FINANCE" | "CRM"; companyProjectId?: string | null; clientCompanyId?: string | null }) {
  if (!(await isSwitchOn("module.tender"))) return null;
  if (!q.companyProjectId && !q.clientCompanyId) return [];
  const ops = await db.tdrHandoverOperation.findMany({
    where: { department: q.department, status: "SUCCEEDED", award: { status: { not: "DRAFT" }, ...(q.companyProjectId ? { companyProjectId: q.companyProjectId } : { clientCompanyId: q.clientCompanyId }) } },
    include: { award: { select: { companyReference: true, tender: { select: { code: true } } } } },
    orderBy: { completedAt: "asc" },
  });
  const people = await getUsersBasic(ops.map((o) => o.receivedById).filter((x): x is string => !!x));
  return ops.map((o) => ({ id: o.id, kind: o.kind, label: HANDOVER_META[o.kind].label, resultLabel: o.resultLabel, completedAt: o.completedAt, reference: o.award.companyReference, tenderCode: o.award.tender.code, receivedAt: o.receivedAt, receivedBy: people.find((p) => p.id === o.receivedById)?.name ?? null, receiptNote: o.receiptNote, canAcknowledge: !o.receivedAt && !!HANDOVER_META[o.kind].receiptPermission && can(actor, HANDOVER_META[o.kind].receiptPermission!) }));
}

// ─────────────── Cancellation (history preserved) ───────────────

export async function cancelAward(actor: Actor, awardId: string, reason: string) {
  await tenderGuard(actor, "tender.award", "award.cancel", { type: "TdrAward", id: awardId });
  const r = reason?.trim() ?? "";
  if (r.length < 5) throw validation("Explain why the award is cancelled.", { reason: "At least 5 characters." });
  const a = await loadAward(awardId);
  if (a.status === "CANCELLED") throw rule("This award is already cancelled.");
  return db.$transaction(async (tx) => {
    const u = await tx.tdrAward.updateMany({ where: { id: awardId, status: a.status }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: actor.userId, cancelReason: r, version: { increment: 1 } } });
    if (!u.count) throw conflict("The award changed meanwhile.");
    let pendingCancelled = 0;
    if (a.status === "CONFIRMED") {
      const open = await tx.tdrHandoverOperation.findMany({ where: { awardId, status: { in: ["WAITING_MANUAL", "QUEUED", "FAILED", "SUSPENDED"] } } });
      for (const op of open) {
        await cancelJobsForSource(tx, "TdrHandoverOperation", op.id, `Award cancelled: ${r}`, actor.userId);
        await tx.tdrHandoverOperation.update({ where: { id: op.id }, data: { status: "CANCELLED", statusReason: `Award cancelled: ${r}` } });
        pendingCancelled++;
      }
      const t = await tx.tdrTender.findUniqueOrThrow({ where: { id: a.tenderId } });
      if (t.status === "WON") {
        await tx.tdrTender.update({ where: { id: t.id }, data: { status: "SUBMITTED", statusReason: `Award ${a.companyReference} cancelled: ${r}`, version: { increment: 1 } } });
        await tx.tdrStatusChange.create({ data: { tenderId: t.id, fromStatus: "WON", toStatus: "SUBMITTED", reason: `Award ${a.companyReference} cancelled: ${r}`, changedById: actor.userId! } });
      }
    }
    await recordAudit(tx, actor, { module: "tender", action: "award.cancel", entityType: "TdrAward", entityId: awardId, before: { status: a.status, reference: a.companyReference }, after: { status: "CANCELLED", pendingOperationsCancelled: pendingCancelled }, reason: r, result: "SUCCESS" });
  });
}

// ─────────────── Reads ───────────────

export async function getAward(actor: Actor, awardId: string) {
  await tenderGuard(actor, "tender.read", "award.view", { type: "TdrAward", id: awardId });
  const a = await db.tdrAward.findUnique({ where: { id: awardId }, include: { tender: { include: { opportunity: true } }, documents: { orderBy: { uploadedAt: "asc" } }, operations: { orderBy: { createdAt: "asc" } } } });
  if (!a) throw notFound("Award");
  const [files, docs] = await Promise.all([
    Promise.all(a.documents.map((d) => getFileMeta(d.fileId))),
    db.tdrDocument.findMany({ where: { tenderId: a.tenderId, folder: { in: [...TRANSFER_FOLDERS] }, archived: false }, include: { versions: { orderBy: { version: "desc" } } }, orderBy: [{ folder: "asc" }, { title: "asc" }] }),
  ]);
  const people = await getUsersBasic([a.createdById, a.confirmedById, a.cancelledById, ...a.operations.map((o) => o.receivedById)].filter((x): x is string => !!x));
  const history = await db.tdrAward.findMany({ where: { tenderId: a.tenderId, id: { not: a.id } }, orderBy: { createdAt: "desc" }, select: { id: true, status: true, companyReference: true, cancelReason: true, cancelledAt: true, createdAt: true } });
  const fileMap = new Map(files.filter((f): f is NonNullable<typeof f> => !!f).map((f) => [f.id, f]));
  return { ...a, fileMap, transferable: docs, people, otherAwards: history, duplicate: (a.duplicateCheck as unknown as DuplicateCheck | null) ?? null, readiness: a.status === "DRAFT" ? missingForConfirm(a, a.documents.length) : {} };
}

export async function activeAwardForTender(actor: Actor, tenderId: string) {
  await tenderGuard(actor, "tender.read", "award.view", { type: "TdrTender", id: tenderId });
  const [active, latest, all] = await Promise.all([
    db.tdrAward.findFirst({ where: { tenderId, status: { not: "CANCELLED" } } }),
    db.tdrAward.findFirst({ where: { tenderId }, orderBy: { createdAt: "desc" } }),
    db.tdrAward.count({ where: { tenderId } }),
  ]);
  return { active, latest, count: all };
}

export async function listAwards(actor: Actor, filter: "ATTENTION" | "DRAFT" | "CONFIRMED" | "CANCELLED" | "ALL" = "ATTENTION") {
  await tenderGuard(actor, "tender.read", "award.list");
  const rows = await db.tdrAward.findMany({
    where: filter === "ALL" ? {} : filter === "ATTENTION" ? { OR: [{ status: "DRAFT" }, { status: "CONFIRMED", operations: { some: { OR: [{ status: { in: ["WAITING_MANUAL", "QUEUED", "FAILED", "SUSPENDED"] } }, { status: "SUCCEEDED", receiptRequired: true, receivedAt: null }] } } }] } : { status: filter },
    include: { tender: { select: { id: true, code: true, opportunity: { select: { projectName: true } } } }, operations: true },
    orderBy: { updatedAt: "desc" },
    take: 300,
  });
  return rows;
}

/** Counts for dashboards: pending awards, failed/suspended/waiting operations, missing receipts. */
export async function handoverSummary() {
  const [drafts, ops] = await Promise.all([
    db.tdrAward.count({ where: { status: "DRAFT" } }),
    db.tdrHandoverOperation.groupBy({ by: ["status"], where: { award: { status: "CONFIRMED" } }, _count: { _all: true } }),
  ]);
  const awaitingReceipt = await db.tdrHandoverOperation.count({ where: { status: "SUCCEEDED", receiptRequired: true, receivedAt: null, award: { status: "CONFIRMED" } } });
  return { draftAwards: drafts, operations: Object.fromEntries(ops.map((o) => [o.status, o._count._all])) as Partial<Record<TdrHandoverStatus, number>>, awaitingReceipt };
}

/** OPS association picker for step 3 (OPS lookup through its interface). */
export async function opsAssociationOptions(actor: Actor, q: string) {
  await tenderGuard(actor, "tender.award", "award.ops_lookup");
  return opsSearchBasic(q);
}
