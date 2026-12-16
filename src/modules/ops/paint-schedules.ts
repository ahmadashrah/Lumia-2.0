import { z } from "zod";
import type { OpsScheduleItem, OpsSourceDocType, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import { sha256Hex } from "@/lib/crypto";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getFileMeta } from "@/modules/platform/files/service";
import { isSwitchOn } from "@/modules/platform/switches/service";
import { getSpecDocumentVersion, listSpecDocumentsForCompanyProject } from "@/modules/tender/interface";
import { msGuard } from "./materials-access";

/**
 * Project paint schedules (Materials & Submittals, Phase 2–3).
 * - Source documents are selected explicitly by an authorized user (OPS documents, or tender drawings/specifications
 *   through the restricted C → A interface, validated by the shared company project identifier).
 * - Items come from AI extraction (proposals) or manual entry. Every correction is kept in an append-only log and the
 *   untouched AI output is kept on the item.
 * - Approval covers the exact accepted items and the exact source document versions; any material change afterwards
 *   supersedes the approval automatically (the schedule returns to DRAFT).
 */

export const SOURCE_DOC_TYPES = ["ARCHITECTURAL_DRAWING", "FINISH_SCHEDULE", "PAINTING_SPECIFICATION", "ROOM_FINISH_SCHEDULE", "INTERIOR_ELEVATION", "ADDENDUM", "CONSTRUCTION_REVISION", "OTHER"] as const;
export const SOURCE_DOC_TYPE_LABEL: Record<OpsSourceDocType, string> = {
  ARCHITECTURAL_DRAWING: "Architectural drawing",
  FINISH_SCHEDULE: "Finish schedule",
  PAINTING_SPECIFICATION: "Painting specification",
  ROOM_FINISH_SCHEDULE: "Room finish schedule",
  INTERIOR_ELEVATION: "Interior elevation",
  ADDENDUM: "Addendum",
  CONSTRUCTION_REVISION: "Approved construction revision",
  OTHER: "Other",
};

export const FLAG_LABEL: Record<string, string> = {
  MISSING_MANUFACTURER: "Manufacturer missing",
  MISSING_COLOUR: "Colour name and code missing",
  MISSING_PRODUCT: "Product missing",
  MISSING_FINISH: "Finish / sheen missing",
  MISSING_LOCATION: "Room / location missing",
  CONFLICT: "Conflicts with another entry for the same reference",
  OUTDATED_SOURCE: "Source document is not the latest version (or was removed)",
  UNVERIFIED_EQUIVALENT: "Sherwin-Williams code on a non-Sherwin-Williams product: confirm, do not assume an equivalent",
  SUBSTITUTION: "Substitution, not the specified product",
  NO_SOURCE: "No source document",
};
/** Flags that need a written resolution note before an accepted item can be approved. */
export const BLOCKING_FLAGS = ["CONFLICT", "OUTDATED_SOURCE", "UNVERIFIED_EQUIVALENT", "NO_SOURCE"];

const SCHEDULE_PERMS = ["ops.paint_schedules.manage"];
const READ_PERMS = ["ops.paint_schedules.manage", "ops.drawdowns.manage", "ops.ai.paint_extraction"];

// ── Source documents ──

async function projectOf(projectId: string) {
  const p = await db.opsProject.findUnique({ where: { id: projectId }, select: { id: true, code: true, name: true, companyProjectId: true, companyReference: true } });
  if (!p) throw notFound("Project");
  return p;
}

export type TenderAvailability = { state: "on"; docs: Awaited<ReturnType<typeof listSpecDocumentsForCompanyProject>> } | { state: "off" | "unlinked"; reason: string };

