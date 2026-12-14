import { z } from "zod";
import type { TdrFolder } from "@prisma/client";
import { db } from "@/lib/db";
import { notFound, rule, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getFileMeta, storeFile } from "@/modules/platform/files/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { tenderGuard } from "./access";

export const FOLDERS = ["INVITATION", "DRAWINGS", "SPECIFICATIONS", "ADDENDUMS", "TAKEOFFS", "ESTIMATES", "SUBMITTED_PRICING", "CORRESPONDENCE", "PURCHASE_ORDERS", "HANDOVER"] as const;
export const FOLDER_LABEL: Record<TdrFolder, string> = {
  INVITATION: "Invitations", DRAWINGS: "Drawings", SPECIFICATIONS: "Specifications", ADDENDUMS: "Addendums", TAKEOFFS: "Takeoffs", ESTIMATES: "Estimates",
  SUBMITTED_PRICING: "Submitted pricing", CORRESPONDENCE: "Correspondence", PURCHASE_ORDERS: "Purchase orders", HANDOVER: "Handover documents",
};

function titleFrom(filename: string) {
  return filename.replace(/\.[A-Za-z0-9]{1,6}$/, "").replace(/[_]+/g, " ").trim().slice(0, 200) || "Untitled";
}

/**
 * Bulk upload into one folder. A file whose title matches an existing document in the folder becomes a new version
 * of it (version history); otherwise a new document is created. Each file is validated and scanned individually;
 * results are reported per file so a bad file never hides the others' outcome.
 */
export async function uploadTenderDocuments(actor: Actor, tenderId: string, folder: TdrFolder, files: Array<{ bytes: Buffer; filename: string }>, notes?: string) {
  await tenderGuard(actor, "tender.edit", "document.upload", { type: "TdrTender", id: tenderId });
  if (!(FOLDERS as readonly string[]).includes(folder)) throw validation("Unknown folder.");
  if (!files.length) throw validation("Choose at least one file.");
  if (files.length > 50) throw validation("Upload at most 50 files at a time.");
  const t = await db.tdrTender.findUnique({ where: { id: tenderId } });
  if (!t) throw notFound("Tender");
  if (t.status === "ARCHIVED") throw rule("Archived tenders are read-only.");
  const results: Array<{ filename: string; ok: boolean; title?: string; version?: number; error?: string }> = [];
  for (const f of files) {
    try {
      const stored = await storeFile(actor, { bytes: f.bytes, filename: f.filename, ownerModule: "tender" });
      const title = titleFrom(f.filename);
      const r = await db.$transaction(async (tx) => {
        const doc = await tx.tdrDocument.upsert({ where: { tenderId_folder_title: { tenderId, folder, title } }, create: { tenderId, folder, title, createdById: actor.userId! }, update: { archived: false } });
        const last = await tx.tdrDocumentVersion.findFirst({ where: { documentId: doc.id }, orderBy: { version: "desc" } });
        const v = await tx.tdrDocumentVersion.create({ data: { documentId: doc.id, version: (last?.version ?? 0) + 1, fileId: stored.id, notes: notes?.trim().slice(0, 500) || null, uploadedById: actor.userId! } });
        await recordAudit(tx, actor, { module: "tender", action: "document.upload", entityType: "TdrTender", entityId: tenderId, after: { folder, title, version: v.version, fileId: stored.id }, result: "SUCCESS" });
        return { title, version: v.version };
      });
      results.push({ filename: f.filename, ok: true, ...r });
    } catch (e) {
      results.push({ filename: f.filename, ok: false, error: (e as Error).message });
    }
  }
  return results;
}

export async function listTenderDocuments(actor: Actor, tenderId: string) {
  await tenderGuard(actor, "tender.read", "document.list", { type: "TdrTender", id: tenderId });
  const docs = await db.tdrDocument.findMany({ where: { tenderId }, include: { versions: { orderBy: { version: "desc" } } }, orderBy: [{ folder: "asc" }, { title: "asc" }] });
  const files = new Map((await Promise.all(docs.flatMap((d) => d.versions.map((v) => getFileMeta(v.fileId))))).filter(Boolean).map((f) => [f!.id, f!]));
  const people = await getUsersBasic([...new Set(docs.flatMap((d) => d.versions.map((v) => v.uploadedById)))]);
  return docs.map((d) => ({ ...d, versions: d.versions.map((v) => ({ ...v, file: files.get(v.fileId) ?? null, uploadedBy: people.find((p) => p.id === v.uploadedById)?.name ?? "Unknown" })) }));
}

export async function setDocumentArchived(actor: Actor, documentId: string, archived: boolean, reason: string) {
  const doc = await db.tdrDocument.findUnique({ where: { id: documentId } });
  if (!doc) throw notFound("Document");
  await tenderGuard(actor, "tender.edit", "document.archive", { type: "TdrTender", id: doc.tenderId });
  z.string().trim().min(3, "A reason is required").parse(reason);
  return db.$transaction(async (tx) => {
    const after = await tx.tdrDocument.update({ where: { id: documentId }, data: { archived } });
    await recordAudit(tx, actor, { module: "tender", action: archived ? "document.archive" : "document.restore", entityType: "TdrTender", entityId: doc.tenderId, before: { title: doc.title, archived: doc.archived }, after: { archived }, reason, result: "SUCCESS" });
    return after;
  });
}
