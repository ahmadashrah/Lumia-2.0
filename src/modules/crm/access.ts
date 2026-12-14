import type { Actor } from "@/modules/platform/context";
import { canAny, recordDenied } from "@/modules/platform/permissions/check";
import { assertModuleEnabled } from "@/modules/platform/switches/service";
import { forbidden } from "@/lib/errors";

/** Standard CRM guard: module ON → permission (deny by default, audited). */
export async function crmGuard(actor: Actor, permission: string | string[], action: string, entity?: { type: string; id?: string }) {
  await assertModuleEnabled("crm");
  const perms = Array.isArray(permission) ? permission : [permission];
  if (!canAny(actor, perms)) {
    await recordDenied(actor, { module: "crm", action, entityType: entity?.type, entityId: entity?.id, reason: `missing ${perms.join("|")}` });
    throw forbidden();
  }
}
