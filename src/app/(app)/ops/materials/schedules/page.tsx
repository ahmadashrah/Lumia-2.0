import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listSchedules } from "@/modules/ops/paint-schedules";
import { Badge, Card, EmptyState, PageHeader, fmtDateTime } from "@/components/ui";
import { MsTabs } from "../tabs";

export const metadata = { title: "Project paint schedules" };

export default async function Schedules() {
  const actor = await requirePagePermission(["ops.paint_schedules.manage", "ops.drawdowns.manage", "ops.ai.paint_extraction"], "ops");
  const rows = await pageData(() => listSchedules(actor));
  return (
    <>
      <PageHeader eyebrow="Operations · Materials & Submittals" tone="ops" title="Project Paint Schedules" subtitle="Select a project's drawings and specifications, review the entries beside the source documents, then approve." />
      <MsTabs active="schedules" />
      {rows.length === 0 ? <Card><EmptyState title="No projects available" /></Card> : (
        <Card padded={false}>
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead><tr><th>Project</th><th>Documents</th><th>Entries</th><th>Needs attention</th><th>Status</th></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td><Link href={`/ops/materials/schedules/${p.id}`} className="font-medium text-ops hover:underline">{p.code} · {p.name}</Link>{p.reference && <span className="ms-2 font-mono text-xs text-slate-500">{p.reference}</span>}</td>
                    <td>{p.sources}</td>
                    <td>{p.accepted} accepted{p.pending ? ` · ${p.pending} to review` : ""}</td>
                    <td>{p.issues ? <Badge tone="amber">{p.issues}</Badge> : "—"}</td>
                    <td>{p.status === "APPROVED" ? <Badge tone="green">Approved {fmtDateTime(p.approvedAt)}</Badge> : p.status ? <Badge tone="blue">Draft</Badge> : <span className="text-slate-500">Not started</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
