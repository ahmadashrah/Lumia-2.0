import { db } from "@/lib/db";
import { handoverSummary } from "./awards";

/** Read-only Tender summary for the CEO Command Centre. */
export async function tenderDashboardSummary(now: Date) {
  const horizon = new Date(now.getTime() + 14 * 86_400_000);
  const [byStatus, upcoming, overdue, pendingAwards, handovers] = await Promise.all([
    db.tdrTender.groupBy({ by: ["status"], _count: { _all: true } }),
    db.tdrTender.findMany({ where: { status: { in: ["INVITED", "IN_PROGRESS"] }, closingAt: { gte: now, lte: horizon } }, include: { opportunity: { select: { projectName: true } } }, orderBy: { closingAt: "asc" }, take: 20 }),
    db.tdrTender.count({ where: { status: { in: ["INVITED", "IN_PROGRESS"] }, closingAt: { lt: now } } }),
    db.tdrAward.findMany({ where: { status: "DRAFT" }, include: { tender: { select: { id: true, code: true, opportunity: { select: { projectName: true } } } } }, orderBy: { updatedAt: "desc" }, take: 20 }),
    handoverSummary(),
  ]);
  return {
    byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])) as Record<string, number>,
    upcomingDeadlines: upcoming.map((t) => ({ id: t.id, code: t.code, projectName: t.opportunity.projectName, closingAt: t.closingAt, closingTimezone: t.closingTimezone })),
    overdueOpen: overdue,
    pendingAwards: pendingAwards.map((a) => ({ id: a.id, tenderId: a.tenderId, code: a.tender.code, projectName: a.tender.opportunity.projectName, updatedAt: a.updatedAt })),
    handovers,
  };
}
