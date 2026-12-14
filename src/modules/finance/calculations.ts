/**
 * Project financial calculations (FINANCIAL_RULES.md). Pure functions, decimal-exact, single currency per project:
 * every amount passed in is already in the project's currency (allocations in another currency are rejected upstream).
 */
import type { FinCostCategory } from "@prisma/client";
import { D, dec, maxZero, pct, round2, type Money, type MoneyInput } from "@/lib/money";

export const COST_CATEGORIES: FinCostCategory[] = ["LABOUR", "MATERIALS", "SUPPLIES", "EQUIPMENT", "SUBCONTRACTORS", "TRANSPORT_ACCOMMODATION", "SUPERVISION", "OTHER_DIRECT", "CONTINGENCY", "OVERHEAD_ALLOCATION"];
export const COST_CATEGORY_LABEL: Record<FinCostCategory, string> = {
  LABOUR: "Labour & payroll burden", MATERIALS: "Materials", SUPPLIES: "Supplies", EQUIPMENT: "Equipment", SUBCONTRACTORS: "Subcontractors",
  TRANSPORT_ACCOMMODATION: "Transportation & accommodation", SUPERVISION: "Supervision", OTHER_DIRECT: "Other direct costs", CONTINGENCY: "Contingency", OVERHEAD_ALLOCATION: "Approved overhead allocation",
};
/** Direct costs = every category except the approved overhead allocation (DECISIONS D-34). */
export const isDirect = (c: FinCostCategory | null | undefined) => c !== "OVERHEAD_ALLOCATION";

export interface ProjectFinancialInput {
  originalContractValue: MoneyInput;
  changeOrders: Array<{ status: string; amount: MoneyInput }>;
  /** Lines of the latest APPROVED budget revision (null = no approved budget yet). */
  approvedBudget: Array<{ category: FinCostCategory; amount: MoneyInput }> | null;
  /** Ledger entries allocated to this project (posting and reversal entries). */
  expenses: Array<{ category: FinCostCategory | null; internalPoId: string | null; amount: MoneyInput }>;
  internalPos: Array<{ id: string; status: string; subtotal: MoneyInput; category: FinCostCategory }>;
  invoices: Array<{ status: string; subtotal: MoneyInput; total: MoneyInput; holdbackAmount: MoneyInput; holdbackReleased: boolean; payments: MoneyInput[]; credits: MoneyInput[] }>;
}

export interface PoPosition { id: string; committed: Money; spent: Money; remaining: Money; overrun: Money }

export function poPosition(po: { id: string; status: string; subtotal: MoneyInput }, spent: MoneyInput): PoPosition {
  const s = round2(spent);
  const committed = round2(po.subtotal);
  // Only APPROVED POs carry an outstanding commitment. Closed / cancelled POs commit nothing further.
  const remaining = po.status === "APPROVED" ? maxZero(committed.minus(s)) : new D(0);
  const overrun = ["APPROVED", "CLOSED"].includes(po.status) ? maxZero(s.minus(committed)) : new D(0);
  return { id: po.id, committed, spent: s, remaining, overrun };
}

export function invoiceBalance(inv: { total: MoneyInput; payments: MoneyInput[]; credits: MoneyInput[] }) {
  const paid = inv.payments.reduce<Money>((a, p) => a.plus(dec(p)), new D(0));
  const credited = inv.credits.reduce<Money>((a, c) => a.plus(dec(c)), new D(0));
  return { paid: round2(paid), credited: round2(credited), balance: round2(dec(inv.total).minus(paid).minus(credited)) };
}

