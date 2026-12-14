import type { Actor } from "@/modules/platform/context";
import { canAny, recordDenied } from "@/modules/platform/permissions/check";
import { assertModuleEnabled } from "@/modules/platform/switches/service";
import { forbidden } from "@/lib/errors";

export async function financeGuard(actor: Actor, permission: string | string[], action: string, entity?: { type: string; id?: string }) {
  await assertModuleEnabled("finance");
  const perms = Array.isArray(permission) ? permission : [permission];
  if (!canAny(actor, perms)) {
    await recordDenied(actor, { module: "finance", action, entityType: entity?.type, entityId: entity?.id, reason: `missing ${perms.join("|")}` });
    throw forbidden();
  }
}
