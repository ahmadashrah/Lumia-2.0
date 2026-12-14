import Link from "next/link";
import type { TdrStatus } from "@prisma/client";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listTenders, estimatorOptions, STATUS_LABEL } from "@/modules/tender/tenders";
import { can } from "@/modules/platform/permissions/check";
import { Card, EmptyState, LinkButton, PageHeader, StatusBadge, Unavailable, buttonClass } from "@/components/ui";
import { formatInZone } from "@/lib/zoned-time";
import { formatMoney } from "@/lib/money";

export const metadata = { title: "All tenders" };
const STATUSES = Object.keys(STATUS_LABEL) as TdrStatus[];

export default async function TenderList({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; estimator?: string }> }) {
  const actor = await requirePagePermission("tender.read", "tender");
  const sp = await searchParams;
  const status = sp.status && (STATUSES.includes(sp.status as TdrStatus) || sp.status === "ALL") ? (sp.status as TdrStatus | "ALL") : "OPEN";
  const [{ rows, companies, estimators: people }, estimators] = await Promise.all([pageData(() => listTenders(actor, { q: sp.q, status, estimatorId: sp.estimator || undefined })), pageData(() => estimatorOptions(actor))]);
  return (
    <>
      <PageHeader tone="tender" title="All tenders" back={{ href: "/tender", label: "Tenders" }} actions={can(actor, "tender.edit") && <LinkButton href="/tender/new">New tender</LinkButton>} />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <input name="q" defaultValue={sp.q ?? ""} placeholder="Code, project or city" className="input max-w-xs" aria-label="Search tenders" />
        <select name="status" defaultValue={status} className="input max-w-[12rem]" aria-label="Status">
          <option value="OPEN">Open (not decided)</option>
          <option value="ALL">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select name="estimator" defaultValue={sp.estimator ?? ""} className="input max-w-[12rem]" aria-label="Estimator">
          <option value="">Any estimator</option>
          {estimators.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        <button className={buttonClass("secondary")}>Filter</button>
      </form>
      <Card padded={false}>
        {rows.length === 0 ? (
          <div className="p-5"><EmptyState title="No tenders match" /></div>
        ) : (
          <table className="table-base">
            <thead><tr><th>Tender</th><th>Client</th><th>Closing</th><th>Estimator</th><th>Submitted</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td><Link href={`/tender/${t.id}`} className="font-medium hover:underline">{t.opportunity.projectName}</Link><span className="block font-mono text-xs text-slate-500">{t.code}{t.opportunity.city ? ` · ${t.opportunity.city}` : ""}</span></td>
                  <td className="text-sm">{!t.clientCompanyId ? "—" : companies === null ? <Unavailable reason="CRM lookup off" /> : (companies.get(t.clientCompanyId)?.name ?? "Unknown")}</td>
                  <td className="text-sm">{formatInZone(t.closingAt, t.closingTimezone)}</td>
                  <td className="text-sm">{t.estimatorId ? (people.find((p) => p.id === t.estimatorId)?.name ?? "Unknown") : "—"}</td>
                  <td className="text-sm">{t.submittedPrice && t.submittedCurrency ? formatMoney(t.submittedPrice, t.submittedCurrency) : "—"}</td>
                  <td><StatusBadge status={t.status} label={STATUS_LABEL[t.status]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
