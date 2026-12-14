import Link from "next/link";
import type { Actor } from "@/modules/platform/context";
import type { getProject } from "@/modules/ops/projects";
import { listPlans } from "@/modules/ops/plans";
import { listReports } from "@/modules/ops/reports";
import { can } from "@/modules/platform/permissions/check";
import { addDays, todayDateOnly } from "@/lib/dates";
import { Card, StatusBadge, Badge, fmtDate, LinkButton, EmptyState } from "@/components/ui";

type Project = Awaited<ReturnType<typeof getProject>>;

export async function ActivityTab({ actor, project }: { actor: Actor; project: Project }) {
  const today = todayDateOnly();
  const [plans, reports] = await Promise.all([
    can(actor, "ops.plans.manage") || can(actor, "ops.reports.read") ? listPlans(actor, { from: addDays(today, -30), to: addDays(today, 14), projectId: project.id }) : Promise.resolve([]),
    can(actor, "ops.reports.read") ? listReports(actor, { from: addDays(today, -30), to: today, projectId: project.id }) : Promise.resolve([]),
  ]);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Daily plans (last 30 days → next 14)" actions={can(actor, "ops.plans.manage") ? <LinkButton size="sm" href={`/ops/plans/new?projectId=${project.id}`}>New plan</LinkButton> : null} padded={false}>
        {plans.length === 0 ? <div className="p-4"><EmptyState title="No plans" /></div> : (
          <ul className="divide-y divide-slate-100 dark:divide-navy-800">
            {plans.map((p) => (
              <li key={p.id} className="flex items-center justify-between px-4 py-2 text-sm">
                <Link href={`/ops/plans/${p.id}`} className="hover:underline">{fmtDate(p.planDate, { dateStyle: "full" }, "UTC")}</Link>
                <span className="flex gap-1"><StatusBadge status={p.status} />{p.status === "PUBLISHED" && <Badge tone={p.missingAcks.length ? "amber" : "green"}>{p.ackedCount}/{p.assigneeCount} ack</Badge>}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Employee reports (last 30 days)" padded={false}>
        {reports.length === 0 ? <div className="p-4"><EmptyState title="No reports" /></div> : (
          <ul className="divide-y divide-slate-100 dark:divide-navy-800">
            {reports.map((r) => (
              <li key={r.id} className="px-4 py-2 text-sm">
                <Link href={`/ops/reports/${r.id}`} className="font-medium hover:underline">{r.authorName}</Link> <span className="text-slate-500">— {fmtDate(r.reportDate, undefined, "UTC")}</span>
                {r.problems && <Badge tone="red" className="ms-2">Problem reported</Badge>}
                {r.photos.length > 0 && <Badge className="ms-1">{r.photos.length} photos</Badge>}
                <p className="line-clamp-2 text-xs text-slate-500" dir="auto">{r.workCompleted}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
