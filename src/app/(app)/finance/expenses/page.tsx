import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { listExpenseDocs } from "@/modules/finance/expenses";
import { can } from "@/modules/platform/permissions/check";
import { formatMoney } from "@/lib/money";
import { Card, EmptyState, LinkButton, PageHeader, StatusBadge, fmtDate } from "@/components/ui";
import { DOC_TYPE_LABEL } from "../shared";

const FILTERS = [["ALL", "All"], ["DRAFT", "Drafts"], ["POSTED", "Posted"], ["REVERSED", "Reversed"]] as const;

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; period?: string }> }) {
  const actor = await requirePagePermission("finance.read", "finance");
  const sp = await searchParams;
  const status = (sp.status ?? "ALL") as "ALL";
  const rows = await listExpenseDocs(actor, { status, q: sp.q, periodKey: sp.period || undefined });
  return (
    <>
      <PageHeader tone="finance" title="Expenses" subtitle="Supplier invoices, payroll journals and receipts, split across projects and company overhead. Posted documents are corrected only by reversal." actions={can(actor, "finance.edit") && <LinkButton href="/finance/expenses/new">Record expense</LinkButton>} />
      <form className="mb-4 flex flex-wrap items-end gap-2" role="search">
        <label className="block"><span className="label">Search</span><input name="q" defaultValue={sp.q ?? ""} placeholder="Number, supplier, description" className="input" /></label>
        <label className="block"><span className="label">Period</span><input name="period" type="month" defaultValue={sp.period ?? ""} className="input" /></label>
        <label className="block"><span className="label">Status</span><select name="status" defaultValue={status} className="input">{FILTERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <button className="h-10 rounded-lg bg-navy-900 px-4 text-sm font-semibold text-white dark:bg-white dark:text-navy-900">Filter</button>
      </form>
      <Card padded={false}>
        {rows.length === 0 ? <div className="p-5"><EmptyState title="No expense documents" /></div> : (
          <table className="table-base">
            <thead><tr><th>Date</th><th>Document</th><th>Supplier</th><th>Period</th><th className="text-end">Subtotal</th><th className="text-end">Tax</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td className="text-sm">{fmtDate(d.documentDate)}</td>
                  <td><Link className="font-medium hover:underline" href={`/finance/expenses/${d.id}`}>{DOC_TYPE_LABEL[d.type]} {d.documentNumber ?? ""}</Link>{d.description && <span className="block max-w-sm truncate text-xs text-slate-500">{d.description}</span>}</td>
                  <td className="text-sm">{d.supplierName ?? "—"}</td>
                  <td className="font-mono text-xs">{d.periodKey}</td>
                  <td className="text-end tabular-nums">{formatMoney(d.subtotal, d.currency)}</td>
                  <td className="text-end tabular-nums text-slate-500">{formatMoney(d.tax, d.currency)}</td>
                  <td><StatusBadge status={d.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
