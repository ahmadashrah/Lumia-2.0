import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listSafetyProjects } from "@/modules/safety/projects";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../tabs";
import { PACKAGE_TONE, human } from "../status";

export const metadata = { title: "Project Safety" };

export default async function SafetyProjects() {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const rows = await pageData(() => listSafetyProjects(actor));
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="Project Safety" subtitle="One safety workspace per Operations project (through the OPS project connection). Only projects you can access are listed." />
      <SafetyTabs active="projects" />
      <Card padded={false}>
        {rows.length === 0 ? <div className="p-5"><EmptyState title="No projects available">The OPS project connection may be switched off, or you are not on any project.</EmptyState></div> : (
          <table className="table-base">
            <thead><tr><th>Project</th><th>Reference</th><th>Workspace items</th><th>Open hazards</th><th>Latest package</th></tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.id}>
                <td><Link className="font-medium underline" href={`/safety/projects/${p.id}`}>{p.code} · {p.name}</Link> <Badge>{human(p.status)}</Badge></td>
                <td>{p.companyReference ?? "—"}</td><td>{p.items}</td><td>{p.openHazards}</td>
                <td>{p.latestPackage ? <Badge tone={PACKAGE_TONE[p.latestPackage.status]}>v{p.latestPackage.version} · {human(p.latestPackage.status)}</Badge> : "—"}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
