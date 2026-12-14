import { COST_CATEGORIES, COST_CATEGORY_LABEL } from "@/modules/finance/calculations";
import { formatMoney, formatPct, type Money } from "@/lib/money";
import { Unavailable } from "@/components/ui";

export const CATEGORY_OPTIONS = COST_CATEGORIES.map((c) => ({ key: c, label: COST_CATEGORY_LABEL[c] }));
export { COST_CATEGORY_LABEL };
export const PROJECT_STATUS_LABEL: Record<string, string> = { SETUP: "Setup", ACTIVE: "Active", CLOSED_OUT: "Closed out" };
export const PO_STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", PENDING_APPROVAL: "Awaiting approval", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Cancelled", CLOSED: "Closed" };
export const DOC_TYPE_LABEL: Record<string, string> = { SUPPLIER_INVOICE: "Supplier invoice", PAYROLL: "Payroll journal", RECEIPT: "Receipt", OTHER: "Other expense" };

/** Money cell: a null value means "not available" (e.g. no approved budget) — never shown as zero. */
export function Amt({ v, c, reason = "No approved budget" }: { v: Money | null | undefined; c: string; reason?: string }) {
  if (v === null || v === undefined) return <Unavailable reason={reason} />;
  return <span className={`tabular-nums ${v.isNegative() ? "text-red-700 dark:text-red-300" : ""}`}>{formatMoney(v, c)}</span>;
}
export function Pct({ v }: { v: Money | null }) {
  return <span className="tabular-nums" title={v === null ? "Not applicable: the denominator is zero" : undefined}>{formatPct(v)}</span>;
}
