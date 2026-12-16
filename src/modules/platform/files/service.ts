import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { notFound, validation, AppError } from "@/lib/errors";
import { sha256Hex } from "@/lib/crypto";
import type { Actor } from "../context";
import { recordAudit } from "../audit/service";
import { detectFileType, MAX_FILE_BYTES, sanitizeFilename } from "./validation";
import { getStorage } from "./storage";
import { scanBytes } from "./scanner";

export interface StoreFileInput {
  bytes: Buffer;
  filename: string;
  ownerModule: "ops" | "crm" | "tender" | "finance" | "safety" | "platform";
  /** Restrict to images (e.g. progress photos). */
  imagesOnly?: boolean;
  /** Videos (MP4, MOV, WebM) are accepted only where a caller allows them (approved training videos). */
  allowVideo?: boolean;
}

/**
 * Validate → write to quarantine → scan → release. Files are never served unless CLEAN or UNSCANNED.
 * Infected files are deleted from storage and recorded as INFECTED.
 */
export async function storeFile(actor: Actor, input: StoreFileInput) {
  if (!actor.userId && actor.type === "USER") throw new AppError("UNAUTHENTICATED", "Sign in required");
  if (input.bytes.length === 0) throw validation("The file is empty.");
  if (input.bytes.length > MAX_FILE_BYTES) throw validation(`File exceeds ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  const filename = sanitizeFilename(input.filename);
  const type = detectFileType(input.bytes, filename);
  if (!type) throw validation(`"${filename}" is not an allowed file type (PDF, images, DWG, Office documents, TXT/CSV).`);
  if (input.imagesOnly && type.kind !== "image") throw validation("Only photos are allowed here.");
  if (type.kind === "video" && !input.allowVideo) throw validation("Videos can only be uploaded as Safety Hub training material.");

  const sha256 = sha256Hex(input.bytes);
  const now = new Date();
  const storageKey = `${input.ownerModule}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}`;
  const storage = getStorage();

  const rec = await db.storedFile.create({
    data: { storageKey, originalName: filename, mimeType: type.mime, sizeBytes: input.bytes.length, sha256, scanStatus: "PENDING", ownerModule: input.ownerModule, uploadedById: actor.userId ?? actor.name },
  });
  await storage.put(storageKey, input.bytes, type.mime);

  let outcome;
  try {
    outcome = await scanBytes(input.bytes);
  } catch (e) {
    // Scanner failure: keep quarantined (PENDING) — never released silently.
    await recordAudit(db, actor, { module: "platform", action: "file.scan", entityType: "StoredFile", entityId: rec.id, result: "FAILURE", reason: (e as Error).message });
    throw new AppError("BUSINESS_RULE", "The file could not be scanned and remains quarantined. Try again later.");
  }
  if (outcome.status === "INFECTED") {
    await storage.remove(storageKey);
    await db.storedFile.update({ where: { id: rec.id }, data: { scanStatus: "INFECTED", scanDetail: outcome.detail } });
    await recordAudit(db, actor, { module: "platform", action: "file.quarantine", entityType: "StoredFile", entityId: rec.id, after: { filename, detail: outcome.detail }, result: "DENIED" });
    throw validation("The file was rejected by the malware scanner.");
  }
  const updated = await db.storedFile.update({ where: { id: rec.id }, data: { scanStatus: outcome.status, scanDetail: outcome.detail ?? null } });
  await recordAudit(db, actor, { module: input.ownerModule, action: "file.upload", entityType: "StoredFile", entityId: rec.id, after: { filename, mime: type.mime, size: input.bytes.length, sha256, scan: outcome.status }, result: "SUCCESS" });
  return updated;
}

/** Callers MUST perform module-level authorization for the owning record before calling this. */
export async function readFileBytes(fileId: string) {
  const f = await db.storedFile.findUnique({ where: { id: fileId } });
  if (!f) throw notFound("File");
  if (f.scanStatus !== "CLEAN" && f.scanStatus !== "UNSCANNED") throw new AppError("FORBIDDEN", "This file is quarantined.");
  const bytes = await getStorage().get(f.storageKey);
  return { file: f, bytes };
}

export async function getFileMeta(fileId: string) {
  return db.storedFile.findUnique({ where: { id: fileId } });
}

/** Released (CLEAN/UNSCANNED) files of a module with the given content hash — used to store a document once. */
export async function findFilesByHash(ownerModule: StoreFileInput["ownerModule"], sha256: string) {
  return db.storedFile.findMany({ where: { ownerModule, sha256, scanStatus: { in: ["CLEAN", "UNSCANNED"] } }, select: { id: true, originalName: true } });
}
