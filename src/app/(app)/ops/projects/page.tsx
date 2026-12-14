import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listProjects, projectProgress, incompletePhases } from "@/modules/ops/projects";
import { MANAGEMENT_PERMS } from "@/modules/ops/access";
import { can } from "@/modules/platform/permissions/check";
import { Card, PageHeader, StatusBadge, LinkButton, EmptyState, Badge, fmtDate, buttonClass } from "@/components/ui";
import { ProgressBar } from "@/components/progress";
import type { OpsProjectStatus } from "@prisma/client";

export const metadata = { title: "Projects" };
const STATUSES: OpsProjectStatus[] = ["PENDING_SETUP", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"];

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const actor = await requirePagePermission(MANAGEMENT_PERMS, "ops");
  const sp = await searchParams;
  const status = STATUSES.includes(sp.status as OpsProjectStatus) ? (sp.status as OpsProjectStatus) : undefined;
  const projects = await pageData(() => listProjects(actor, { q: sp.q, status }));
  return (
    <>
      <PageHeader eyebrow="Operations" tone="ops" title="Projects" actions={can(actor, "ops.projects.manage") ? <LinkButton href="/ops/projects/new">New project</LinkButton> : null} />
      <Card padded={false}>
        <form className="flex flex-wrap gap-2 border-b border-slate-100 p-3 dark:border-navy-800">
          <input name="q" defaultValue={sp.q} placeholder="Search name, OPS code or AP reference" className="input max-w-sm" />
          <select name="status" defaultValue={status ?? ""} className="input max-w-[200px]">
            <option value="">All statuses</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
          </select>
          <button className={buttonClass("secondary")}>Filter</button>
        </form>
        {projects.length === 0 ? (
          <div className="p-4"><EmptyState title="No projects found" /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead><tr><th>Project</th><th>Reference</th><th>Status</th><th>Planned</th><th>Sites</th><th className="w-44">Progress</th></tr></thead>
              <tbody>
                {projects.map((p) => {
                  const inc = incompletePhases(p.phases).length;
                  return (
                    <tr key={p.id}>
                      <td><Link href={`/ops/projects/${p.id}`} className="font-medium hover:underline">{p.name}</Link>{inc > 0 && <Badge tone="amber" className="ms-2">{inc} overdue</Badge>}</td>
                      <td className="font-mono text-xs">{p.companyReference ?? <span className="text-slate-400">—</span>}<div className="text-slate-400">{p.code}</div></td>
                      <td><StatusBadge status={p.status} /></td>
                      <td className="text-xs whitespace-nowrap">{fmtDate(p.plannedStart, undefined, "UTC")} → {fmtDate(p.plannedEnd, undefined, "UTC")}</td>
                      <td className="num">{p.sites.length}</td>
                      <td><ProgressBar value={projectProgress(p.phases)} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
