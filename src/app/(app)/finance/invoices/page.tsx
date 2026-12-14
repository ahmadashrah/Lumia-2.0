import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { listClientInvoices } from "@/modules/finance/receivables";
import { formatMoney, sumByCurrency } from "@/lib/money";
import { todayDateOnly } from "@/lib/dates";
import { Badge, Card, EmptyState, PageHeader, StatusBadge, Stat, fmtDate } from "@/components/ui";

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ q?: string; open?: string }> }) {
  const actor = await requirePagePermission("finance.read", "finance");
  const sp = await searchParams;
  const openOnly = sp.open !== "0";
  const rows = await listClientInvoices(actor, { q: sp.q, open: openOnly });
  const today = todayDateOnly();
  const issued = rows.filter((r) => r.status === "ISSUED");
  const balance = sumByCurrency(issued, (r) => r.balance, (r) => r.currency);
  const due = sumByCurrency(issued, (r) => r.dueNow, (r) => r.currency);
  const held = sumByCurrency(issued, (r) => r.holdbackHeld, (r) => r.currency);
  return (
    <>
      <PageHeader tone="finance" title="Client invoices & receivables" subtitle="Invoices issued from the accounting system and recorded here. Record payments and credits from each project." />
      {balance.size > 0 && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <Stat label="Outstanding receivable" value={[...balance].map(([c, v]) => formatMoney(v, c)).join(" · ")} />
          <Stat label="Due now" value={[...due].map(([c, v]) => formatMoney(v, c)).join(" · ")} />
          <Stat label="Holdback held" value={[...held].map(([c, v]) => formatMoney(v, c)).join(" · ")} />
        </div>
      )}
      <form className="mb-4 flex flex-wrap items-end gap-2" role="search">
        <label className="block"><span className="label">Search</span><input name="q" defaultValue={sp.q ?? ""} placeholder="Invoice, project, job number" className="input" /></label>
        <label className="block"><span className="label">Show</span><select name="open" defaultValue={openOnly ? "1" : "0"} className="input"><option value="1">Open balances</option><option value="0">All invoices</option></select></label>
        <button className="h-10 rounded-lg bg-navy-900 px-4 text-sm font-semibold text-white dark:bg-white dark:text-navy-900">Filter</button>
      </form>
      <Card padded={false}>
        {rows.length === 0 ? <div className="p-5"><EmptyState title={openOnly ? "No open balances" : "No invoices recorded"} /></div> : (
          <table className="table-base">
            <thead><tr><th>Invoice</th><th>Project</th><th>Issued / due</th><th className="text-end">Total</th><th className="text-end">Balance</th><th className="text-end">Holdback held</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((v) => {
                const overdue = v.status === "ISSUED" && v.dueDate && v.dueDate < today && !v.dueNow.isZero();
                return (
                  <tr key={v.id}>
                    <td className="font-mono text-sm">{v.invoiceNumber}</td>
                    <td><Link className="hover:underline" href={`/finance/projects/${v.project.id}?tab=invoices`}>{v.project.name}</Link><span className="block text-xs text-slate-500">{v.project.jobNumber}{v.project.clientName ? ` · ${v.project.clientName}` : ""}</span></td>
                    <td className="text-sm">{fmtDate(v.issueDate)}<span className="block text-xs text-slate-500">{v.dueDate ? `due ${fmtDate(v.dueDate)}` : "no due date"}</span></td>
                    <td className="text-end tabular-nums">{formatMoney(v.total, v.currency)}</td>
                    <td className="text-end tabular-nums font-semibold">{formatMoney(v.balance, v.currency)}</td>
                    <td className="text-end tabular-nums">{formatMoney(v.holdbackHeld, v.currency)}</td>
                    <td><StatusBadge status={v.status === "VOID" ? "VOID" : v.balance.isZero() ? "PAID" : "OPEN"} />{overdue && <Badge tone="red" className="ms-1">Overdue</Badge>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
