import { z } from "zod";
import { db } from "@/lib/db";
import { AppError, notFound, validation } from "@/lib/errors";
import { parseDateOnly, rangesOverlap, toDateOnlyString } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { opsGuard, visibleProjectIds, MANAGEMENT_PERMS } from "./access";

const hhmm = z
  .string()
  .trim()
  .optional()
  .transform((s) => s || null)
  .refine((s) => s === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(s), "Use HH:MM");

export const assignmentInput = z
  .object({
    projectId: z.string().min(1),
    siteId: z.string().optional().transform((s) => s || null),
    phaseId: z.string().optional().transform((s) => s || null),
    userId: z.string().min(1),
    startDate: z.string().transform(parseDateOnly),
    endDate: z.string().transform(parseDateOnly),
    notes: z.string().trim().max(1000).optional().transform((s) => s || null),
    workStart: hhmm,
    workEnd: hhmm,
    overrideReason: z.string().trim().max(1000).optional().transform((s) => s || null),
  })
  .refine((v) => v.startDate <= v.endDate, { message: "End date must be on or after start date", path: ["endDate"] })
  .refine((v) => !v.workStart || !v.workEnd || v.workStart < v.workEnd, { message: "End time must be after start time", path: ["workEnd"] });

export interface AssignmentConflict {
  assignmentId: string;
  projectId: string;
  projectName: string;
  siteId: string | null;
  startDate: string;
  endDate: string;
}

export async function findConflicts(userId: string, start: Date, end: Date, excludeId?: string): Promise<AssignmentConflict[]> {
  const rows = await db.opsAssignment.findMany({
    where: { userId, cancelledAt: null, startDate: { lte: end }, endDate: { gte: start }, ...(excludeId ? { NOT: { id: excludeId } } : {}) },
    include: { project: { select: { name: true } } },
  });
  return rows.map((r) => ({ assignmentId: r.id, projectId: r.projectId, projectName: r.project.name, siteId: r.siteId, startDate: toDateOnlyString(r.startDate)!, endDate: toDateOnlyString(r.endDate)! }));
}

/**
 * Create an employee assignment. Overlaps with the employee's other assignments are detected and
 * blocked unless an authorized user (ops.schedule.manage) documents an override reason.
 * Scheduling is never automatic.
 */
export async function createAssignment(actor: Actor, input: z.input<typeof assignmentInput>) {
  const data = assignmentInput.parse(input);
  await opsGuard(actor, "ops.schedule.manage", "assignment.create", data.projectId);
  const [u] = await getUsersBasic([data.userId]);
  if (!u || u.status !== "ACTIVE") throw validation("Select an active employee.");
  const project = await db.opsProject.findUniqueOrThrow({ where: { id: data.projectId }, include: { sites: true, phases: true } });
  if (project.status === "CANCELLED" || project.status === "COMPLETED") throw validation("Cannot assign employees to a closed project.");
  if (data.siteId && !project.sites.some((s) => s.id === data.siteId)) throw validation("Site does not belong to this project.");
  if (data.phaseId && !project.phases.some((p) => p.id === data.phaseId)) throw validation("Phase does not belong to this project.");

  const conflicts = await findConflicts(data.userId, data.startDate, data.endDate);
  if (conflicts.length && !data.overrideReason) {
    const detail = conflicts.map((c) => `${c.projectName} (${c.startDate} → ${c.endDate})`).join("; ");
    throw new AppError("CONFLICT", `${u.name} already has ${conflicts.length} overlapping assignment(s). An authorized override reason is required to proceed.`, { overrideReason: `Overlaps: ${detail}` });
  }
  return db.$transaction(async (tx) => {
    const a = await tx.opsAssignment.create({
      data: { ...data, overrideReason: conflicts.length ? data.overrideReason : null, overrideById: conflicts.length ? actor.userId : null, createdById: actor.userId! },
    });
    const member = await tx.opsProjectMember.findFirst({ where: { projectId: data.projectId, userId: data.userId, removedAt: null } });
    if (!member) await tx.opsProjectMember.create({ data: { projectId: data.projectId, userId: data.userId, role: "EMPLOYEE", addedById: actor.userId! } });
    await recordAudit(tx, actor, {
      module: "ops",
      action: conflicts.length ? "assignment.create.override" : "assignment.create",
      entityType: "OpsAssignment",
      entityId: a.id,
      after: { ...a, employee: u.name, conflicts },
      reason: data.overrideReason,
      result: "SUCCESS",
    });
    return { assignment: a, conflicts };
  });
}