/** What the user may select: this project's OPS drawings/specs and (if the connection is ON) the linked tender's. */
export async function listAvailableSources(actor: Actor, projectId: string) {
  await msGuard(actor, SCHEDULE_PERMS, "paint_schedule.sources.available", projectId);
  const project = await projectOf(projectId);
  const opsDocs = await db.opsDocument.findMany({
    where: { projectId, archived: false, category: { in: ["DRAWING", "SPECIFICATION", "ADDENDUM", "PAINT_SCHEDULE"] } },
    include: { revisions: { orderBy: { revision: "desc" } } },
    orderBy: [{ category: "asc" }, { title: "asc" }],
  });
  let tender: TenderAvailability;
  if (!(await isSwitchOn("integration.c_a.materials_documents"))) tender = { state: "off", reason: "The tender document connection is switched off by the CEO." };
  else if (!project.companyProjectId) tender = { state: "unlinked", reason: "This project has no company project identifier, so no tender documents can be validated." };
  else {
    try {
      tender = { state: "on", docs: await listSpecDocumentsForCompanyProject(project.companyProjectId) };
    } catch (e) {
      tender = { state: "off", reason: (e as Error).message };
    }
  }
  return { project, opsDocs, tender };
}

const selectInput = z.object({ origin: z.enum(["TENDER", "OPS"]), versionRef: z.string().min(1), docType: z.enum(SOURCE_DOC_TYPES) });

export async function selectSourceDocument(actor: Actor, projectId: string, input: z.input<typeof selectInput>) {
  await msGuard(actor, SCHEDULE_PERMS, "paint_schedule.source.select", projectId);
  const data = selectInput.parse(input);
  const project = await projectOf(projectId);
  let ref: { documentKey: string; version: number; fileId: string; title: string };
  if (data.origin === "TENDER") {
    if (!project.companyProjectId) throw rule("This project has no company project identifier; tender documents cannot be validated.");
    // The interface itself re-checks the integration switch, both modules and the company project linkage.
    const v = await getSpecDocumentVersion(project.companyProjectId, data.versionRef);
    if (!v) throw notFound("Tender document version");
    ref = { documentKey: v.documentId, version: v.version, fileId: v.fileId, title: v.title };
  } else {
    const rev = await db.opsDocumentRevision.findUnique({ where: { id: data.versionRef }, include: { document: true } });
    if (!rev || rev.document.projectId !== projectId || rev.document.archived) throw notFound("Project document revision");
    ref = { documentKey: rev.documentId, version: rev.revision, fileId: rev.fileId, title: rev.document.title };
  }
  const meta = await getFileMeta(ref.fileId);
  if (!meta || (meta.scanStatus !== "CLEAN" && meta.scanStatus !== "UNSCANNED")) throw rule("This file is not available (quarantined or missing).");
  return db.$transaction(async (tx) => {
    const existing = await tx.opsSourceDocument.findUnique({ where: { projectId_versionRef: { projectId, versionRef: data.versionRef } } });
    if (existing && !existing.removedAt) throw conflict("This document version is already selected.");
    const row = existing
      ? await tx.opsSourceDocument.update({ where: { id: existing.id }, data: { removedAt: null, removedById: null, docType: data.docType, selectedById: actor.userId!, selectedAt: new Date() } })
      : await tx.opsSourceDocument.create({
          data: { projectId, origin: data.origin, documentKey: ref.documentKey, versionRef: data.versionRef, version: ref.version, fileId: ref.fileId, sha256: meta.sha256, mimeType: meta.mimeType, title: ref.title, docType: data.docType, selectedById: actor.userId! },
        });
    await recordAudit(tx, actor, { module: "ops", action: "paint_schedule.source.select", entityType: "OpsSourceDocument", entityId: row.id, after: { projectId, origin: row.origin, documentKey: row.documentKey, versionRef: row.versionRef, version: row.version, sha256: row.sha256, title: row.title, docType: row.docType }, result: "SUCCESS" });
    const schedule = await tx.opsPaintSchedule.findUnique({ where: { projectId } });
    if (schedule) await refreshSchedule(tx, actor, schedule.id);
    return row;
  });
}

