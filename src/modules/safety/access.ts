import { notFound, forbidden } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { can, canAny, isCeo, recordDenied } from "@/modules/platform/permissions/check";
import { assertModuleEnabled } from "@/modules/platform/switches/service";
import { projectForSafety } from "@/modules/ops/interface";

export const MANAGE_PERMS = ["safety.library.manage", "safety.forms.manage", "safety.training.manage", "safety.certifications.manage", "safety.hazards.manage", "safety.projects.manage"];
/** Staff who may read the Safety Hub (non-confidential). */
export const STAFF_READ = ["safety.read", ...MANAGE_PERMS];
/** Employees use the Safety Hub through the employee portal permission. */
export const EMPLOYEE = "ops.field.use";

export const isStaffReader = (a: Actor) => isCeo(a) || canAny(a, STAFF_READ);
export const isEmployee = (a: Actor) => can(a, EMPLOYEE);
export const canConfidential = (a: Actor) => isCeo(a) || can(a, "safety.confidential.read");

/** Standard Safety Hub guard: module ON → permission → (optional) project scope via the OPS interface. */
export async function safetyGuard(actor: Actor, permission: string | string[], action: string, projectId?: string | null) {
  await assertModuleEnabled("safety");
  const perms = Array.isArray(permission) ? permission : [permission];
  if (!canAny(actor, perms)) {
    await recordDenied(actor, { module: "safety", action, reason: `missing ${perms.join("|")}` });
    throw forbidden();
  }
  if (projectId) await assertProjectAccess(actor, projectId, action);
}

export async function assertProjectAccess(actor: Actor, projectId: string, action: string) {
  const p = await projectForSafety(actor, projectId);
  if (!p) {
    await recordDenied(actor, { module: "safety", action, entityType: "OpsProject", entityId: projectId, reason: "outside project scope" });
    throw notFound("Project");
  }
  return p;
}

export function normalize(s: string) {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Sequential human-readable codes (PREFIX-YYYY-NNNN), retried by the caller on a unique clash. */
export function yearCode(prefix: string, count: number) {
  return `${prefix}-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, "0")}`;
}

export async function withCodeRetry<T>(fn: (attempt: number) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn(i);
    } catch (e) {
      if (i < 5 && (e as { code?: string }).code === "P2002") continue;
      throw e;
    }
  }
}
