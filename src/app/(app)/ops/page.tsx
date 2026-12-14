import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { listProjects, incompletePhases, projectProgress } from "@/modules/ops/projects";
import { missingAcknowledgements } from "@/modules/ops/plans";
import { missingReports } from "@/modules/ops/reports";
import { getSchedule } from "@/modules/ops/schedule";
import { MANAGEMENT_PERMS } from "@/modules/ops/access";
import { can } from "@/modules/platform/permissions/check";
import { todayDateOnly, addDays } from "@/lib/dates";
import { Card, PageHeader, Stat, StatusBadge, LinkButton, EmptyState, Badge } from "@/components/ui";
import { ProgressBar } from "@/components/progress";

export const metadata = { title: "Operations" };

export default async function OpsHome() {
  const actor = await requirePagePermission(MANAGEMENT_PERMS, "ops");
  const today = todayDateOnly();
  const projects = await pageData(() => listProjects(actor));
  const active = projects.filter((p) => p.status === "ACTIVE" || p.status === "PENDING_SETUP" || p.status === "ON_HOLD");
  const [acks, reports, sched] = await Promise.all([
    can(actor, "ops.plans.manage") || can(actor, "ops.reports.read") ? tryData(() => missingAcknowledgements(actor, today)) : Promise.resolve(null),
    can(actor, "ops.reports.read") ? tryData(() => missingReports(actor, today)) : Promise.resolve(null),
    tryData(() => getSchedule(actor, today, addDays(today, 14))),
  ]);
  const flagged = active.map((p) => ({ p, inc: incompletePhases(p.phases) })).filter((x) => x.inc.length);
  const overlaps = sched.ok ? sched.data.assignments.filter((a) => a.overlapping) : [];
  return (
    <>
      <PageHeader eyebrow="System A" tone="ops" title="Operations" subtitle="Projects, schedules, daily plans and field reporting." actions={can(actor, "ops.projects.manage") ? <LinkButton href="/ops/projects/new">New project</LinkButton> : null} />
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat tone="ops" label="Active projects" value={projects.filter((p) => p.status === "ACTIVE").length} hint={`${projects.filter((p) => p.status === "PENDING_SETUP").length} pending setup`} href="/ops/projects" />
        <Stat tone="ops" label="Missing acknowledgements" value={acks?.ok ? acks.data.reduce((n, a) => n + a.missing.length, 0) : "—"} hint="Today's published plans" href="/ops/plans" />
        <Stat tone="ops" label="Missing reports" value={reports?.ok ? reports.data.length : "—"} hint="Assigned today, no report yet" href="/ops/reports" />
        <Stat tone="ops" label="Staffing conflicts" value={sched.ok ? new Set(overlaps.map((o) => o.userId)).size : "—"} hint="Next 14 days" href="/ops/schedule" />
      </div>
      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card title="Active projects" padded={false}>
          {active.length === 0 ? (
            <div className="p-4"><EmptyState title="No active projects">Projects arrive from awarded tenders or can be created manually.</EmptyState></div>
          ) : (
            <table className="table-base">
              <thead><tr><th>Project</th><th>Status</th><th className="w-48">Progress</th></tr></thead>
              <tbody>
                {active.map((p) => (
                  <tr key={p.id}>
                    <td><Link href={`/ops/projects/${p.id}`} className="font-medium hover:underline">{p.name}</Link><div className="text-xs text-slate-500">{p.companyReference ?? p.code}{p.sites[0] ? ` · ${p.sites[0].city}` : ""}</div></td>
                    <td><StatusBadge status={p.status} /></td>
                    <td><ProgressBar value={projectProgress(p.phases)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <div className="space-y-6">
          <Card title="Needs attention">
            <ul className="space-y-2 text-sm">
              {flagged.map(({ p, inc }) => (
                <li key={p.id} className="flex items-start justify-between gap-2"><Link className="hover:underline" href={`/ops/projects/${p.id}?tab=phases`}>{p.name}</Link><Badge tone="amber">{inc.length} overdue phase{inc.length > 1 ? "s" : ""}</Badge></li>
              ))}
              {acks?.ok && acks.data.map((a) => (
                <li key={a.planId} className="flex items-start justify-between gap-2"><Link className="hover:underline" href={`/ops/plans/${a.planId}`}>{a.project} plan v{a.version}</Link><Badge tone="amber">{a.missing.length} not acknowledged</Badge></li>
              ))}
              {reports?.ok && reports.data.slice(0, 10).map((m) => (
                <li key={m.userId + m.projectId} className="flex items-start justify-between gap-2"><span>{m.name} — {m.projectName}</span><Badge tone="red">No report</Badge></li>
              ))}
              {overlaps.length > 0 && <li className="flex justify-between"><Link href="/ops/schedule" className="hover:underline">Overlapping assignments</Link><Badge tone="red">{overlaps.length}</Badge></li>}
              {!flagged.length && !(acks?.ok && acks.data.length) && !(reports?.ok && reports.data.length) && !overlaps.length && <li className="text-slate-500">Nothing needs attention right now.</li>}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
