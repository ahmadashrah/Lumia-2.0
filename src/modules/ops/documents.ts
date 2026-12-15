import { z } from "zod";
import type { OpsDocCategory } from "@prisma/client";
import { db } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { storeFile, getFileMeta } from "@/modules/platform/files/service";
import { opsGuard, MANAGEMENT_PERMS } from "./access";

const CATEGORIES = ["DRAWING", "SPECIFICATION", "ADDENDUM", "PAINT_SCHEDULE", "SAFETY", "OTHER"] as const;

export async function listDocuments(actor: Actor, projectId: string, category?: OpsDocCategory) {
  await opsGuard(actor, [...MANAGEMENT_PERMS, "ops.field.use"], "document.list", projectId);
  const docs = await db.opsDocument.findMany({
    where: { projectId, archived: false, ...(category ? { category } : {}) },
    include: { revisions: { orderBy: { revision: "desc" } } },
    orderBy: [{ category: "asc" }, { title: "asc" }],
  });
  const files = await Promise.all(docs.flatMap((d) => d.revisions.map((r) => getFileMeta(r.fileId))));
  const fileMap = new Map(files.filter(Boolean).map((f) => [f!.id, f!]));
  return docs.map((d) => ({ ...d, revisions: d.revisions.map((r) => ({ ...r, file: fileMap.get(r.fileId) ?? null })) }));
}

export async function createDocument(actor: Actor, projectId: string, input: { title: string; category: string; siteId?: string; label?: string; notes?: string; file: { bytes: Buffer; filename: string } }) {
  await opsGuard(actor, "ops.projects.manage", "document.create", projectId);
  const data = z.object({ title: z.string().trim().min(1).max(200), category: z.enum(CATEGORIES), siteId: z.string().optional(), label: z.string().trim().max(40).optional(), notes: z.string().trim().max(1000).optional() }).parse(input);
  if (data.siteId) {
    const site = await db.opsSite.findFirst({ where: { id: data.siteId, projectId } });
    if (!site) throw validation("Site does not belong to this project.");
  }
  const file = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "ops" });
  return db.$transaction(async (tx) => {
    const doc = await tx.opsDocument.create({ data: { projectId, siteId: data.siteId || null, category: data.category, title: data.title, createdById: actor.userId! } });
    const rev = await tx.opsDocumentRevision.create({ data: { documentId: doc.id, revision: 1, label: data.label || null, notes: data.notes || null, fileId: file.id, uploadedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "document.create", entityType: "OpsDocument", entityId: doc.id, after: { ...doc, revision: rev }, result: "SUCCESS" });
    return doc;
  });
}

/** New revisions never overwrite earlier ones; the latest revision is the current one. */
export async function addDocumentRevision(actor: Actor, documentId: string, input: { label?: string; notes?: string; file: { bytes: Buffer; filename: string } }) {
  const doc = await db.opsDocument.findUnique({ where: { id: documentId } });
  if (!doc) throw notFound("Document");
  await opsGuard(actor, "ops.projects.manage", "document.revise", doc.projectId);
  const file = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "ops" });
  return db.$transaction(async (tx) => {
    const last = await tx.opsDocumentRevision.findFirst({ where: { documentId }, orderBy: { revision: "desc" } });
    const rev = await tx.opsDocumentRevision.create({ data: { documentId, revision: (last?.revision ?? 0) + 1, label: input.label?.trim() || null, notes: input.notes?.trim() || null, fileId: file.id, uploadedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "document.revise", entityType: "OpsDocument", entityId: documentId, after: rev, result: "SUCCESS" });
    return rev;
  });
}

export async function archiveDocument(actor: Actor, documentId: string, reason: string) {
  const doc = await db.opsDocument.findUnique({ where: { id: documentId } });
  if (!doc) throw notFound("Document");
  await opsGuard(actor, "ops.projects.manage", "document.archive", doc.projectId);
  if (!reason?.trim()) throw validation("A reason is required.");
  await db.$transaction(async (tx) => {
    await tx.opsDocument.update({ where: { id: documentId }, data: { archived: true } });
    await recordAudit(tx, actor, { module: "ops", action: "document.archive", entityType: "OpsDocument", entityId: documentId, reason, result: "SUCCESS" });
  });
}

// ── Paint schedule ──
const paintInput = z.object({
  siteId: z.string().optional().transform((s) => s || null),
  location: z.string().trim().min(1).max(200),
  surface: z.string().trim().max(200).optional().transform((s) => s || null),
  manufacturer: z.string().trim().max(120).optional().transform((s) => s || null),
  product: z.string().trim().min(1).max(200),
  colourName: z.string().trim().max(120).optional().transform((s) => s || null),
  colourCode: z.string().trim().max(60).optional().transform((s) => s || null),
  finish: z.string().trim().max(60).optional().transform((s) => s || null),
  coats: z.coerce.number().int().min(1).max(10).optional().or(z.literal("").transform(() => undefined)),
  notes: z.string().trim().max(1000).optional().transform((s) => s || null),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
});

export async function listPaintItems(actor: Actor, projectId: string) {
  await opsGuard(actor, [...MANAGEMENT_PERMS, "ops.field.use"], "paint.list", projectId);
  return db.opsPaintItem.findMany({ where: { projectId, archived: false }, orderBy: [{ sortOrder: "asc" }, { location: "asc" }] });
}

