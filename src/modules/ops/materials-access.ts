import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { assertModuleEnabled, isSwitchOn } from "@/modules/platform/switches/service";
import { opsGuard } from "./access";

export const MS_SWITCH = "module.ops.materials";

/** Materials & Submittals requires Operations ON and its own switch ON. */
export async function assertMaterialsEnabled() {
  await assertModuleEnabled("ops");
  if (!(await isSwitchOn(MS_SWITCH))) throw new AppError("MODULE_DISABLED", "Materials & Submittals is currently switched off by the CEO.");
}

export async function msGuard(actor: Actor, permission: string | string[], action: string, projectId?: string) {
  await assertMaterialsEnabled();
  await opsGuard(actor, permission, action, projectId);
}

/** Library readers: anyone allowed to read or manage the library. */
export const LIBRARY_READ = ["ops.materials.read", "ops.materials.manage"];
