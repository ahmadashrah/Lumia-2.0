import { z } from "zod";
import type { SfyAudience } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, forbidden, notFound, rule, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { isCeo } from "@/modules/platform/permissions/check";
import { recordAudit } from "@/modules/platform/audit/service";
import { getFileMeta, storeFile } from "@/modules/platform/files/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { isEmployee, isStaffReader, normalize, safetyGuard, STAFF_READ } from "./access";

/**
 * Safety library: free categories, documents with append-only revisions, approval and publication.
 * Only the current APPROVED revision is "current"; earlier approved ones are SUPERSEDED and stay downloadable for staff.
 */
const MANAGE = "safety.library.manage";
const READ = [...STAFF_READ, "ops.field.use"];

// ── Categories ──
export async function listCategories(actor: Actor, opts: { includeArchived?: boolean } = {}) {
  await safetyGuard(actor, READ, "safety.category.list");
  return db.sfyCategory.findMany({ where: opts.includeArchived ? {} : { archivedAt: null }, orderBy: { name: "asc" }, include: { _count: { select: { documents: { where: { archivedAt: null } } } } } });
}

const categoryInput = z.object({ name: z.string().trim().min(2, "Name the category.").max(80), description: z.string().trim().max(500).optional().nullable().transform((s) => s || null) });