export function projectFinancials(i: ProjectFinancialInput) {
  const z = () => new D(0);
  const approvedCos = i.changeOrders.filter((c) => c.status === "APPROVED");
  const additions = approvedCos.reduce((a, c) => (dec(c.amount).isPositive() ? a.plus(dec(c.amount)) : a), z());
  const deductions = approvedCos.reduce((a, c) => (dec(c.amount).isNegative() ? a.plus(dec(c.amount).abs()) : a), z());
  const original = round2(i.originalContractValue);
  const revisedContractValue = round2(original.plus(additions).minus(deductions));

  const budgetByCategory = new Map<FinCostCategory, Money>();
  for (const l of i.approvedBudget ?? []) budgetByCategory.set(l.category, (budgetByCategory.get(l.category) ?? z()).plus(dec(l.amount)));
  const budget = i.approvedBudget === null ? null : round2([...budgetByCategory.values()].reduce((a, v) => a.plus(v), z()));
  const budgetedDirect = i.approvedBudget === null ? null : round2([...budgetByCategory].filter(([c]) => isDirect(c)).reduce((a, [, v]) => a.plus(v), z()));

  const actualByCategory = new Map<FinCostCategory | "UNCATEGORIZED", Money>();
  const spentByPo = new Map<string, Money>();
  for (const e of i.expenses) {
    const k = e.category ?? "UNCATEGORIZED";
    actualByCategory.set(k, (actualByCategory.get(k) ?? z()).plus(dec(e.amount)));
    if (e.internalPoId) spentByPo.set(e.internalPoId, (spentByPo.get(e.internalPoId) ?? z()).plus(dec(e.amount)));
  }
  const actual = round2([...actualByCategory.values()].reduce((a, v) => a.plus(v), z()));
  const actualDirect = round2([...actualByCategory].filter(([c]) => c === "UNCATEGORIZED" || isDirect(c)).reduce((a, [, v]) => a.plus(v), z()));

  const pos = i.internalPos.map((p) => ({ ...poPosition(p, spentByPo.get(p.id) ?? 0), category: p.category, status: p.status }));
  const commitments = round2(pos.reduce((a, p) => a.plus(p.remaining), z()));
  const directCommitments = round2(pos.filter((p) => isDirect(p.category)).reduce((a, p) => a.plus(p.remaining), z()));
  const overruns = round2(pos.reduce((a, p) => a.plus(p.overrun), z()));

  const budgetVariance = budget === null ? null : round2(budget.minus(actual));
  const remainingUncommitted = budget === null ? null : round2(budget.minus(actual).minus(commitments));
  const utilizationPct = budget === null ? null : pct(actual, budget);
  const budgetedGrossProfit = budgetedDirect === null ? null : round2(revisedContractValue.minus(budgetedDirect));
  const budgetedMarginPct = budgetedGrossProfit === null ? null : pct(budgetedGrossProfit, revisedContractValue);
  /** Projected (never "realized"): revised contract − actual direct costs − outstanding direct commitments. */
  const projectedGrossProfit = round2(revisedContractValue.minus(actualDirect).minus(directCommitments));
  const projectedMarginPct = pct(projectedGrossProfit, revisedContractValue);

  const issued = i.invoices.filter((v) => v.status === "ISSUED");
  let invoicedSubtotal = z(), invoicedTotal = z(), paid = z(), credited = z(), outstanding = z(), holdbackHeld = z(), dueNow = z();
  for (const v of issued) {
    const b = invoiceBalance(v);
    invoicedSubtotal = invoicedSubtotal.plus(dec(v.subtotal));
    invoicedTotal = invoicedTotal.plus(dec(v.total));
    paid = paid.plus(b.paid);
    credited = credited.plus(b.credited);
    outstanding = outstanding.plus(b.balance);
    const held = v.holdbackReleased ? z() : D.min(maxZero(v.holdbackAmount), maxZero(b.balance));
    holdbackHeld = holdbackHeld.plus(held);
    dueNow = dueNow.plus(maxZero(b.balance.minus(held)));
  }

  return {
    originalContractValue: original, approvedAdditions: round2(additions), approvedDeductions: round2(deductions), revisedContractValue,
    budget, budgetedDirect, budgetByCategory, actual, actualDirect, actualByCategory, commitments, overruns, pos,
    budgetVariance, remainingUncommitted, utilizationPct, budgetedGrossProfit, budgetedMarginPct, projectedGrossProfit, projectedMarginPct,
    /** Separate measures — never substituted for one another. */
    bookedSales: revisedContractValue, invoicedSubtotal: round2(invoicedSubtotal), invoicedTotal: round2(invoicedTotal), creditsIssued: round2(credited),
    paymentsReceived: round2(paid), outstandingReceivable: round2(outstanding), holdbackHeld: round2(holdbackHeld), dueNow: round2(dueNow),
  };
}
export type ProjectFinancials = ReturnType<typeof projectFinancials>;
