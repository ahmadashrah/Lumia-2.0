import { z } from "zod";
import type { OpsMaterialDocType, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import { parseCsv } from "@/lib/csv";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { can, isCeo } from "@/modules/platform/permissions/check";
import { getFileMeta, storeFile } from "@/modules/platform/files/service";
import { hasProjectAccess, visibleProjectIds } from "./access";
import { LIBRARY_READ, assertMaterialsEnabled, msGuard } from "./materials-access";

/**
 * Material library (Materials & Submittals, Phase 1). Company-wide and fully manual: no AI and no external
 * communication is involved in creating, revising or associating materials. Manufacturer instructions are stored
 * exactly as uploaded and are never generated or rewritten.
 */

export const DOC_TYPES = ["TDS", "SDS", "APPLICATION", "INSTALLATION", "CERTIFICATION", "SUBMITTAL", "OTHER"] as const;
export const DOC_TYPE_LABEL: Record<OpsMaterialDocType, string> = {
  TDS: "Technical data sheet (TDS)",
  SDS: "Safety data sheet (SDS)",
  APPLICATION: "Application instructions / guide",
  INSTALLATION: "Installation instructions",
  CERTIFICATION: "Product certification",
  SUBMITTAL: "Submittal document",
  OTHER: "Other",
};
const MAX_FILES = 50;

export function normalizeName(s: string) {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}
function normCode(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

const optText = (max: number) => z.string().trim().max(max).optional().transform((s) => s || null);
const finishes = z
  .union([z.array(z.string()), z.string()])
  .optional()
  .transform((v) => {
    const list = Array.isArray(v) ? v : (v ?? "").split(/[;,\n]/);
    return [...new Set(list.map((x) => x.trim()).filter(Boolean))].slice(0, 30).map((x) => x.slice(0, 60));
  });

const materialInput = z.object({
  manufacturerId: z.string().optional().transform((s) => s || null),
  manufacturerName: optText(120),
  productName: z.string().trim().min(1, "Product name is required.").max(200),
  productCode: optText(80),
  category: z.string().trim().min(1, "Category is required.").max(80),
  description: optText(4000),
  finishes,
  notes: optText(4000),
});
export type MaterialInput = z.input<typeof materialInput>;

// ── Manufacturers ──

export async function listManufacturers(actor: Actor, opts: { includeArchived?: boolean } = {}) {
  await msGuard(actor, LIBRARY_READ, "material.manufacturer.list");
  return db.opsManufacturer.findMany({
    where: opts.includeArchived ? {} : { archivedAt: null },
    orderBy: { name: "asc" },
    include: { _count: { select: { materials: { where: { archivedAt: null } } } } },
  });
}

async function findOrCreateManufacturer(tx: Prisma.TransactionClient, actor: Actor, name: string) {
  const normalized = normalizeName(name);
  if (!normalized) throw validation("Manufacturer is required.");
  const existing = await tx.opsManufacturer.findUnique({ where: { normalized } });
  if (existing) {
    if (existing.archivedAt) throw rule(`Manufacturer "${existing.name}" is archived. Restore it first.`);
    return existing;
  }
  const m = await tx.opsManufacturer.create({ data: { name: name.trim().replace(/\s+/g, " "), normalized, createdById: actor.userId! } });
  await recordAudit(tx, actor, { module: "ops", action: "material.manufacturer.create", entityType: "OpsManufacturer", entityId: m.id, after: m, result: "SUCCESS" });
  return m;
}

export async function createManufacturer(actor: Actor, input: { name: string; website?: string; notes?: string }) {
  await msGuard(actor, "ops.materials.manage", "material.manufacturer.create");
  const data = z.object({ name: z.string().trim().min(1).max(120), website: optText(300), notes: optText(2000) }).parse(input);
  return db.$transaction(async (tx) => {
    if (await tx.opsManufacturer.findUnique({ where: { normalized: normalizeName(data.name) } })) throw conflict("This manufacturer already exists.");
    const m = await findOrCreateManufacturer(tx, actor, data.name);
    if (data.website || data.notes) return tx.opsManufacturer.update({ where: { id: m.id }, data: { website: data.website, notes: data.notes } });
    return m;
  });
}

export async function updateManufacturer(actor: Actor, id: string, input: { name: string; website?: string; notes?: string }) {
  await msGuard(actor, "ops.materials.manage", "material.manufacturer.update");
  const data = z.object({ name: z.string().trim().min(1).max(120), website: optText(300), notes: optText(2000) }).parse(input);
  return db.$transaction(async (tx) => {
    const before = await tx.opsManufacturer.findUnique({ where: { id } });
    if (!before) throw notFound("Manufacturer");
    const normalized = normalizeName(data.name);
    const clash = await tx.opsManufacturer.findUnique({ where: { normalized } });
    if (clash && clash.id !== id) throw conflict("Another manufacturer already has this name.");
    const m = await tx.opsManufacturer.update({ where: { id }, data: { name: data.name.replace(/\s+/g, " "), normalized, website: data.website, notes: data.notes } });
    await recordAudit(tx, actor, { module: "ops", action: "material.manufacturer.update", entityType: "OpsManufacturer", entityId: id, before, after: m, result: "SUCCESS" });
    return m;
  });
}

export async function setManufacturerArchived(actor: Actor, id: string, archived: boolean, reason: string) {
  await msGuard(actor, "ops.materials.manage", archived ? "material.manufacturer.archive" : "material.manufacturer.restore");
  if (!reason?.trim()) throw validation("A reason is required.");
  return db.$transaction(async (tx) => {
    const before = await tx.opsManufacturer.findUnique({ where: { id } });
    if (!before) throw notFound("Manufacturer");
    const m = await tx.opsManufacturer.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await recordAudit(tx, actor, { module: "ops", action: archived ? "material.manufacturer.archive" : "material.manufacturer.restore", entityType: "OpsManufacturer", entityId: id, before, after: m, reason, result: "SUCCESS" });
    return m;
  });
}

// ── Materials ──

export interface MaterialFilter {
  q?: string;
  manufacturerId?: string;
  category?: string;
  status?: "active" | "archived" | "all";
}

export async function listMaterials(actor: Actor, f: MaterialFilter = {}) {
  await msGuard(actor, LIBRARY_READ, "material.list");
  const q = f.q?.trim().slice(0, 100);
  const where: Prisma.OpsMaterialWhereInput = {
    ...(f.status === "archived" ? { archivedAt: { not: null } } : f.status === "all" ? {} : { archivedAt: null }),
    ...(f.manufacturerId ? { manufacturerId: f.manufacturerId } : {}),
    ...(f.category ? { category: { equals: f.category, mode: "insensitive" } } : {}),
    ...(q
      ? {
          OR: [
            { productName: { contains: q, mode: "insensitive" } },
            { productCode: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
            { category: { contains: q, mode: "insensitive" } },
            { manufacturer: { name: { contains: q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  return db.opsMaterial.findMany({
    where,
    include: {
      manufacturer: true,
      documents: { where: { archivedAt: null }, select: { type: true, _count: { select: { revisions: true } } } },
      _count: { select: { projectLinks: { where: { removedAt: null } } } },
    },
    orderBy: [{ manufacturer: { name: "asc" } }, { productName: "asc" }],
    take: 500,
  });
}

export async function listCategories(actor: Actor) {
  await msGuard(actor, LIBRARY_READ, "material.list");
  const rows = await db.opsMaterial.findMany({ where: { archivedAt: null }, select: { category: true }, distinct: ["category"], orderBy: { category: "asc" } });
  return rows.map((r) => r.category);
}

export async function getMaterial(actor: Actor, id: string) {
  await msGuard(actor, LIBRARY_READ, "material.read");
  const m = await db.opsMaterial.findUnique({
    where: { id },
    include: {
      manufacturer: true,
      documents: { include: { revisions: { orderBy: { revision: "desc" } } }, orderBy: [{ type: "asc" }, { title: "asc" }] },
      projectLinks: { include: { project: { select: { id: true, code: true, name: true } } }, orderBy: { approvedAt: "desc" } },
    },
  });
  if (!m) throw notFound("Material");
  const visible = await visibleProjectIds(actor);
  const fileIds = m.documents.flatMap((d) => d.revisions.map((r) => r.fileId));
  const metas = await Promise.all(fileIds.map((fid) => getFileMeta(fid)));
  const fileMap = new Map(metas.filter(Boolean).map((x) => [x!.id, x!]));
  return {
    ...m,
    documents: m.documents.map((d) => ({ ...d, revisions: d.revisions.map((r) => ({ ...r, file: fileMap.get(r.fileId) ?? null })) })),
    projectLinks: m.projectLinks.filter((l) => visible === "all" || visible.includes(l.projectId)),
  };
}

async function assertNoDuplicate(tx: Prisma.TransactionClient, manufacturerId: string, productName: string, productCode: string | null, exceptId?: string) {
  const same = await tx.opsMaterial.findMany({ where: { manufacturerId, archivedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { productName: true, productCode: true } });
  const dup = same.find((s) => (productCode && s.productCode && normCode(s.productCode) === normCode(productCode)) || (normalizeName(s.productName) === normalizeName(productName) && normCode(s.productCode ?? "") === normCode(productCode ?? "")));
  if (dup) throw conflict(`This manufacturer already has "${dup.productName}"${dup.productCode ? ` (${dup.productCode})` : ""} in the library.`);
}

export async function createMaterial(actor: Actor, input: MaterialInput) {
  await msGuard(actor, "ops.materials.manage", "material.create");
  const data = materialInput.parse(input);
  if (!data.manufacturerId && !data.manufacturerName) throw validation("Choose a manufacturer or enter a new one.", { manufacturerName: "Required" });
  return db.$transaction(async (tx) => {
    let manufacturerId = data.manufacturerId;
    if (manufacturerId) {
      const mf = await tx.opsManufacturer.findUnique({ where: { id: manufacturerId } });
      if (!mf) throw validation("Unknown manufacturer.");
      if (mf.archivedAt) throw rule(`Manufacturer "${mf.name}" is archived. Restore it first.`);
    } else manufacturerId = (await findOrCreateManufacturer(tx, actor, data.manufacturerName!)).id;
    await assertNoDuplicate(tx, manufacturerId, data.productName, data.productCode);
    const m = await tx.opsMaterial.create({
      data: { manufacturerId, productName: data.productName, productCode: data.productCode, category: data.category, description: data.description, finishes: data.finishes, notes: data.notes, createdById: actor.userId! },
    });
    await recordAudit(tx, actor, { module: "ops", action: "material.create", entityType: "OpsMaterial", entityId: m.id, after: m, result: "SUCCESS" });
    return m;
  });
}

export async function updateMaterial(actor: Actor, id: string, input: MaterialInput & { expectedVersion: number }) {
  await msGuard(actor, "ops.materials.manage", "material.update");
  const data = materialInput.parse(input);
  return db.$transaction(async (tx) => {
    const before = await tx.opsMaterial.findUnique({ where: { id } });
    if (!before) throw notFound("Material");
    if (before.version !== Number(input.expectedVersion)) throw conflict("This material was changed by someone else. Reload and try again.");
    let manufacturerId = data.manufacturerId ?? before.manufacturerId;
    if (!data.manufacturerId && data.manufacturerName) manufacturerId = (await findOrCreateManufacturer(tx, actor, data.manufacturerName)).id;
    await assertNoDuplicate(tx, manufacturerId, data.productName, data.productCode, id);
    const m = await tx.opsMaterial.update({
      where: { id },
      data: { manufacturerId, productName: data.productName, productCode: data.productCode, category: data.category, description: data.description, finishes: data.finishes, notes: data.notes, version: { increment: 1 } },
    });
    await recordAudit(tx, actor, { module: "ops", action: "material.update", entityType: "OpsMaterial", entityId: id, before, after: m, result: "SUCCESS" });
    return m;
  });
}

export async function setMaterialArchived(actor: Actor, id: string, archived: boolean, reason: string) {
  const action = archived ? "material.archive" : "material.restore";
  await msGuard(actor, "ops.materials.manage", action);
  if (!reason?.trim()) throw validation("A reason is required.");
  return db.$transaction(async (tx) => {
    const before = await tx.opsMaterial.findUnique({ where: { id }, include: { manufacturer: true } });
    if (!before) throw notFound("Material");
    if (!archived && before.manufacturer.archivedAt) throw rule("Restore the manufacturer first.");
    if (!archived) await assertNoDuplicate(tx, before.manufacturerId, before.productName, before.productCode, id);
    const m = await tx.opsMaterial.update({ where: { id }, data: { archivedAt: archived ? new Date() : null, archiveReason: archived ? reason.trim() : null, version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "ops", action, entityType: "OpsMaterial", entityId: id, before, after: m, reason, result: "SUCCESS" });
    return m;
  });
}

// ── Documents (TDS, SDS, guides, certifications…) ──

export interface UploadResult {
  filename: string;
  status: "created" | "revised" | "skipped" | "failed";
  message?: string;
  documentId?: string;
  revision?: number;
  materialId?: string;
}

function titleFromFilename(name: string) {
  return name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_]+/g, " ").trim().slice(0, 200) || "Document";
}

/** Store one uploaded file as a new document or as a new revision of the document with the same type + title. */
async function storeMaterialDoc(actor: Actor, materialId: string, type: OpsMaterialDocType, title: string, file: { bytes: Buffer; filename: string }, meta: { label?: string | null; notes?: string | null }): Promise<UploadResult> {
  const stored = await storeFile(actor, { bytes: file.bytes, filename: file.filename, ownerModule: "ops" });
  return db.$transaction(async (tx) => {
    let doc = await tx.opsMaterialDocument.findUnique({ where: { materialId_type_title: { materialId, type, title } } });
    const isNew = !doc;
    if (!doc) {
      doc = await tx.opsMaterialDocument.create({ data: { materialId, type, title, createdById: actor.userId! } });
    } else if (doc.archivedAt) {
      doc = await tx.opsMaterialDocument.update({ where: { id: doc.id }, data: { archivedAt: null } });
    }
    const last = await tx.opsMaterialDocRevision.findFirst({ where: { documentId: doc.id }, orderBy: { revision: "desc" } });
    if (last && last.sha256 === stored.sha256) {
      await recordAudit(tx, actor, { module: "ops", action: "material.document.upload", entityType: "OpsMaterialDocument", entityId: doc.id, after: { filename: file.filename, sha256: stored.sha256 }, reason: "identical to the current revision", result: "FAILURE" });
      return { filename: file.filename, status: "skipped" as const, message: `Identical to the current revision ${last.revision}.`, documentId: doc.id, revision: last.revision, materialId };
    }
    const rev = await tx.opsMaterialDocRevision.create({
      data: { documentId: doc.id, revision: (last?.revision ?? 0) + 1, fileId: stored.id, sha256: stored.sha256, label: meta.label || null, notes: meta.notes || null, uploadedById: actor.userId! },
    });
    await recordAudit(tx, actor, {
      module: "ops",
      action: isNew ? "material.document.create" : "material.document.revise",
      entityType: "OpsMaterialDocument",
      entityId: doc.id,
      before: last ? { revision: last.revision, fileId: last.fileId, sha256: last.sha256 } : undefined,
      after: { materialId, type, title, revision: rev.revision, fileId: stored.id, sha256: stored.sha256, filename: file.filename, label: rev.label },
      result: "SUCCESS",
    });
    return { filename: file.filename, status: isNew ? ("created" as const) : ("revised" as const), documentId: doc.id, revision: rev.revision, materialId };
  });
}

/**
 * "Upload Data Sheets": several files for one material. A file whose title matches an existing document of the same
 * type becomes its next revision — the earlier revision is kept, never replaced in place.
 */
export async function uploadMaterialDocuments(actor: Actor, materialId: string, input: { type: string; title?: string; label?: string; notes?: string; files: { bytes: Buffer; filename: string }[] }) {
  await msGuard(actor, "ops.materials.manage", "material.document.upload");
  const data = z.object({ type: z.enum(DOC_TYPES), title: optText(200), label: optText(40), notes: optText(1000) }).parse(input);
  const files = input.files.filter((f) => f.bytes.length > 0 || f.filename);
  if (!files.length) throw validation("Choose at least one file.");
  if (files.length > MAX_FILES) throw validation(`Upload at most ${MAX_FILES} files at a time.`);
  if (data.title && files.length > 1) throw validation("A custom title can only be used with a single file.");
  const m = await db.opsMaterial.findUnique({ where: { id: materialId } });
  if (!m) throw notFound("Material");
  if (m.archivedAt) throw rule("Restore this material before uploading documents.");
  const results: UploadResult[] = [];
  for (const f of files) {
    try {
      results.push(await storeMaterialDoc(actor, materialId, data.type, data.title ?? titleFromFilename(f.filename), f, data));
    } catch (e) {
      results.push({ filename: f.filename, status: "failed", message: (e as Error).message });
    }
  }
  return results;
}

/**
 * Bulk data-sheet upload across materials. Each file is matched to a material by the product code at the start of its
 * name ("SW6000 - Interior TDS.pdf", "B-101__SDS.pdf"). Files that match no active material, or more than one,
 * are not stored and are reported back — nothing is guessed.
 */
export async function bulkUploadDocuments(actor: Actor, input: { type: string; label?: string; files: { bytes: Buffer; filename: string }[] }) {
  await msGuard(actor, "ops.materials.manage", "material.document.bulk_upload");
  const data = z.object({ type: z.enum(DOC_TYPES), label: optText(40) }).parse(input);
  if (!input.files.length) throw validation("Choose at least one file.");
  if (input.files.length > MAX_FILES) throw validation(`Upload at most ${MAX_FILES} files at a time.`);
  const active = await db.opsMaterial.findMany({ where: { archivedAt: null, productCode: { not: null } }, select: { id: true, productCode: true } });
  const results: UploadResult[] = [];
  for (const f of input.files) {
    const stem = f.filename.replace(/\.[a-z0-9]{1,5}$/i, "");
    const parts = stem.split(/__| - /);
    const prefix = normCode(parts[0] ?? "");
    const matches = prefix ? active.filter((a) => normCode(a.productCode!) === prefix) : [];
    if (matches.length !== 1) {
      results.push({ filename: f.filename, status: "failed", message: matches.length ? "Product code matches more than one material." : "No active material has the product code at the start of this file name." });
      continue;
    }
    const title = parts.length > 1 ? titleFromFilename(parts.slice(1).join(" - ")) : titleFromFilename(f.filename);
    try {
      results.push(await storeMaterialDoc(actor, matches[0].id, data.type, title, f, { label: data.label }));
    } catch (e) {
      results.push({ filename: f.filename, status: "failed", message: (e as Error).message, materialId: matches[0].id });
    }
  }
  await recordAudit(db, actor, { module: "ops", action: "material.document.bulk_upload", entityType: "OpsMaterial", after: { type: data.type, results: results.map((r) => ({ filename: r.filename, status: r.status, materialId: r.materialId })) }, result: "SUCCESS" });
  return results;
}

export async function setMaterialDocumentArchived(actor: Actor, documentId: string, archived: boolean, reason: string) {
  const action = archived ? "material.document.archive" : "material.document.restore";
  await msGuard(actor, "ops.materials.manage", action);
  if (!reason?.trim()) throw validation("A reason is required.");
  return db.$transaction(async (tx) => {
    const before = await tx.opsMaterialDocument.findUnique({ where: { id: documentId } });
    if (!before) throw notFound("Document");
    const d = await tx.opsMaterialDocument.update({ where: { id: documentId }, data: { archivedAt: archived ? new Date() : null } });
    await recordAudit(tx, actor, { module: "ops", action, entityType: "OpsMaterialDocument", entityId: documentId, before, after: d, reason, result: "SUCCESS" });
    return d;
  });
}

// ── Bulk material import (CSV) ──

export const IMPORT_COLUMNS = ["manufacturer", "product_name", "product_code", "category", "description", "finishes", "notes"] as const;

export interface ImportRowResult {
  line: number;
  status: "created" | "skipped" | "failed";
  message?: string;
  materialId?: string;
}

/** CSV columns: manufacturer, product_name, product_code, category, description, finishes (separated by ;), notes. */
export async function importMaterialsCsv(actor: Actor, csvText: string) {
  await msGuard(actor, "ops.materials.manage", "material.import");
  const rows = parseCsv(csvText);
  if (rows.length < 2) throw validation("The file needs a header row and at least one material.");
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const idx = (c: string) => header.indexOf(c);
  for (const req of ["manufacturer", "product_name", "category"]) if (idx(req) < 0) throw validation(`Missing column "${req}". Expected: ${IMPORT_COLUMNS.join(", ")}.`);
  if (rows.length - 1 > 1000) throw validation("Import at most 1000 materials at a time.");
  const results: ImportRowResult[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const get = (c: string) => (idx(c) >= 0 ? (r[idx(c)] ?? "").trim() : "");
    const parsed = materialInput.safeParse({ manufacturerName: get("manufacturer"), productName: get("product_name"), productCode: get("product_code"), category: get("category"), description: get("description"), finishes: get("finishes"), notes: get("notes") });
    if (!parsed.success || !parsed.data.manufacturerName) {
      results.push({ line: i + 1, status: "failed", message: parsed.success ? "Manufacturer is required." : parsed.error.issues.map((x) => x.message).join("; ") });
      continue;
    }
    const d = parsed.data;
    try {
      const m = await db.$transaction(async (tx) => {
        const mf = await findOrCreateManufacturer(tx, actor, d.manufacturerName!);
        await assertNoDuplicate(tx, mf.id, d.productName, d.productCode);
        const created = await tx.opsMaterial.create({ data: { manufacturerId: mf.id, productName: d.productName, productCode: d.productCode, category: d.category, description: d.description, finishes: d.finishes, notes: d.notes, createdById: actor.userId! } });
        await recordAudit(tx, actor, { module: "ops", action: "material.create", entityType: "OpsMaterial", entityId: created.id, after: created, reason: `CSV import line ${i + 1}`, result: "SUCCESS" });
        return created;
      });
      results.push({ line: i + 1, status: "created", materialId: m.id });
    } catch (e) {
      const msg = (e as Error).message;
      results.push({ line: i + 1, status: /already has/.test(msg) ? "skipped" : "failed", message: msg });
    }
  }
  await recordAudit(db, actor, { module: "ops", action: "material.import", entityType: "OpsMaterial", after: { rows: rows.length - 1, created: results.filter((x) => x.status === "created").length, skipped: results.filter((x) => x.status === "skipped").length, failed: results.filter((x) => x.status === "failed").length }, result: "SUCCESS" });
  return results;
}

// ── Project associations ──

export async function linkMaterialToProject(actor: Actor, projectId: string, materialId: string, notes?: string) {
  await msGuard(actor, "ops.materials.manage", "material.project.link", projectId);
  return db.$transaction(async (tx) => {
    const m = await tx.opsMaterial.findUnique({ where: { id: materialId } });
    if (!m) throw notFound("Material");
    if (m.archivedAt) throw rule("Archived materials cannot be associated with projects.");
    const existing = await tx.opsProjectMaterial.findUnique({ where: { projectId_materialId: { projectId, materialId } } });
    if (existing && !existing.removedAt) throw conflict("This material is already associated with the project.");
    const link = existing
      ? await tx.opsProjectMaterial.update({ where: { id: existing.id }, data: { removedAt: null, removedById: null, approvedById: actor.userId!, approvedAt: new Date(), notes: notes?.trim() || null } })
      : await tx.opsProjectMaterial.create({ data: { projectId, materialId, approvedById: actor.userId!, notes: notes?.trim() || null } });
    await recordAudit(tx, actor, { module: "ops", action: "material.project.link", entityType: "OpsProjectMaterial", entityId: link.id, after: link, result: "SUCCESS" });
    return link;
  });
}

export async function unlinkMaterialFromProject(actor: Actor, projectId: string, materialId: string, reason: string) {
  await msGuard(actor, "ops.materials.manage", "material.project.unlink", projectId);
  if (!reason?.trim()) throw validation("A reason is required.");
  return db.$transaction(async (tx) => {
    const link = await tx.opsProjectMaterial.findUnique({ where: { projectId_materialId: { projectId, materialId } } });
    if (!link || link.removedAt) throw notFound("Association");
    const after = await tx.opsProjectMaterial.update({ where: { id: link.id }, data: { removedAt: new Date(), removedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "material.project.unlink", entityType: "OpsProjectMaterial", entityId: link.id, before: link, after, reason, result: "SUCCESS" });
    return after;
  });
}

/**
 * Materials approved for a project. Field employees (ops.field.use) on an assigned project see only active materials
 * and the current revision of active documents; library readers also see the full revision history.
 */
export async function listProjectMaterials(actor: Actor, projectId: string) {
  await msGuard(actor, [...LIBRARY_READ, "ops.field.use", "ops.projects.manage", "ops.paint_schedules.manage", "ops.drawdowns.manage"], "material.project.list", projectId);
  const full = isCeo(actor) || LIBRARY_READ.some((p) => can(actor, p));
  const links = await db.opsProjectMaterial.findMany({
    where: { projectId, removedAt: null, ...(full ? {} : { material: { archivedAt: null } }) },
    include: {
      material: {
        include: {
          manufacturer: true,
          documents: { where: full ? {} : { archivedAt: null }, include: { revisions: { orderBy: { revision: "desc" }, ...(full ? {} : { take: 1 }) } }, orderBy: [{ type: "asc" }, { title: "asc" }] },
        },
      },
    },
    orderBy: { approvedAt: "asc" },
  });
  const fileIds = links.flatMap((l) => l.material.documents.flatMap((d) => d.revisions.map((r) => r.fileId)));
  const metas = await Promise.all(fileIds.map((fid) => getFileMeta(fid)));
  const fileMap = new Map(metas.filter(Boolean).map((x) => [x!.id, { id: x!.id, originalName: x!.originalName, mimeType: x!.mimeType, sizeBytes: x!.sizeBytes }]));
  return links.map((l) => ({
    linkId: l.id,
    approvedAt: l.approvedAt,
    notes: l.notes,
    material: {
      id: l.material.id,
      productName: l.material.productName,
      productCode: l.material.productCode,
      category: l.material.category,
      description: l.material.description,
      finishes: l.material.finishes,
      archived: !!l.material.archivedAt,
      manufacturer: l.material.manufacturer.name,
      documents: l.material.documents.map((d) => ({ id: d.id, type: d.type, title: d.title, archived: !!d.archivedAt, revisions: d.revisions.map((r) => ({ id: r.id, revision: r.revision, label: r.label, uploadedAt: r.uploadedAt, fileId: r.fileId, file: fileMap.get(r.fileId) ?? null })) })),
    },
  }));
}

/** File-access resolver part: may the actor open this material document revision? null = not a material file. */
export async function canAccessMaterialFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const rev = await db.opsMaterialDocRevision.findFirst({ where: { fileId }, include: { document: { include: { material: { include: { projectLinks: { where: { removedAt: null }, select: { projectId: true } } } } } } } });
  if (!rev) return null;
  if (!(await msEnabledQuiet())) return false;
  if (LIBRARY_READ.some((p) => can(actor, p))) return true;
  if (!can(actor, "ops.field.use") && !can(actor, "ops.projects.manage")) return false;
  // Field access: current revision of an active document of an active material approved for an accessible project.
  const doc = rev.document;
  if (doc.archivedAt || doc.material.archivedAt) return false;
  const latest = await db.opsMaterialDocRevision.findFirst({ where: { documentId: doc.id }, orderBy: { revision: "desc" }, select: { id: true } });
  if (latest?.id !== rev.id) return false;
  for (const l of doc.material.projectLinks) if (await hasProjectAccess(actor, l.projectId)) return true;
  return false;
}

async function msEnabledQuiet() {
  try {
    await assertMaterialsEnabled();
    return true;
  } catch {
    return false;
  }
}
