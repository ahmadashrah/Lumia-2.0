import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listPlans } from "@/modules/ops/plans";
import { can } from "@/modules/platform/permissions/check";
import { addDays, todayDateOnly, toDateOnlyString, parseDateOnly } from "@/lib/dates";
import { Card, PageHeader, StatusBadge, Badge, LinkButton, EmptyState, fmtDate, buttonClass } from "@/components/ui";

export const metadata = { title: "Daily plans" };

export default async function PlansPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const actor = await requirePagePermission(["ops.plans.manage", "ops.reports.read"], "ops");
  const sp = await searchParams;
  const today = todayDateOnly();
  let from = addDays(today, -7), to = addDays(today, 7);
  try { if (sp.from) from = parseDateOnly(sp.from); if (sp.to) to = parseDateOnly(sp.to); } catch { /* defaults */ }
  const plans = await pageData(() => listPlans(actor, { from, to }));
  return (
    <>
      <PageHeader eyebrow="Operations" tone="ops" title="Daily work plans" subtitle="Draft → publish → crew acknowledges. Revisions require new acknowledgements." actions={can(actor, "ops.plans.manage") ? <LinkButton href="/ops/plans/new">New plan</LinkButton> : null} />
      <Card padded={false}>
        <form className="flex flex-wrap items-end gap-2 border-b border-slate-100 p-3 dark:border-navy-800">
          <label><span className="label">From</span><input type="date" name="from" defaultValue={toDateOnlyString(from)!} className="input" /></label>
          <label><span className="label">To</span><input type="date" name="to" defaultValue={toDateOnlyString(to)!} className="input" /></label>
          <button className={buttonClass("secondary")}>Show</button>
        </form>
        {plans.length === 0 ? <div className="p-4"><EmptyState title="No plans in this period" /></div> : (
          <table className="table-base">
            <thead><tr><th>Date</th><th>Project</th><th>Status</th><th>Tasks</th><th>Acknowledged</th></tr></thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.id}>
                  <td className="whitespace-nowrap"><Link href={`/ops/plans/${p.id}`} className="font-medium hover:underline">{fmtDate(p.planDate, { weekday: "short", day: "numeric", month: "short" }, "UTC")}</Link></td>
                  <td>{p.project.name}</td>
                  <td><StatusBadge status={p.status} />{p.publishedVersion > 1 && <Badge tone="blue" className="ms-1">v{p.publishedVersion}</Badge>}{p.status === "PUBLISHED" && p.hasUnpublishedChanges && <Badge tone="amber" className="ms-1">Unpublished edits</Badge>}</td>
                  <td className="num">{p.tasks.length}</td>
                  <td>{p.status === "PUBLISHED" ? <Badge tone={p.missingAcks.length ? "amber" : "green"}>{p.ackedCount}/{p.assigneeCount}</Badge> : "—"}{p.missingAcks.length > 0 && <div className="text-xs text-amber-700">Missing: {p.missingAcks.map((m) => m.name).join(", ")}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