export async function cancelAssignment(actor: Actor, assignmentId: string, reason: string) {
  const a = await db.opsAssignment.findUnique({ where: { id: assignmentId } });
  if (!a) throw notFound("Assignment");
  await opsGuard(actor, "ops.schedule.manage", "assignment.cancel", a.projectId);
  if (!reason?.trim()) throw validation("A reason is required.");
  return db.$transaction(async (tx) => {
    const u = await tx.opsAssignment.update({ where: { id: assignmentId }, data: { cancelledAt: new Date(), cancelledById: actor.userId } });
    await recordAudit(tx, actor, { module: "ops", action: "assignment.cancel", entityType: "OpsAssignment", entityId: assignmentId, before: a, reason, result: "SUCCESS" });
    return u;
  });
}

/**
 * Change an assignment's working hours or responsibilities. The employee sees it marked as changed
 * with the change note (published schedule change).
 */
export async function updateAssignmentDetails(actor: Actor, assignmentId: string, input: { workStart?: string; workEnd?: string; notes?: string; changeNote: string }) {
  const a = await db.opsAssignment.findUnique({ where: { id: assignmentId } });
  if (!a) throw notFound("Assignment");
  await opsGuard(actor, "ops.schedule.manage", "assignment.update", a.projectId);
  if (a.cancelledAt) throw validation("This assignment is cancelled.");
  const data = z
    .object({ workStart: hhmm, workEnd: hhmm, notes: z.string().trim().max(1000).optional().transform((s) => s || null), changeNote: z.string().trim().min(3, "Describe the change for the employee").max(500) })
    .refine((v) => !v.workStart || !v.workEnd || v.workStart < v.workEnd, { message: "End time must be after start time", path: ["workEnd"] })
    .parse(input);
  return db.$transaction(async (tx) => {
    const u = await tx.opsAssignment.update({ where: { id: assignmentId }, data: { ...data, changedAt: new Date() } });
    await recordAudit(tx, actor, { module: "ops", action: "assignment.update", entityType: "OpsAssignment", entityId: assignmentId, before: { workStart: a.workStart, workEnd: a.workEnd, notes: a.notes }, after: data, reason: data.changeNote, result: "SUCCESS" });
    return u;
  });
}

/** Calendar/Gantt data for a date window, limited to the actor's project scope. */
export async function getSchedule(actor: Actor, from: Date, to: Date, projectId?: string) {
  await opsGuard(actor, MANAGEMENT_PERMS, "schedule.view", projectId);
  const ids = await visibleProjectIds(actor);
  const projectFilter = projectId ? { id: projectId } : ids === "all" ? {} : { id: { in: ids } };
  const [assignments, projects, plans] = await Promise.all([
    db.opsAssignment.findMany({
      where: { cancelledAt: null, startDate: { lte: to }, endDate: { gte: from }, project: projectFilter },
      include: { project: { select: { id: true, name: true, code: true } } },
      orderBy: { startDate: "asc" },
    }),
    db.opsProject.findMany({
      where: { ...projectFilter, status: { in: ["PENDING_SETUP", "ACTIVE", "ON_HOLD", "COMPLETED"] } },
      include: { phases: { orderBy: [{ sortOrder: "asc" }, { plannedStart: "asc" }] } },
      orderBy: { plannedStart: "asc" },
    }),
    db.opsDailyPlan.findMany({ where: { planDate: { gte: from, lte: to }, status: { not: "CANCELLED" }, project: projectFilter }, select: { id: true, planDate: true, status: true, projectId: true, publishedVersion: true } }),
  ]);
  const users = await getUsersBasic([...new Set(assignments.map((a) => a.userId))]);
  // Overlap detection within the window
  const overlaps = new Set<string>();
  for (let i = 0; i < assignments.length; i++)
    for (let j = i + 1; j < assignments.length; j++) {
      const a = assignments[i];
      const b = assignments[j];
      if (a.userId === b.userId && rangesOverlap(a.startDate, a.endDate, b.startDate, b.endDate)) {
        overlaps.add(a.id);
        overlaps.add(b.id);
      }
    }
  return { assignments: assignments.map((a) => ({ ...a, overlapping: overlaps.has(a.id) })), projects, plans, users };
}
