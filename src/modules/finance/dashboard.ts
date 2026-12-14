import { db } from "@/lib/db";
import { sumByCurrency } from "@/lib/money";
import { getProjectFinancials } from "./projects";

/** Read-only Finance summary for the CEO Command Centre. Totals per currency, never combined. */
export async function financeDashboardSummary() {
  const projects = await db.finProject.findMany({ where: { status: { in: ["SETUP", "ACTIVE"] } }, orderBy: { createdAt: "desc" }, take: 300 });
  const withFin = await Promise.all(projects.map(async (p) => ({ p, f: await getProjectFinancials(p.id) })));
  const sums = (pick: (f: (typeof withFin)[number]["f"]) => { toString(): string }) => sumByCurrency(withFin, (x) => pick(x.f), (x) => x.p.currency);
  const [posPending, budgetsDraft, cosDraft, expensesDraft] = await Promise.all([
    db.finInternalPo.count({ where: { status: "PENDING_APPROVAL" } }),
    db.finBudgetRevision.count({ where: { status: "DRAFT" } }),
    db.finChangeOrder.count({ where: { status: "DRAFT" } }),
    db.finExpenseDoc.count({ where: { status: "DRAFT" } }),
  ]);
  const overruns = withFin
    .filter(({ f }) => !f.overruns.isZero() || (f.budget !== null && f.actual.plus(f.commitments).greaterThan(f.budget)))
    .map(({ p, f }) => ({ id: p.id, jobNumber: p.jobNumber, name: p.name, currency: p.currency, budget: f.budget, actual: f.actual, commitments: f.commitments, poOverruns: f.overruns }));
  return {
    activeProjects: withFin.length,
    bookedSales: sums((f) => f.bookedSales),
    invoiced: sums((f) => f.invoicedTotal),
    paymentsReceived: sums((f) => f.paymentsReceived),
    outstanding: sums((f) => f.outstandingReceivable),
    overruns,
    profitability: withFin.map(({ p, f }) => ({ id: p.id, jobNumber: p.jobNumber, name: p.name, currency: p.currency, revisedContract: f.revisedContractValue, projectedGrossProfit: f.projectedGrossProfit, projectedMarginPct: f.projectedMarginPct, budgetedMarginPct: f.budgetedMarginPct })),
    pendingApprovals: { internalPos: posPending, budgetDrafts: budgetsDraft, changeOrders: cosDraft, expenseDrafts: expensesDraft },
  };
}
