import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listFinProjects } from "@/modules/finance/projects";
import { can } from "@/modules/platform/permissions/check";
import { Card, EmptyState, LinkButton, PageHeader, StatusBadge, buttonClass } from "@/components/ui";
import { Amt, Pct, PROJECT_STATUS_LABEL } from "../shared";

export const metadata = { title: "Financial projects" };

export default async function FinProjects({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const actor = await requirePagePermission("finance.read", "finance");
  const sp = await searchParams;
  const rows = await pageData(() => listFinProjects(actor, { q: sp.q, status: sp.status || "ALL" }));
  return (
    <>
      <PageHeader tone="finance" title="Financial projects" back={{ href: "/finance", label: "Finance" }} actions={can(actor, "finance.edit") && <LinkButton href="/finance/projects/new">New financial project</LinkButton>} />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <input name="q" defaultValue={sp.q ?? ""} placeholder="Name, job number, reference, client" className="input max-w-xs" aria-label="Search" />
        <select name="status" defaultValue={sp.status ?? "ALL"} className="input max-w-[12rem]" aria-label="Status"><option value="ALL">All statuses</option>{Object.entries(PROJECT_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className={buttonClass("secondary")}>Filter</button>
      </form>
      <Card padded={false}>
        {rows.length === 0 ? <div className="p-5"><EmptyState title="No financial projects" /></div> : (
          <div className="overflow-x-auto">
            <table className="table-base min-w-[1000px]">
              <thead><tr><th>Project</th><th className="text-end">Revised contract</th><th className="text-end">Budget</th><th className="text-end">Actual</th><th className="text-end">Commitments</th><th className="text-end">Projected GP</th><th className="text-end">Outstanding A/R</th><th>Status</th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td><Link href={`/finance/projects/${p.id}`} className="font-medium hover:underline">{p.name}</Link><span className="block font-mono text-xs text-slate-500">{p.jobNumber}{p.companyReference ? ` · ${p.companyReference}` : ""} · {p.currency}</span></td>
                    <td className="text-end"><Amt v={p.financials.revisedContractValue} c={p.currency} /></td>
                    <td className="text-end"><Amt v={p.financials.budget} c={p.currency} /></td>
                    <td className="text-end"><Amt v={p.financials.actual} c={p.currency} /></td>
                    <td className="text-end"><Amt v={p.financials.commitments} c={p.currency} /></td>
                    <td className="text-end"><Amt v={p.financials.projectedGrossProfit} c={p.currency} /> <span className="block text-xs text-slate-500"><Pct v={p.financials.projectedMarginPct} /></span></td>
                    <td className="text-end"><Amt v={p.financials.outstandingReceivable} c={p.currency} /></td>
                    <td><StatusBadge status={p.status === "SETUP" ? "PENDING_SETUP" : p.status === "CLOSED_OUT" ? "CLOSED" : "ACTIVE"} label={PROJECT_STATUS_LABEL[p.status]} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
