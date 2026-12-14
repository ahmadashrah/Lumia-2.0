/**
 * Estimate calculation — conventional arithmetic only (no AI pricing). Shared by the server (stored totals)
 * and the browser (live preview), so both always agree.
 *
 *   line amount      = quantity × unit cost                       (rounded to cents)
 *   direct cost      = Σ line amounts (labour + materials + equipment + subcontractors)
 *   overhead         = direct cost × overhead % ÷ 100   or a fixed amount
 *   total cost       = direct cost + overhead
 *   markup           = total cost × markup % ÷ 100
 *   calculated bid   = total cost + markup
 *   bid price        = estimator's manual bid price, if entered, otherwise the calculated bid
 *   profit           = bid price − total cost
 *   margin %         = profit ÷ bid price × 100        (n/a when bid price is 0)
 *   effective markup = profit ÷ total cost × 100       (n/a when total cost is 0)
 */
import { D, dec, pct, round2, type Money, type MoneyInput } from "@/lib/money";

export const LINE_CATEGORIES = ["LABOUR", "MATERIALS", "EQUIPMENT", "SUBCONTRACTOR"] as const;
export type LineCategory = (typeof LINE_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<LineCategory, string> = { LABOUR: "Labour", MATERIALS: "Materials", EQUIPMENT: "Equipment", SUBCONTRACTOR: "Subcontractors" };

export interface EstimateInput {
  lines: Array<{ category: LineCategory; quantity: MoneyInput; unitCost: MoneyInput }>;
  overheadMode: "PERCENT" | "FIXED";
  overheadValue: MoneyInput;
  markupPercent: MoneyInput;
  manualBidPrice?: MoneyInput | null;
}

export interface EstimateTotals {
  byCategory: Record<LineCategory, Money>;
  lineAmounts: Money[];
  directCost: Money;
  overheadAmount: Money;
  totalCost: Money;
  markupAmount: Money;
  calculatedBid: Money;
  bidPrice: Money;
  manualBid: boolean;
  profit: Money;
  marginPercent: Money | null;
  effectiveMarkupPercent: Money | null;
}

export function lineAmount(quantity: MoneyInput, unitCost: MoneyInput): Money {
  return round2(dec(quantity).times(dec(unitCost)));
}

export function calculateEstimate(input: EstimateInput): EstimateTotals {
  const byCategory = Object.fromEntries(LINE_CATEGORIES.map((c) => [c, new D(0)])) as Record<LineCategory, Money>;
  const lineAmounts = input.lines.map((l) => {
    const a = lineAmount(l.quantity, l.unitCost);
    byCategory[l.category] = byCategory[l.category].plus(a);
    return a;
  });
  const directCost = round2(lineAmounts.reduce<Money>((s, a) => s.plus(a), new D(0)));
  const overheadAmount = round2(input.overheadMode === "FIXED" ? dec(input.overheadValue) : directCost.times(dec(input.overheadValue)).dividedBy(100));
  const totalCost = round2(directCost.plus(overheadAmount));
  const markupAmount = round2(totalCost.times(dec(input.markupPercent)).dividedBy(100));
  const calculatedBid = round2(totalCost.plus(markupAmount));
  const manual = input.manualBidPrice !== null && input.manualBidPrice !== undefined && input.manualBidPrice !== "";
  const bidPrice = manual ? round2(input.manualBidPrice) : calculatedBid;
  const profit = round2(bidPrice.minus(totalCost));
  return { byCategory, lineAmounts, directCost, overheadAmount, totalCost, markupAmount, calculatedBid, bidPrice, manualBid: manual, profit, marginPercent: pct(profit, bidPrice), effectiveMarkupPercent: pct(profit, totalCost) };
}
