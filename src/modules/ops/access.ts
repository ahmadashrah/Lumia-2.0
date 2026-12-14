import { db } from "@/lib/db";
import { notFound } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { can, canAny, isCeo, recordDenied, requirePermission } from "@/modules/platform/permissions/check";
import { assertModuleEnabled } from "@/modules/platform/switches/service";
import { forbidden } from "@/lib/errors";

export const MANAGEMENT_PERMS = ["ops.projects.manage", "ops.projects.read_all", "ops.plans.manage", "ops.reports.read", "ops.schedule.manage", "ops.scores.manage", "ops.client_reports.prepare"];

/** Project IDs visible to the actor, or "all". Scope = membership, active assignment, or published plan assignment. */
export async function visibleProjectIds(actor: Actor): Promise<"all" | string[]> {
  if (isCeo(actor) || can(actor, "ops.projects.read_all")) return "all";
  if (!actor.userId) return [];
  const [members, assignments, plans] = await Promise.all([
    db.opsProjectMember.findMany({ where: { userId: actor.userId, removedAt: null }, select: { projectId: true } }),
    db.opsAssignment.findMany({ where: { userId: actor.userId, cancelledAt: null }, select: { projectId: true } }),
    db.opsPlanAssignee.findMany({ where: { userId: actor.userId, plan: { status: "PUBLISHED" } }, select: { plan: { select: { projectId: true } } } }),
  ]);
  return [...new Set([...members.map((m) => m.projectId), ...assignments.map((a) => a.projectId), ...plans.map((p) => p.plan.projectId)])];
}

export async function hasProjectAccess(actor: Actor, projectId: string): Promise<boolean> {
  const ids = await visibleProjectIds(actor);
  return ids === "all" || ids.includes(projectId);
}

/**
 * Standard OPS guard: module ON → permission → (optional) project scope.
 * Missing scope is reported as NOT FOUND to avoid leaking project existence, and audited as DENIED.
 */
export async function opsGuard(actor: Actor, permission: string | string[], action: string, projectId?: string) {
  await assertModuleEnabled("ops");
  const perms = Array.isArray(permission) ? permission : [permission];
  if (!canAny(actor, perms)) {
    await recordDenied(actor, { module: "ops", action, entityType: "OpsProject", entityId: projectId, reason: `missing ${perms.join("|")}` });
    throw forbidden();
  }
  if (projectId) {
    const exists = await db.opsProject.findUnique({ where: { id: projectId }, select: { id: true } });
    if (!exists) throw notFound("Project");
    if (!(await hasProjectAccess(actor, projectId))) {
      await recordDenied(actor, { module: "ops", action, entityType: "OpsProject", entityId: projectId, reason: "outside project scope" });
      throw notFound("Project");
    }
  }
}

export { requirePermission };
