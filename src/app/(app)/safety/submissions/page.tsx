import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listPackages } from "@/modules/safety/projects";
import { Badge, Card, EmptyState, PageHeader, fmtDateTime } from "@/components/ui";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../tabs";
import { PACKAGE_TONE, SEND_TONE, human } from "../status";

export const metadata = { title: "Document Submissions" };

export default async function Submissions() {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const rows = await pageData(() => listPackages(actor));
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="Document Submissions" subtitle="Project safety packages and the emails that delivered them. Nothing is sent without a person approving the exact package, recipients and text." />
      <SafetyTabs active="submissions" />
      <Card padded={false}>
        {rows.length === 0 ? <div className="p-5"><EmptyState title="No packages yet">Create one from a project&apos;s safety workspace.</EmptyState></div> : (
          <table className="table-base">
            <thead><tr><th>Package</th><th>Project</th><th>Status</th><th>Created</th><th>Emails</th></tr></thead>
            <tbody>{rows.map((k) => (
              <tr key={k.id}>
                <td><Link className="font-medium underline" href={`/safety/submissions/${k.id}`}>{k.code} v{k.version}</Link><p className="text-xs text-slate-500">{k.title}</p></td>
                <td>{k.project.code} · {k.project.name}</td>
                <td><Badge tone={PACKAGE_TONE[k.status]}>{human(k.status)}</Badge></td>
                <td>{fmtDateTime(k.createdAt)}</td>
                <td>{k.sends.length === 0 ? "—" : k.sends.map((s) => <Badge key={s.id} tone={SEND_TONE[s.sendState]}>{human(s.sendState)}</Badge>)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
