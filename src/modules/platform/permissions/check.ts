import { db } from "@/lib/db";
import { forbidden } from "@/lib/errors";
import type { Actor } from "../context";
import { recordAudit } from "../audit/service";

/** CEO implicitly holds everything. Everyone else: explicit grants only (deny by default). */
export function can(actor: Actor, permission: string): boolean {
  if (actor.type !== "USER") return false;
  if (actor.role === "CEO") return true;
  return actor.permissions.has(permission);
}

export function canAny(actor: Actor, permissions: string[]): boolean {
  return permissions.some((p) => can(actor, p));
}

export function isCeo(actor: Actor): boolean {
  return actor.type === "USER" && actor.role === "CEO";
}

/** Throws FORBIDDEN and writes a DENIED audit record. */
export async function requirePermission(actor: Actor, permission: string, ctx: { module: string; action: string; entityType?: string; entityId?: string }) {
  if (can(actor, permission)) return;
  await recordAudit(db, actor, { ...ctx, result: "DENIED", reason: `missing permission ${permission}` });
  throw forbidden();
}

export async function requireCeo(actor: Actor, ctx: { module: string; action: string; entityType?: string; entityId?: string }) {
  if (isCeo(actor)) return;
  await recordAudit(db, actor, { ...ctx, result: "DENIED", reason: "CEO only" });
  throw forbidden("Only the CEO can perform this action.");
}

export async function deny(actor: Actor, ctx: { module: string; action: string; entityType?: string; entityId?: string; reason?: string }, message?: string): Promise<never> {
  await recordAudit(db, actor, { ...ctx, result: "DENIED" });
  throw forbidden(message);
}

/** Record a denied access attempt without throwing (pages then render notFound). */
export async function recordDenied(actor: Actor, ctx: { module: string; action: string; entityType?: string; entityId?: string; reason?: string }) {
  await recordAudit(db, actor, { ...ctx, result: "DENIED" });
}