export async function removeSourceDocument(actor: Actor, sourceId: string, reason: string) {
  const src = await db.opsSourceDocument.findUnique({ where: { id: sourceId } });
  if (!src) throw notFound("Source document");
  await msGuard(actor, SCHEDULE_PERMS, "paint_schedule.source.remove", src.projectId);
  if (!reason?.trim()) throw validation("A reason is required.");
  return db.$transaction(async (tx) => {
    const row = await tx.opsSourceDocument.update({ where: { id: sourceId }, data: { removedAt: new Date(), removedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "paint_schedule.source.remove", entityType: "OpsSourceDocument", entityId: sourceId, before: src, after: row, reason, result: "SUCCESS" });
    const schedule = await tx.opsPaintSchedule.findUnique({ where: { projectId: src.projectId } });
    if (schedule) await refreshSchedule(tx, actor, schedule.id);
    return row;
  });
}

/** Latest known version per selected source (null = cannot be checked right now, e.g. connection switched off). */
async function latestVersions(projectId: string, sources: { id: string; origin: string; documentKey: string }[]) {
  const out = new Map<string, number | null>();
  const project = await db.opsProject.findUnique({ where: { id: projectId }, select: { companyProjectId: true } });
  let tenderLatest: Record<string, number> | null = null;
  if (sources.some((s) => s.origin === "TENDER") && project?.companyProjectId) {
    try {
      const docs = await listSpecDocumentsForCompanyProject(project.companyProjectId);
      tenderLatest = Object.fromEntries(docs.map((d) => [d.documentId, d.versions[0]?.version ?? 0]));
    } catch {
      tenderLatest = null;
    }
  }
  for (const s of sources) {
    if (s.origin === "TENDER") out.set(s.id, tenderLatest ? (tenderLatest[s.documentKey] ?? 0) : null);
    else {
      const last = await db.opsDocumentRevision.findFirst({ where: { documentId: s.documentKey }, orderBy: { revision: "desc" }, select: { revision: true } });
      const doc = await db.opsDocument.findUnique({ where: { id: s.documentKey }, select: { archived: true } });
      out.set(s.id, doc?.archived ? 0 : (last?.revision ?? 0));
    }
  }
  return out;
}

export async function listSourceDocuments(actor: Actor, projectId: string, opts: { includeRemoved?: boolean } = {}) {
  await msGuard(actor, READ_PERMS, "paint_schedule.sources.list", projectId);
  const rows = await db.opsSourceDocument.findMany({ where: { projectId, ...(opts.includeRemoved ? {} : { removedAt: null }) }, orderBy: [{ selectedAt: "asc" }] });
  const latest = await latestVersions(projectId, rows);
  return rows.map((r) => {
    const l = latest.get(r.id);
    return { ...r, latestVersion: l ?? null, outdated: l === null || l === undefined ? null : l === 0 || l > r.version };
  });
}

// ── Schedule & items ──

async function ensureSchedule(tx: Prisma.TransactionClient, actor: Actor, projectId: string) {
  const s = await tx.opsPaintSchedule.findUnique({ where: { projectId } });
  if (s) return s;
  const created = await tx.opsPaintSchedule.create({ data: { projectId, createdById: actor.userId! } });
  await recordAudit(tx, actor, { module: "ops", action: "paint_schedule.create", entityType: "OpsPaintSchedule", entityId: created.id, after: created, result: "SUCCESS" });
  return created;
}
export async function ensureScheduleFor(actor: Actor, projectId: string) {
  return db.$transaction((tx) => ensureSchedule(tx, actor, projectId));
}

function norm(s: string | null | undefined) {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Conventional (non-AI) checks over the whole schedule. */
export function computeFlags(items: Pick<OpsScheduleItem, "id" | "status" | "origin" | "reference" | "manufacturer" | "product" | "colourName" | "colourCode" | "finish" | "location" | "sourceDocumentId" | "isSubstitution">[], sourceState: Map<string, { removed: boolean; outdated: boolean | null }>) {
  const live = items.filter((i) => i.status !== "REJECTED");
  const byRef = new Map<string, typeof live>();
  for (const i of live) {
    const r = norm(i.reference);
    if (!r) continue;
    byRef.set(r, [...(byRef.get(r) ?? []), i]);
  }
  const out = new Map<string, string[]>();
  for (const i of items) {
    const f: string[] = [];
    if (!i.manufacturer?.trim()) f.push("MISSING_MANUFACTURER");
    if (!i.colourName?.trim() && !i.colourCode?.trim()) f.push("MISSING_COLOUR");
    if (!i.product?.trim()) f.push("MISSING_PRODUCT");
    if (!i.finish?.trim()) f.push("MISSING_FINISH");
    if (!i.location?.trim()) f.push("MISSING_LOCATION");
    if (i.status !== "REJECTED") {
      const group = byRef.get(norm(i.reference)) ?? [];
      const key = (x: typeof i) => [norm(x.manufacturer), norm(x.product), norm(x.colourName), norm(x.colourCode), norm(x.finish)].join("|");
      if (group.length > 1 && group.some((g) => g.id !== i.id && key(g) !== key(i))) f.push("CONFLICT");
    }
    if (i.sourceDocumentId) {
      const st = sourceState.get(i.sourceDocumentId);
      if (!st || st.removed || st.outdated === true) f.push("OUTDATED_SOURCE");
    } else if (i.origin === "AI") f.push("NO_SOURCE");
    const mf = norm(i.manufacturer);
    if (/^sw\s?-?\d{4}$/i.test((i.colourCode ?? "").trim()) && mf && !mf.includes("sherwin")) f.push("UNVERIFIED_EQUIVALENT");
    if (i.isSubstitution) f.push("SUBSTITUTION");
    out.set(i.id, f);
  }
  return out;
}

const APPROVAL_FIELDS = ["reference", "manufacturer", "product", "colourName", "colourCode", "finish", "surfaceType", "location", "sourceDocumentId", "sheetOrPage", "specSection", "documentRevision", "sourceExcerpt", "isSubstitution", "resolutionNote", "requiresDrawdown", "sampleQuantity"] as const;

function approvalFingerprint(items: OpsScheduleItem[], sources: { id: string; versionRef: string; version: number; sha256: string; title: string; origin: string }[]) {
  const accepted = items.filter((i) => i.status === "ACCEPTED").sort((a, b) => a.id.localeCompare(b.id));
  const usedSources = new Set(accepted.map((i) => i.sourceDocumentId).filter(Boolean) as string[]);
  const snapshot = {
    items: accepted.map((i) => Object.fromEntries([["id", i.id], ["origin", i.origin], ...APPROVAL_FIELDS.map((k) => [k, i[k] ?? null])])),
    sources: sources.filter((s) => usedSources.has(s.id)).sort((a, b) => a.id.localeCompare(b.id)).map((s) => ({ id: s.id, origin: s.origin, title: s.title, versionRef: s.versionRef, version: s.version, sha256: s.sha256 })),
  };
  return { hash: sha256Hex(Buffer.from(JSON.stringify(snapshot))), snapshot };
}

/** Recompute flags; supersede the active approval if what it covered changed. Call inside every write. */
async function refreshSchedule(tx: Prisma.TransactionClient, actor: Actor, scheduleId: string) {
  const schedule = await tx.opsPaintSchedule.findUniqueOrThrow({ where: { id: scheduleId } });
  const items = await tx.opsScheduleItem.findMany({ where: { scheduleId } });
  const sources = await tx.opsSourceDocument.findMany({ where: { projectId: schedule.projectId } });
  const latest = await latestVersions(schedule.projectId, sources);
  const state = new Map(sources.map((s) => {
    const l = latest.get(s.id);
    return [s.id, { removed: !!s.removedAt, outdated: l === null || l === undefined ? null : l === 0 || l > s.version }];
  }));
  const flags = computeFlags(items, state);
  for (const i of items) {
    const f = flags.get(i.id) ?? [];
    if (f.join() !== i.flags.join()) await tx.opsScheduleItem.update({ where: { id: i.id }, data: { flags: f } });
  }
  const active = await tx.opsScheduleApproval.findFirst({ where: { scheduleId, supersededAt: null }, orderBy: { approvedAt: "desc" } });
  if (active) {
    const fresh = await tx.opsScheduleItem.findMany({ where: { scheduleId } });
    const { hash } = approvalFingerprint(fresh, sources.filter((s) => !s.removedAt));
    const anyOutdated = fresh.some((i) => i.status === "ACCEPTED" && (flags.get(i.id) ?? []).includes("OUTDATED_SOURCE") && !i.resolutionNote);
    if (hash !== active.hash || anyOutdated) {
      const reason = hash !== active.hash ? "Approved paint schedule information or source documents changed." : "A source document of the approved schedule has a newer version.";
      await tx.opsScheduleApproval.update({ where: { id: active.id }, data: { supersededAt: new Date(), supersededReason: reason } });
      await tx.opsPaintSchedule.update({ where: { id: scheduleId }, data: { status: "DRAFT", version: { increment: 1 } } });
      await recordAudit(tx, actor, { module: "ops", action: "paint_schedule.approval.invalidate", entityType: "OpsPaintSchedule", entityId: scheduleId, before: { approvalId: active.id, hash: active.hash }, after: { hash }, reason, result: "SUCCESS" });
    }
  }
}

/** Re-run checks for a project (e.g. after a new tender revision was uploaded). Supersedes a stale approval. */
export async function recheckSchedule(actor: Actor, projectId: string) {
  await msGuard(actor, SCHEDULE_PERMS, "paint_schedule.recheck", projectId);
  const s = await db.opsPaintSchedule.findUnique({ where: { projectId } });
  if (!s) return;
  await db.$transaction((tx) => refreshSchedule(tx, actor, s.id));
}

export async function getSchedule(actor: Actor, projectId: string) {
  await msGuard(actor, READ_PERMS, "paint_schedule.read", projectId);
  const project = await projectOf(projectId);
  const schedule = await db.opsPaintSchedule.findUnique({
    where: { projectId },
    include: {
      items: { orderBy: [{ sortOrder: "asc" }, { reference: "asc" }, { createdAt: "asc" }] },
      approvals: { orderBy: { approvedAt: "desc" } },
      runs: { orderBy: { createdAt: "desc" }, take: 20 },
    },
  });
  const sources = await listSourceDocuments(actor, projectId, { includeRemoved: true });
  const activeApproval = schedule?.approvals.find((a) => !a.supersededAt) ?? null;
  return { project, schedule, sources, activeApproval };
}

export async function listItemChanges(actor: Actor, projectId: string, itemId?: string) {
  await msGuard(actor, READ_PERMS, "paint_schedule.history", projectId);
  const s = await db.opsPaintSchedule.findUnique({ where: { projectId } });
  if (!s) return [];
  return db.opsScheduleItemChange.findMany({ where: { scheduleId: s.id, ...(itemId ? { itemId } : {}) }, orderBy: { createdAt: "desc" }, take: 500 });
}

const t = (max: number) => z.string().trim().max(max).optional().nullable().transform((s) => (s ? s : null));
const itemInput = z.object({
  reference: t(40),
  manufacturer: t(120),
  product: t(200),
  colourName: t(120),
  colourCode: t(60),
  finish: t(60),
  surfaceType: t(200),
  location: t(300),
  sourceDocumentId: t(40),
  sheetOrPage: t(40),
  specSection: t(60),
  documentRevision: t(40),
  sourceExcerpt: t(2000),
  isSubstitution: z.union([z.boolean(), z.literal("on"), z.literal("")]).optional().transform((v) => v === true || v === "on"),
});
export type ItemInput = z.input<typeof itemInput>;

async function scheduleForItem(itemId: string) {
  const item = await db.opsScheduleItem.findUnique({ where: { id: itemId }, include: { schedule: true } });
  if (!item) throw notFound("Schedule item");
  return item;
}

async function assertSourceOfProject(tx: Prisma.TransactionClient, projectId: string, sourceDocumentId: string | null) {
  if (!sourceDocumentId) return;
  const src = await tx.opsSourceDocument.findUnique({ where: { id: sourceDocumentId } });
  if (!src || src.projectId !== projectId || src.removedAt) throw validation("The source document is not selected for this project.");
}

export async function addManualItem(actor: Actor, projectId: string, input: ItemInput) {
  await msGuard(actor, SCHEDULE_PERMS, "paint_schedule.item.add", projectId);
  const data = itemInput.parse(input);
  if (!data.reference && !data.colourName && !data.colourCode && !data.product) throw validation("Enter at least a paint reference, product or colour.");
  return db.$transaction(async (tx) => {
    const s = await ensureSchedule(tx, actor, projectId);
    await assertSourceOfProject(tx, projectId, data.sourceDocumentId);
    const item = await tx.opsScheduleItem.create({ data: { ...data, scheduleId: s.id, origin: "MANUAL", status: "PENDING_REVIEW", createdById: actor.userId! } });
    await tx.opsScheduleItemChange.create({ data: { scheduleId: s.id, itemId: item.id, action: "ADD_MANUAL", after: item as unknown as Prisma.InputJsonValue, actorId: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "paint_schedule.item.add", entityType: "OpsScheduleItem", entityId: item.id, after: item, result: "SUCCESS" });
    await refreshSchedule(tx, actor, s.id);
    return item;
  });
}

/** Correct an item. The AI original stays untouched on the item; the change is logged with before/after. */
export async function updateItem(actor: Actor, itemId: string, input: ItemInput & { expectedVersion: number; note?: string }) {
  const item = await scheduleForItem(itemId);
  await msGuard(actor, SCHEDULE_PERMS, "paint_schedule.item.correct", item.schedule.projectId);
  const data = itemInput.parse(input);
  return db.$transaction(async (tx) => {
    const before = await tx.opsScheduleItem.findUniqueOrThrow({ where: { id: itemId } });
    if (before.version !== Number(input.expectedVersion)) throw conflict("This entry was changed by someone else. Reload and try again.");
    await assertSourceOfProject(tx, item.schedule.projectId, data.sourceDocumentId);
    const after = await tx.opsScheduleItem.update({ where: { id: itemId }, data: { ...data, version: { increment: 1 } } });
    const changed = Object.fromEntries(Object.keys(data).filter((k) => (before as Record<string, unknown>)[k] !== (after as Record<string, unknown>)[k]).map((k) => [k, { from: (before as Record<string, unknown>)[k] ?? null, to: (after as Record<string, unknown>)[k] ?? null }]));
    if (!Object.keys(changed).length) return after;
    await tx.opsScheduleItemChange.create({ data: { scheduleId: item.scheduleId, itemId, action: "CORRECT", before: before as unknown as Prisma.InputJsonValue, after: changed as Prisma.InputJsonValue, note: input.note?.trim() || null, actorId: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "paint_schedule.item.correct", entityType: "OpsScheduleItem", entityId: itemId, before, after: changed, reason: input.note, result: "SUCCESS" });
    await refreshSchedule(tx, actor, item.scheduleId);
    return after;
  });
}

export async function reviewItem(actor: Actor, itemId: string, input: { decision: "ACCEPT" | "REJECT" | "REOPEN" | "RESOLVE"; note?: string; expectedVersion: number }) {
  const item = await scheduleForItem(itemId);
  await msGuard(actor, SCHEDULE_PERMS, "paint_schedule.item.review", item.schedule.projectId);
  const d = z.object({ decision: z.enum(["ACCEPT", "REJECT", "REOPEN", "RESOLVE"]), note: z.string().trim().max(1000).optional() }).parse(input);
  if ((d.decision === "REJECT" || d.decision === "RESOLVE") && !d.note) throw validation(d.decision === "REJECT" ? "Say why the entry is rejected." : "Describe how the issue was resolved.");
  return db.$transaction(async (tx) => {
    const before = await tx.opsScheduleItem.findUniqueOrThrow({ where: { id: itemId } });
    if (before.version !== Number(input.expectedVersion)) throw conflict("This entry was changed by someone else. Reload and try again.");
    const data: Prisma.OpsScheduleItemUpdateInput = { version: { increment: 1 } };
    if (d.decision === "ACCEPT") data.status = "ACCEPTED";
    if (d.decision === "REJECT") Object.assign(data, { status: "REJECTED", requiresDrawdown: false });
    if (d.decision === "REOPEN") data.status = "PENDING_REVIEW";
    if (d.decision === "RESOLVE") data.resolutionNote = d.note!;
    const after = await tx.opsScheduleItem.update({ where: { id: itemId }, data });
    await tx.opsScheduleItemChange.create({ data: { scheduleId: item.scheduleId, itemId, action: d.decision, before: { status: before.status, resolutionNote: before.resolutionNote }, after: { status: after.status, resolutionNote: after.resolutionNote }, note: d.note || null, actorId: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: `paint_schedule.item.${d.decision.toLowerCase()}`, entityType: "OpsScheduleItem", entityId: itemId, before: { status: before.status }, after: { status: after.status, resolutionNote: after.resolutionNote }, reason: d.note, result: "SUCCESS" });
    await refreshSchedule(tx, actor, item.scheduleId);
    return after;
  });
}

/** Step 5: choose which colours need drawdowns and the sample quantity (part of what the approval covers). */
export async function setDrawdownRequirement(actor: Actor, itemId: string, input: { requiresDrawdown: boolean; sampleQuantity?: number | string | null; expectedVersion: number }) {
  const item = await scheduleForItem(itemId);
  await msGuard(actor, SCHEDULE_PERMS, "paint_schedule.item.drawdown", item.schedule.projectId);
  const qty = input.sampleQuantity === "" || input.sampleQuantity == null ? null : z.coerce.number().int().min(1).max(100).parse(input.sampleQuantity);
  if (input.requiresDrawdown && item.status !== "ACCEPTED") throw rule("Only accepted entries can be selected for a drawdown.");
  return db.$transaction(async (tx) => {
    const before = await tx.opsScheduleItem.findUniqueOrThrow({ where: { id: itemId } });
    if (before.version !== Number(input.expectedVersion)) throw conflict("This entry was changed by someone else. Reload and try again.");
    const after = await tx.opsScheduleItem.update({ where: { id: itemId }, data: { requiresDrawdown: !!input.requiresDrawdown, sampleQuantity: input.requiresDrawdown ? qty : null, version: { increment: 1 } } });
    await tx.opsScheduleItemChange.create({ data: { scheduleId: item.scheduleId, itemId, action: "DRAWDOWN_SELECTION", before: { requiresDrawdown: before.requiresDrawdown, sampleQuantity: before.sampleQuantity }, after: { requiresDrawdown: after.requiresDrawdown, sampleQuantity: after.sampleQuantity }, actorId: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "paint_schedule.item.drawdown", entityType: "OpsScheduleItem", entityId: itemId, before: { requiresDrawdown: before.requiresDrawdown, sampleQuantity: before.sampleQuantity }, after: { requiresDrawdown: after.requiresDrawdown, sampleQuantity: after.sampleQuantity }, result: "SUCCESS" });
    await refreshSchedule(tx, actor, item.scheduleId);
    return after;
  });
}

/** Problems that block approval (empty = can approve). Conventional rules only. */
export function approvalBlockers(items: OpsScheduleItem[]) {
  const problems: string[] = [];
  const pending = items.filter((i) => i.status === "PENDING_REVIEW");
  if (pending.length) problems.push(`${pending.length} entr${pending.length === 1 ? "y is" : "ies are"} still waiting for review (accept or reject each).`);
  const accepted = items.filter((i) => i.status === "ACCEPTED");
  if (!accepted.length) problems.push("No entry has been accepted.");
  for (const i of accepted) {
    const label = i.reference || i.colourName || i.product || "entry";
    if (i.flags.includes("MISSING_MANUFACTURER")) problems.push(`${label}: the manufacturer is missing. Enter it from the documents or ask for clarification.`);
    if (i.flags.includes("MISSING_COLOUR")) problems.push(`${label}: the colour name or code is missing.`);
    const blocking = i.flags.filter((f) => BLOCKING_FLAGS.includes(f));
    if (blocking.length && !i.resolutionNote) problems.push(`${label}: ${blocking.map((f) => FLAG_LABEL[f]).join("; ")}. Record how this was clarified.`);
  }
  return problems;
}

export async function approveSchedule(actor: Actor, projectId: string, input: { expectedVersion: number; note?: string }) {
  await msGuard(actor, SCHEDULE_PERMS, "paint_schedule.approve", projectId);
  return db.$transaction(async (tx) => {
    const s = await tx.opsPaintSchedule.findUnique({ where: { projectId } });
    if (!s) throw notFound("Paint schedule");
    await refreshSchedule(tx, actor, s.id);
    const schedule = await tx.opsPaintSchedule.findUniqueOrThrow({ where: { id: s.id } });
    if (schedule.version !== Number(input.expectedVersion)) throw conflict("The schedule changed while you were reviewing it. Reload and review again.");
    const items = await tx.opsScheduleItem.findMany({ where: { scheduleId: s.id } });
    const problems = approvalBlockers(items);
    if (problems.length) throw rule(`The schedule cannot be approved yet: ${problems.join(" ")}`);
    const sources = await tx.opsSourceDocument.findMany({ where: { projectId, removedAt: null } });
    const { hash, snapshot } = approvalFingerprint(items, sources);
    const active = await tx.opsScheduleApproval.findFirst({ where: { scheduleId: s.id, supersededAt: null } });
    if (active?.hash === hash) throw conflict("This exact schedule is already approved.");
    if (active) await tx.opsScheduleApproval.update({ where: { id: active.id }, data: { supersededAt: new Date(), supersededReason: "Replaced by a new approval." } });
    const approval = await tx.opsScheduleApproval.create({ data: { scheduleId: s.id, hash, snapshot: snapshot as Prisma.InputJsonValue, approvedById: actor.userId! } });
    await tx.opsPaintSchedule.update({ where: { id: s.id }, data: { status: "APPROVED", version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "ops", action: "paint_schedule.approve", entityType: "OpsPaintSchedule", entityId: s.id, after: { approvalId: approval.id, hash, items: snapshot.items.length, sources: snapshot.sources }, reason: input.note, result: "SUCCESS" });
    return approval;
  });
}

/** Internal: used by extraction to insert AI proposals inside its own transaction. */
export { ensureSchedule as _ensureSchedule, refreshSchedule as _refreshSchedule, approvalFingerprint as _approvalFingerprint };

/** Projects the actor can see, with their paint schedule state (for the "Project Paint Schedules" list). */
export async function listSchedules(actor: Actor) {
  await msGuard(actor, READ_PERMS, "paint_schedule.list");
  const { visibleProjectIds } = await import("./access");
  const ids = await visibleProjectIds(actor);
  const projects = await db.opsProject.findMany({
    where: { ...(ids === "all" ? {} : { id: { in: ids } }), status: { not: "CANCELLED" } },
    select: { id: true, code: true, name: true, status: true, companyReference: true, paintSchedule: { select: { status: true, updatedAt: true, items: { select: { status: true, flags: true } }, approvals: { where: { supersededAt: null }, select: { approvedAt: true } } } }, _count: { select: { sourceDocs: { where: { removedAt: null } } } } },
    orderBy: { name: "asc" },
    take: 500,
  });
  return projects.map((p) => {
    const items = p.paintSchedule?.items ?? [];
    return {
      id: p.id, code: p.code, name: p.name, reference: p.companyReference, status: p.paintSchedule?.status ?? null,
      sources: p._count.sourceDocs, pending: items.filter((i) => i.status === "PENDING_REVIEW").length, accepted: items.filter((i) => i.status === "ACCEPTED").length,
      issues: items.filter((i) => i.status !== "REJECTED" && i.flags.some((f) => BLOCKING_FLAGS.includes(f))).length, approvedAt: p.paintSchedule?.approvals[0]?.approvedAt ?? null,
    };
  });
}

/** Preview data for the review screen: PDFs/images are shown by the file route; plain text is returned here. */
export async function sourcePreview(actor: Actor, sourceId: string) {
  const src = await db.opsSourceDocument.findUnique({ where: { id: sourceId } });
  if (!src) throw notFound("Source document");
  await msGuard(actor, READ_PERMS, "paint_schedule.source.preview", src.projectId);
  if (src.mimeType !== "text/plain") return { source: src, text: null as string | null };
  const { readFileBytes } = await import("@/modules/platform/files/service");
  const { bytes } = await readFileBytes(src.fileId);
  return { source: src, text: bytes.toString("utf8").slice(0, 200_000) };
}