export async function saveCategory(actor: Actor, id: string | null, raw: z.input<typeof categoryInput>) {
  await safetyGuard(actor, MANAGE, "safety.category.save");
  const d = categoryInput.parse(raw);
  const normalized = normalize(d.name);
  const clash = await db.sfyCategory.findUnique({ where: { normalized } });
  if (clash && clash.id !== id) throw conflict(`A category named "${clash.name}" already exists.`);
  return db.$transaction(async (tx) => {
    const before = id ? await tx.sfyCategory.findUnique({ where: { id } }) : null;
    if (id && !before) throw notFound("Category");
    const row = id ? await tx.sfyCategory.update({ where: { id }, data: { name: d.name, normalized, description: d.description } }) : await tx.sfyCategory.create({ data: { name: d.name, normalized, description: d.description, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: id ? "safety.category.update" : "safety.category.create", entityType: "SfyCategory", entityId: row.id, before: before ?? undefined, after: row, result: "SUCCESS" });
    return row;
  });
}

export async function setCategoryArchived(actor: Actor, id: string, archived: boolean, reason: string) {
  await safetyGuard(actor, MANAGE, "safety.category.archive");
  if (!reason?.trim()) throw validation("Give a reason.");
  return db.$transaction(async (tx) => {
    const row = await tx.sfyCategory.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await recordAudit(tx, actor, { module: "safety", action: archived ? "safety.category.archive" : "safety.category.restore", entityType: "SfyCategory", entityId: id, reason, result: "SUCCESS" });
    return row;
  });
}

// ── Documents ──
const docInput = z.object({
  title: z.string().trim().min(2, "Give the document a title.").max(200),
  categoryId: z.string().min(1, "Choose a category."),
  description: z.string().trim().max(2000).optional().nullable().transform((s) => s || null),
  audience: z.enum(["ALL_STAFF", "MANAGEMENT"]).default("ALL_STAFF"),
  isEmergency: z.boolean().default(false),
  language: z.string().trim().min(2).max(10).default("en"),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});

type FileIn = { bytes: Buffer; filename: string };

async function storeSafetyFile(actor: Actor, f: FileIn) {
  return storeFile(actor, { bytes: f.bytes, filename: f.filename, ownerModule: "safety", allowVideo: true });
}

export async function createDocument(actor: Actor, raw: z.input<typeof docInput> & { file: FileIn; changeSummary?: string | null }) {
  await safetyGuard(actor, MANAGE, "safety.document.create");
  const d = docInput.parse(raw);
  const cat = await db.sfyCategory.findUnique({ where: { id: d.categoryId } });
  if (!cat || cat.archivedAt) throw validation("Choose an active category.");
  const stored = await storeSafetyFile(actor, raw.file);
  return db.$transaction(async (tx) => {
    const doc = await tx.sfyDocument.create({ data: { ...d, createdById: actor.userId! } });
    const rev = await tx.sfyDocumentRevision.create({ data: { documentId: doc.id, revision: 1, fileId: stored.id, sha256: stored.sha256, mimeType: stored.mimeType, originalName: stored.originalName, changeSummary: raw.changeSummary?.trim() || null, uploadedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.document.create", entityType: "SfyDocument", entityId: doc.id, after: { ...d, revision: 1, fileId: stored.id, sha256: stored.sha256 }, result: "SUCCESS" });
    return { document: doc, revision: rev };
  });
}

export async function updateDocument(actor: Actor, id: string, raw: z.input<typeof docInput> & { expectedVersion: number }) {
  await safetyGuard(actor, MANAGE, "safety.document.update");
  const d = docInput.parse(raw);
  return db.$transaction(async (tx) => {
    const before = await tx.sfyDocument.findUnique({ where: { id } });
    if (!before) throw notFound("Document");
    const u = await tx.sfyDocument.updateMany({ where: { id, version: Number(raw.expectedVersion) }, data: { ...d, version: { increment: 1 } } });
    if (!u.count) throw conflict("The document was changed by someone else. Reload and try again.");
    await recordAudit(tx, actor, { module: "safety", action: "safety.document.update", entityType: "SfyDocument", entityId: id, before, after: d, result: "SUCCESS" });
  });
}

/** A replacement keeps every earlier revision. It becomes current only once approved. */
export async function uploadRevision(actor: Actor, documentId: string, input: { file: FileIn; changeSummary?: string | null; materialChange?: boolean }) {
  await safetyGuard(actor, MANAGE, "safety.document.revise");
  const doc = await db.sfyDocument.findUnique({ where: { id: documentId }, include: { revisions: { orderBy: { revision: "desc" }, take: 1 } } });
  if (!doc) throw notFound("Document");
  if (doc.archivedAt) throw rule("Restore the document before revising it.");
  if (!input.changeSummary?.trim()) throw validation("Describe what changed in this revision.");
  const stored = await storeSafetyFile(actor, input.file);
  if (doc.revisions[0]?.sha256 === stored.sha256) throw conflict("This file is identical to the latest revision.");
  return db.$transaction(async (tx) => {
    const n = (doc.revisions[0]?.revision ?? 0) + 1;
    const rev = await tx.sfyDocumentRevision.create({ data: { documentId, revision: n, fileId: stored.id, sha256: stored.sha256, mimeType: stored.mimeType, originalName: stored.originalName, changeSummary: input.changeSummary!.trim(), materialChange: !!input.materialChange, uploadedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.document.revise", entityType: "SfyDocument", entityId: documentId, after: { revision: n, fileId: stored.id, sha256: stored.sha256, materialChange: !!input.materialChange, changeSummary: rev.changeSummary }, result: "SUCCESS" });
    return rev;
  });
}

/**
 * Approve (publish) or reject a pending revision. The approver must be someone other than the uploader (the CEO excepted).
 * Approving supersedes the previously current revision; nothing is deleted.
 */
export async function decideRevision(actor: Actor, revisionId: string, input: { decision: "APPROVE" | "REJECT"; note?: string | null }) {
  await safetyGuard(actor, MANAGE, "safety.document.approve");
  const rev = await db.sfyDocumentRevision.findUnique({ where: { id: revisionId } });
  if (!rev) throw notFound("Revision");
  if (rev.status !== "PENDING_APPROVAL") throw rule("Only a revision awaiting approval can be decided.");
  if (rev.uploadedById === actor.userId && !isCeo(actor)) throw forbidden("Another authorized person must approve a revision you uploaded.");
  const note = input.note?.trim() || null;
  if (input.decision === "REJECT" && !note) throw validation("Say why the revision is rejected.");
  const now = new Date();
  return db.$transaction(async (tx) => {
    const u = await tx.sfyDocumentRevision.updateMany({ where: { id: revisionId, status: "PENDING_APPROVAL" }, data: input.decision === "APPROVE" ? { status: "APPROVED", decidedById: actor.userId, decidedAt: now, decisionNote: note, publishedAt: now } : { status: "REJECTED", decidedById: actor.userId, decidedAt: now, decisionNote: note } });
    if (!u.count) throw conflict("This revision was decided meanwhile.");
    let superseded: number[] = [];
    if (input.decision === "APPROVE") {
      const older = await tx.sfyDocumentRevision.findMany({ where: { documentId: rev.documentId, status: "APPROVED", id: { not: revisionId } }, select: { id: true, revision: true } });
      superseded = older.map((o) => o.revision);
      if (older.length) await tx.sfyDocumentRevision.updateMany({ where: { id: { in: older.map((o) => o.id) } }, data: { status: "SUPERSEDED", supersededAt: now } });
    }
    await recordAudit(tx, actor, { module: "safety", action: input.decision === "APPROVE" ? "safety.document.approve" : "safety.document.reject", entityType: "SfyDocument", entityId: rev.documentId, after: { revisionId, revision: rev.revision, sha256: rev.sha256, superseded, note }, result: "SUCCESS" });
  });
}

export async function setDocumentArchived(actor: Actor, id: string, archived: boolean, reason: string) {
  await safetyGuard(actor, MANAGE, "safety.document.archive");
  if (!reason?.trim()) throw validation("Give a reason.");
  return db.$transaction(async (tx) => {
    await tx.sfyDocument.update({ where: { id }, data: archived ? { archivedAt: new Date(), archiveReason: reason.trim() } : { archivedAt: null, archiveReason: null } });
    await recordAudit(tx, actor, { module: "safety", action: archived ? "safety.document.archive" : "safety.document.restore", entityType: "SfyDocument", entityId: id, reason, result: "SUCCESS" });
  });
}

function currentOf<T extends { status: string }>(revs: T[]) {
  return revs.find((r) => r.status === "APPROVED") ?? null;
}

export async function listDocuments(actor: Actor, f: { q?: string; categoryId?: string; state?: "current" | "pending" | "archived" | "all" } = {}) {
  await safetyGuard(actor, STAFF_READ, "safety.document.list");
  const q = f.q?.trim();
  const rows = await db.sfyDocument.findMany({
    where: {
      ...(f.state === "archived" ? { archivedAt: { not: null } } : f.state === "all" ? {} : { archivedAt: null }),
      ...(f.categoryId ? { categoryId: f.categoryId } : {}),
      ...(q ? { OR: [{ title: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }, { tags: { has: q.toLowerCase() } }] } : {}),
    },
    include: { category: true, revisions: { orderBy: { revision: "desc" } } },
    orderBy: { title: "asc" },
    take: 500,
  });
  const out = rows.map((d) => ({ ...d, current: currentOf(d.revisions), pending: d.revisions.filter((r) => r.status === "PENDING_APPROVAL").length, latest: d.revisions[0] ?? null }));
  return f.state === "pending" ? out.filter((d) => d.pending > 0) : out;
}

export async function getDocument(actor: Actor, id: string) {
  await safetyGuard(actor, STAFF_READ, "safety.document.read");
  const d = await db.sfyDocument.findUnique({ where: { id }, include: { category: true, revisions: { orderBy: { revision: "desc" } } } });
  if (!d) throw notFound("Document");
  const users = await getUsersBasic([...new Set(d.revisions.flatMap((r) => [r.uploadedById, r.decidedById]).concat(d.createdById).filter(Boolean) as string[])]);
  const metas = await Promise.all(d.revisions.map((r) => getFileMeta(r.fileId)));
  return { ...d, current: currentOf(d.revisions), users: Object.fromEntries(users.map((u) => [u.id, u.name])), files: Object.fromEntries(metas.filter(Boolean).map((m) => [m!.id, { sizeBytes: m!.sizeBytes, scanStatus: m!.scanStatus }])) };
}

/**
 * Current approved safety documents. Emergency access: this read does NOT depend on the Safety Hub switch or the
 * emergency automation shutdown, so procedures and emergency information stay reachable. Employees see ALL_STAFF only.
 */
export async function listCurrentApproved(actor: Actor, f: { emergencyOnly?: boolean; categoryId?: string; q?: string } = {}) {
  if (!(isStaffReader(actor) || isEmployee(actor))) throw forbidden();
  const staff = isStaffReader(actor);
  const q = f.q?.trim();
  const rows = await db.sfyDocument.findMany({
    where: {
      archivedAt: null,
      revisions: { some: { status: "APPROVED" } },
      ...(staff ? {} : { audience: "ALL_STAFF" as SfyAudience }),
      ...(f.emergencyOnly ? { isEmergency: true } : {}),
      ...(f.categoryId ? { categoryId: f.categoryId } : {}),
      ...(q ? { title: { contains: q, mode: "insensitive" } } : {}),
    },
    include: { category: { select: { id: true, name: true } }, revisions: { where: { status: "APPROVED" }, take: 1 } },
    orderBy: [{ isEmergency: "desc" }, { title: "asc" }],
  });
  return rows.map((d) => ({ id: d.id, title: d.title, description: d.description, category: d.category, isEmergency: d.isEmergency, language: d.language, current: d.revisions[0]! }));
}

/** Approved current revisions by id (for course reading lists, packages and the assistant). */
export async function approvedRevisions(ids: string[]) {
  if (!ids.length) return [];
  return db.sfyDocumentRevision.findMany({ where: { id: { in: ids } }, include: { document: { select: { id: true, title: true, audience: true, archivedAt: true } } } });
}

/** File access for library files. Staff: any revision. Employees: only the current approved revision of an all-staff document. */
export async function canAccessLibraryFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const rev = await db.sfyDocumentRevision.findFirst({ where: { fileId }, include: { document: true } });
  if (!rev) return null;
  if (isStaffReader(actor)) return true;
  if (!isEmployee(actor)) return false;
  return rev.status === "APPROVED" && !rev.document.archivedAt && rev.document.audience === "ALL_STAFF";
}

