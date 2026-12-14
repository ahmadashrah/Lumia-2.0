import "server-only";
import { notFound } from "next/navigation";
import { requireActor } from "./session";
import { isCeo, can, canAny, recordDenied } from "@/modules/platform/permissions/check";
import type { Actor } from "@/modules/platform/context";

/** Pages for unauthorized users render 404 (no information disclosure) and the attempt is audited. */
export async function requireCeoPage(): Promise<Actor> {
  const actor = await requireActor();
  if (!isCeo(actor)) {
    await recordDenied(actor, { module: "platform", action: "page.ceo_only" });
    notFound();
  }
  return actor;
}

export async function requirePagePermission(permission: string | string[], module = "platform"): Promise<Actor> {
  const actor = await requireActor();
  const perms = Array.isArray(permission) ? permission : [permission];
  if (!canAny(actor, perms)) {
    await recordDenied(actor, { module, action: `page:${perms.join("|")}` });
    notFound();
  }
  return actor;
}

export { can, isCeo };
