import { db } from "@/lib/db";
import { todayDateOnly, toDateOnlyString } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { getUsersBasic } from "@/modules/platform/users/service";
import { opsGuard } from "./access";
import { myPlans } from "./plans";

/**
 * Everything the field employee home screen needs, derived from assignments and published plans
 * with plain conventional logic (no AI). Returns one entry per project the employee works on today.
 */
export async function fieldHome(actor: Actor, date = todayDateOnly()) {
  await opsGuard(actor, "ops.field.use", "field.home");
  const [assignments, plans, scoreAgg] = await Promise.all([
    db.opsAssignment.findMany({
      where: { userId: actor.userId!, cancelledAt: null, startDate: { lte: date }, endDate: { gte: date }, project: { status: { in: ["ACTIVE", "PENDING_SETUP", "ON_HOLD"] } } },
      include: { project: { include: { sites: { where: { active: true } }, members: { where: { removedAt: null, role: "MANAGER" } } } } },
    }),
    myPlans(actor, date),
    db.opsScoreEntry.aggregate({ where: { userId: actor.userId! }, _sum: { points: true } }),
  ]);
  const projectIds = [...new Set([...assignments.map((a) => a.projectId), ...plans.map((p) => p.snapshot.projectId)])];
  const projects = projectIds.length
    ? await db.opsProject.findMany({ where: { id: { in: projectIds } }, include: { sites: { where: { active: true } }, members: { where: { removedAt: null, role: "MANAGER" } } } })
    : [];
  const managerIds = [...new Set(projects.flatMap((p) => p.members.map((m) => m.userId)))];
  const managers = await getUsersBasic(managerIds);
  const counts = projectIds.length
    ? await Promise.all(projectIds.map(async (id) => ({ id, drawings: await db.opsDocument.count({ where: { projectId: id, archived: false, category: { in: ["DRAWING", "SPECIFICATION", "ADDENDUM"] } } }), paint: await db.opsPaintItem.count({ where: { projectId: id, archived: false } }) })))
    : [];
  const reportsToday = await db.opsReport.findMany({ where: { authorId: actor.userId!, reportDate: date }, select: { projectId: true, id: true, submittedAt: true } });

  const work = projects.map((p) => {
    const asg = assignments.find((a) => a.projectId === p.id);
    const plan = plans.find((pl) => pl.snapshot.projectId === p.id) ?? null;
    const siteId = plan?.snapshot.siteId ?? asg?.siteId ?? p.sites.find((s) => s.isPrimary)?.id ?? p.sites[0]?.id ?? null;
    const site = p.sites.find((s) => s.id === siteId) ?? null;
    return {
      projectId: p.id,
      projectName: p.name,
      projectCode: p.companyReference ?? p.code,
      status: p.status,
      site: site ? { id: site.id, name: site.name, address: [site.addressLine1, site.addressLine2, site.city, site.region, site.postalCode].filter(Boolean).join(", "), instructions: site.instructions } : null,
      managers: p.members.map((m) => managers.find((u) => u.id === m.userId)).filter(Boolean).map((u) => ({ name: u!.name, phone: u!.phone })),
      plan,
      drawings: counts.find((c) => c.id === p.id)?.drawings ?? 0,
      paintItems: counts.find((c) => c.id === p.id)?.paint ?? 0,
      reportSubmitted: reportsToday.find((r) => r.projectId === p.id) ?? null,
    };
  });
  return { date: toDateOnlyString(date)!, work, score: scoreAgg._sum.points ?? 0 };
}
