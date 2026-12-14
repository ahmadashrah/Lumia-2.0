import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listAwards, HANDOVER_META } from "@/modules/tender/awards";
import { formatMoney } from "@/lib/money";
import { Card, EmptyState, PageHeader, StatusBadge, Tabs, fmtDateTime } from "@/components/ui";
import { AWARD_STATUS_LABEL, OP_STATUS_LABEL } from "../handover-labels";

export const metadata = { title: "Awards & handovers" };

const FILTERS = ["ATTENTION", "DRAFT", "CONFIRMED", "CANCELLED", "ALL"] as const;
const FILTER_LABEL: Record<(typeof FILTERS)[number], string> = { ATTENTION: "Needs attention", DRAFT: "In preparation", CONFIRMED: "Handed over", CANCELLED: "Cancelled", ALL: "All" };

export default async function AwardsPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const actor = await requirePagePermission("tender.read", "tender");
  const sp = await searchParams;
  const filter = (FILTERS as readonly string[]).includes(sp.filter ?? "") ? (sp.filter as (typeof FILTERS)[number]) : "ATTENTION";
  const rows = await pageData(() => listAwards(actor, filter));
  return (
    <>
      <PageHeader tone="tender" title="Awards & handovers" back={{ href: "/tender", label: "Tenders" }} subtitle="Awarded tenders and the delivery of each handover to Operations, CRM and Finance." />
      <Tabs active={filter} tabs={FILTERS.map((f) => ({ key: f, label: FILTER_LABEL[f], href: `/tender/awards?filter=${f}` }))} />
      <Card padded={false}>
        {rows.length === 0 ? <div className="p-6"><EmptyState title="Nothing here" /></div> : (
          <table className="table-base">
            <thead><tr><th>Tender</th><th>Reference</th><th>Value</th><th>Status</th><th>Handover</th><th>Updated</th></tr></thead>
            <tbody>
              {rows.map((a) => {
                const pending = a.operations.filter((o) => ["WAITING_MANUAL", "QUEUED", "FAILED", "SUSPENDED"].includes(o.status));
                const awaiting = a.operations.filter((o) => o.status === "SUCCEEDED" && o.receiptRequired && !o.receivedAt);
                return (
                  <tr key={a.id}>
                    <td><Link href={`/tender/${a.tenderId}/award`} className="font-medium hover:underline">{a.tender.opportunity.projectName}</Link><span className="block font-mono text-xs text-slate-500">{a.tender.code}</span></td>
                    <td className="font-mono text-xs">{a.companyReference ?? "—"}</td>
                    <td className="text-sm">{a.awardedValue && a.currency ? formatMoney(a.awardedValue, a.currency) : "—"}</td>
                    <td><StatusBadge status={a.status} label={AWARD_STATUS_LABEL[a.status]} /></td>
                    <td className="text-xs">
                      {a.status !== "CONFIRMED" ? "—" : pending.length === 0 && awaiting.length === 0 ? "Complete" : (
                        <ul className="space-y-0.5">
                          {pending.map((o) => <li key={o.id}>{HANDOVER_META[o.kind].label}: {OP_STATUS_LABEL[o.status]}</li>)}
                          {awaiting.map((o) => <li key={o.id}>{HANDOVER_META[o.kind].label}: awaiting receipt</li>)}
                        </ul>
                      )}
                    </td>
                    <td className="text-xs">{fmtDateTime(a.updatedAt)}</td>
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
