import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listClientReports } from "@/modules/ops/client-reports";
import { can } from "@/modules/platform/permissions/check";
import { Card, EmptyState, LinkButton, PageHeader, StatusBadge, Tabs, fmtDate, fmtDateTime } from "@/components/ui";
import { CLIENT_REPORT_STATUS_LABEL } from "./labels";

export const metadata = { title: "Client reports" };

const FILTERS = ["ATTENTION", "DRAFT", "APPROVED", "SENT", "ALL"] as const;
const FILTER_LABEL: Record<(typeof FILTERS)[number], string> = { ATTENTION: "Needs attention", DRAFT: "Drafts", APPROVED: "Approved", SENT: "Sent", ALL: "All" };

export default async function ClientReportsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const actor = await requirePagePermission(["ops.client_reports.prepare", "ops.client_reports.send"], "ops");
  const sp = await searchParams;
  const active = (FILTERS as readonly string[]).includes(sp.status ?? "") ? (sp.status as (typeof FILTERS)[number]) : "ATTENTION";
  const rows = await pageData(() => listClientReports(actor, { status: active === "ATTENTION" ? "ALL" : active }));
  const shown = active === "ATTENTION" ? rows.filter((r) => ["DRAFT", "APPROVED", "FAILED", "UNCERTAIN"].includes(r.status)) : rows;
  return (
    <>
      <PageHeader
        eyebrow="Operations"
        tone="ops"
        title="Client daily reports"
        subtitle="Emails to clients prepared from employee reports. Nothing is sent without explicit approval of the exact text, recipients and photos."
        actions={can(actor, "ops.client_reports.prepare") ? <LinkButton href="/ops/client-reports/new">New client report</LinkButton> : undefined}
      />
      <Tabs active={active} tabs={FILTERS.map((f) => ({ key: f, label: FILTER_LABEL[f], href: `/ops/client-reports?status=${f}` }))} />
      <Card padded={false}>
        {shown.length === 0 ? (
          <div className="p-6"><EmptyState title="No client reports here.">Prepare one from a day’s employee reports.</EmptyState></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead><tr><th>Date</th><th>Project</th><th>Subject</th><th>Prepared</th><th>Status</th><th>Updated</th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{fmtDate(r.reportDate, undefined, "UTC")}</td>
                    <td>{r.project.code} · {r.project.name}</td>
                    <td><Link className="font-medium hover:underline" href={`/ops/client-reports/${r.id}`}>{r.subject}</Link></td>
                    <td>{r.preparation === "AI" ? "AI-assisted" : "Manual"}</td>
                    <td><StatusBadge status={r.status} label={CLIENT_REPORT_STATUS_LABEL[r.status]} /></td>
                    <td className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(r.updatedAt)}</td>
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
