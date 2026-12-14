import { db } from "@/lib/db";
import { rangesOverlap } from "@/lib/dates";
import { getUsersBasic } from "@/modules/platform/users/service";
import { projectProgress, incompletePhases } from "./projects";
import { clientReportCounts } from "./client-reports";

/** Read-only management summary for the CEO Command Centre (no actor: the caller authorizes; nothing is stored). */
export async function opsDashboardSummary(today: Date) {
  const [byStatus, active, assignments, reportsToday, clientReports] = await Promise.all([
    db.opsProject.groupBy({ by: ["status"], _count: { _all: true } }),
    db.opsProject.findMany({ where: { status: { in: ["ACTIVE", "PENDING_SETUP"] } }, include: { phases: true }, orderBy: { name: "asc" }, take: 100 }),
    db.opsAssignment.findMany({ where: { cancelledAt: null, startDate: { lte: today }, endDate: { gte: today } }, include: { project: { select: { id: true, name: true, status: true } } } }),
    db.opsReport.findMany({ where: { reportDate: today }, select: { authorId: true, projectId: true } }),
    clientReportCounts(),
  ]);
  // Staffing conflicts today: one person assigned to overlapping work on different projects.
  const byUser = new Map<string, typeof assignments>();
  for (const a of assignments) byUser.set(a.userId, [...(byUser.get(a.userId) ?? []), a]);
  const conflictUsers = [...byUser].filter(([, xs]) => xs.some((a, i) => xs.some((b, j) => j > i && a.projectId !== b.projectId && rangesOverlap(a.startDate, a.endDate, b.startDate, b.endDate))));
  // Missing daily reports today: assigned on an active project, no report submitted for it.
  const done = new Set(reportsToday.map((r) => `${r.authorId}:${r.projectId}`));
  const missing = new Map<string, (typeof assignments)[number]>();
  for (const a of assignments) if (["ACTIVE", "PENDING_SETUP"].includes(a.project.status) && !done.has(`${a.userId}:${a.projectId}`)) missing.set(`${a.userId}:${a.projectId}`, a);
  const users = await getUsersBasic([...new Set([...conflictUsers.map(([u]) => u), ...[...missing.values()].map((m) => m.userId)])]);
  const name = (id: string) => users.find((u) => u.id === id)?.name ?? "Unknown";
  return {
    projectsByStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])) as Record<string, number>,
    activeProjects: active.map((p) => ({ id: p.id, code: p.code, name: p.name, status: p.status, companyReference: p.companyReference, progress: projectProgress(p.phases), overduePhases: incompletePhases(p.phases, today).length })),
    staffingConflicts: conflictUsers.map(([u, xs]) => ({ userId: u, name: name(u), projects: [...new Set(xs.map((x) => x.project.name))] })),
    missingReports: [...missing.values()].map((m) => ({ userId: m.userId, name: name(m.userId), projectId: m.projectId, projectName: m.project.name })),
    assignedToday: new Set(assignments.map((a) => a.userId)).size,
    clientReports,
  };
}
