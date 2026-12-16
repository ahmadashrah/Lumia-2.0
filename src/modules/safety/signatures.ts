import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { verifyOwnPassword } from "@/modules/platform/auth/service";
import { recordAudit } from "@/modules/platform/audit/service";

/** Stable hash of exactly what a person signs. */
export function contentHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/**
 * Authenticated signature: only the signed-in person, after re-entering their own password. Nothing is ever signed
 * automatically or on someone else's behalf. Call before the transaction, then recordSignature inside it.
 */
export async function confirmSigner(actor: Actor, password: string | undefined, action: string) {
  if (actor.type !== "USER" || !actor.userId) throw new AppError("FORBIDDEN", "Only a signed-in person can sign.");
  if (!(await verifyOwnPassword(actor.userId, password ?? ""))) {
    await recordAudit(db, actor, { module: "safety", action, result: "DENIED", reason: "signature password not accepted" });
    throw new AppError("FORBIDDEN", "Your password was not accepted. Only you can sign as yourself.");
  }
}

export async function recordSignature(tx: Prisma.TransactionClient, actor: Actor, s: { subjectType: string; subjectId: string; contentHash: string; statement: string }) {
  const sig = await tx.sfySignature.create({ data: { subjectType: s.subjectType, subjectId: s.subjectId, signerId: actor.userId!, signerName: actor.name, statement: s.statement, contentHash: s.contentHash, ip: actor.ip ?? null } });
  await recordAudit(tx, actor, { module: "safety", action: "signature.sign", entityType: s.subjectType, entityId: s.subjectId, after: { signatureId: sig.id, contentHash: s.contentHash, statement: s.statement }, result: "SUCCESS" });
  return sig;
}