export async function upsertPaintItem(actor: Actor, projectId: string, itemId: string | null, input: z.input<typeof paintInput>) {
  await opsGuard(actor, "ops.projects.manage", itemId ? "paint.update" : "paint.create", projectId);
  const data = paintInput.parse(input);
  if (data.siteId && !(await db.opsSite.findFirst({ where: { id: data.siteId, projectId } }))) throw validation("Site does not belong to this project.");
  return db.$transaction(async (tx) => {
    if (itemId) {
      const before = await tx.opsPaintItem.findFirst({ where: { id: itemId, projectId } });
      if (!before) throw notFound("Paint item");
      const it = await tx.opsPaintItem.update({ where: { id: itemId }, data: { ...data, coats: data.coats ?? null } });
      await recordAudit(tx, actor, { module: "ops", action: "paint.update", entityType: "OpsPaintItem", entityId: itemId, before, after: it, result: "SUCCESS" });
      return it;
    }
    const it = await tx.opsPaintItem.create({ data: { ...data, coats: data.coats ?? null, projectId } });
    await recordAudit(tx, actor, { module: "ops", action: "paint.create", entityType: "OpsPaintItem", entityId: it.id, after: it, result: "SUCCESS" });
    return it;
  });
}

export async function archivePaintItem(actor: Actor, projectId: string, itemId: string) {
  await opsGuard(actor, "ops.projects.manage", "paint.archive", projectId);
  await db.$transaction(async (tx) => {
    const it = await tx.opsPaintItem.findFirst({ where: { id: itemId, projectId } });
    if (!it) throw notFound("Paint item");
    await tx.opsPaintItem.update({ where: { id: itemId }, data: { archived: true } });
    await recordAudit(tx, actor, { module: "ops", action: "paint.archive", entityType: "OpsPaintItem", entityId: itemId, before: it, result: "SUCCESS" });
  });
}

// ── Photos ──
/**
 * Upload a progress photo. Idempotent by `clientUploadId` so device retries never create duplicates.
 */
export async function uploadPhoto(actor: Actor, input: { projectId: string; siteId?: string | null; reportId?: string | null; caption?: string; clientUploadId?: string; file: { bytes: Buffer; filename: string } }) {
  await opsGuard(actor, ["ops.field.use", "ops.projects.manage"], "photo.upload", input.projectId);
  if (input.clientUploadId) {
    const existing = await db.opsPhoto.findUnique({ where: { clientUploadId: input.clientUploadId } });
    if (existing) {
      if (existing.uploadedById !== actor.userId) throw validation("Upload key already used.");
      return { photo: existing, duplicate: true };
    }
  }
  if (input.reportId) {
    const r = await db.opsReport.findUnique({ where: { id: input.reportId } });
    if (!r || r.projectId !== input.projectId || r.authorId !== actor.userId) throw validation("Photos can only be attached to your own report on this project.");
  }
  if (input.siteId && !(await db.opsSite.findFirst({ where: { id: input.siteId, projectId: input.projectId } }))) throw validation("Site does not belong to this project.");
  const file = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "ops", imagesOnly: true });
  try {
    const photo = await db.$transaction(async (tx) => {
      const p = await tx.opsPhoto.create({
        data: { projectId: input.projectId, siteId: input.siteId || null, reportId: input.reportId || null, fileId: file.id, caption: input.caption?.trim().slice(0, 500) || null, clientUploadId: input.clientUploadId || null, uploadedById: actor.userId! },
      });
      await recordAudit(tx, actor, { module: "ops", action: "photo.upload", entityType: "OpsPhoto", entityId: p.id, after: p, result: "SUCCESS" });
      return p;
    });
    return { photo, duplicate: false };
  } catch (e) {
    // Concurrent retry with the same key: return the winner.
    if (input.clientUploadId) {
      const existing = await db.opsPhoto.findUnique({ where: { clientUploadId: input.clientUploadId } });
      if (existing) return { photo: existing, duplicate: true };
    }
    throw e;
  }
}

export async function listPhotos(actor: Actor, projectId: string, opts: { reportId?: string; take?: number; mine?: boolean } = {}) {
  await opsGuard(actor, [...MANAGEMENT_PERMS, "ops.field.use"], "photo.list", projectId);
  return db.opsPhoto.findMany({ where: { projectId, ...(opts.reportId ? { reportId: opts.reportId } : {}), ...(opts.mine ? { uploadedById: actor.userId! } : {}) }, orderBy: { uploadedAt: "desc" }, take: opts.take ?? 200 });
}

export async function setPhotoClientApproval(actor: Actor, photoId: string, approved: boolean) {
  const p = await db.opsPhoto.findUnique({ where: { id: photoId } });
  if (!p) throw notFound("Photo");
  await opsGuard(actor, "ops.client_reports.prepare", "photo.approve", p.projectId);
  return db.$transaction(async (tx) => {
    const u = await tx.opsPhoto.update({ where: { id: photoId }, data: { approvedForClient: approved, approvedById: approved ? actor.userId : null } });
    await recordAudit(tx, actor, { module: "ops", action: approved ? "photo.approve_for_client" : "photo.unapprove_for_client", entityType: "OpsPhoto", entityId: photoId, result: "SUCCESS" });
    return u;
  });
}
