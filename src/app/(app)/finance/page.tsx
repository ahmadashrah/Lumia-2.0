import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listFinProjects } from "@/modules/finance/projects";
import { listInternalPos } from "@/modules/finance/purchasing";
import { listClientInvoices } from "@/modules/finance/receivables";
import { overheadSummary } from "@/modules/finance/expenses";
import { can } from "@/modules/platform/permissions/check";
import { sumByCurrency, formatMoney } from "@/lib/money";
import { todayDateOnly } from "@/lib/dates";
import { Card, EmptyState, LinkButton, PageHeader, StatusBadge, fmtDate } from "@/components/ui";
import { PO_STATUS_LABEL } from "./shared";

export const metadata = { title: "Finance" };

export default async function FinanceHome() {
  const actor = await requirePagePermission("finance.read", "finance");
  const today = todayDateOnly();
  const year = today.getUTCFullYear();
  const [projects, pending, open, overhead] = await Promise.all([
    pageData(() => listFinProjects(actor, { status: "ALL" })),
    pageData(() => listInternalPos(actor, { status: "PENDING_APPROVAL" })),
    pageData(() => listClientInvoices(actor, { open: true })),
    pageData(() => overheadSummary(actor, `${year}-01`, `${year}-12`)),
  ]);
  const active = projects.filter((p) => p.status !== "CLOSED_OUT");
  const sums = (f: (p: (typeof active)[number]) => { toString(): string }) => sumByCurrency(active, f, (p) => p.currency);
  const metrics: Array<[string, Map<string, { toString(): string }>]> = [
    ["Booked sales (contract + approved changes)", sums((p) => p.financials.bookedSales)],
    ["Invoiced (incl. tax)", sums((p) => p.financials.invoicedTotal)],
    ["Payments received", sums((p) => p.financials.paymentsReceived)],
    ["Outstanding receivables", sums((p) => p.financials.outstandingReceivable)],
    ["Actual project costs", sums((p) => p.financials.actual)],
    ["Outstanding commitments (internal POs)", sums((p) => p.financials.commitments)],
  ];
  const overdue = open.filter((v) => v.dueDate && v.dueDate < today && !v.dueNow.isZero());
  return (
    <>
      <PageHeader tone="finance" title="Finance" subtitle="Internal project cost control. Totals are shown per currency and never combined." actions={can(actor, "finance.edit") && <><LinkButton href="/finance/projects/new">New financial project</LinkButton><LinkButton href="/finance/expenses/new" variant="secondary">Record expense</LinkButton></>} />
      <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {metrics.map(([label, m]) => (
          <Card key={label} title={label}>
            {m.size === 0 ? <p className="text-sm text-slate-500">No active projects.</p> : <ul className="space-y-1 text-lg font-semibold tabular-nums">{[...m].map(([c, v]) => <li key={c}>{formatMoney(v, c)}</li>)}</ul>}
          </Card>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Internal POs awaiting approval" padded={false} actions={<Link className="text-sm text-blue-700 hover:underline dark:text-blue-300" href="/finance/purchase-orders?status=PENDING_APPROVAL">All</Link>}>
          {pending.length === 0 ? <div className="p-5"><EmptyState title="Nothing awaiting approval" /></div> : (
            <table className="table-base">
              <thead><tr><th>PO</th><th>Project</th><th>Supplier</th><th className="text-end">Total</th></tr></thead>
              <tbody>{pending.slice(0, 10).map((p) => <tr key={p.id}><td className="font-mono text-xs">{p.number}</td><td><Link className="hover:underline" href={`/finance/projects/${p.project.id}?tab=purchasing`}>{p.project.jobNumber}</Link></td><td>{p.supplierName}</td><td className="text-end tabular-nums">{formatMoney(p.total, p.currency)}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
        <Card title="Overdue client invoices" padded={false} actions={<Link className="text-sm text-blue-700 hover:underline dark:text-blue-300" href="/finance/invoices">Receivables</Link>}>
          {overdue.length === 0 ? <div className="p-5"><EmptyState title="No overdue invoices" /></div> : (
            <table className="table-base">
              <thead><tr><th>Invoice</th><th>Project</th><th>Due</th><th className="text-end">Due now</th></tr></thead>
              <tbody>{overdue.slice(0, 10).map((v) => <tr key={v.id}><td className="font-mono text-xs">{v.invoiceNumber}</td><td><Link className="hover:underline" href={`/finance/projects/${v.project.id}?tab=invoices`}>{v.project.jobNumber}</Link></td><td className="text-sm">{fmtDate(v.dueDate)}</td><td className="text-end tabular-nums">{formatMoney(v.dueNow, v.currency)}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
        <Card title={`Company overhead ${year}`} subtitle="Separate from direct project costs." padded={false} actions={<Link className="text-sm text-blue-700 hover:underline dark:text-blue-300" href="/finance/settings">Categories</Link>}>
          {overhead.rows.length === 0 ? <div className="p-5"><EmptyState title="No overhead expenses posted this year" /></div> : (
            <table className="table-base">
              <thead><tr><th>Category</th><th className="text-end">Posted</th></tr></thead>
              <tbody>{overhead.rows.map((r) => <tr key={r.id}><td>{r.name}</td><td className="text-end tabular-nums">{[...r.totals].map(([c, v]) => formatMoney(v, c)).join(" · ")}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
        <Card title="Projects in setup" padded={false}>
          {projects.filter((p) => p.status === "SETUP").length === 0 ? <div className="p-5"><EmptyState title="None" /></div> : (
            <ul className="divide-y divide-slate-100 dark:divide-navy-800">{projects.filter((p) => p.status === "SETUP").map((p) => <li key={p.id} className="flex items-center justify-between px-5 py-3 text-sm"><Link className="font-medium hover:underline" href={`/finance/projects/${p.id}`}>{p.jobNumber} — {p.name}</Link><StatusBadge status="PENDING_SETUP" label="Setup" /></li>)}</ul>
          )}
        </Card>
      </div>
      <p className="mt-6 text-xs text-slate-500">PO statuses: {Object.values(PO_STATUS_LABEL).join(" · ")}. LUMIA does not issue invoices, purchase, pay, or connect to banks, QuickBooks or payroll.</p>
    </>
  );
}
