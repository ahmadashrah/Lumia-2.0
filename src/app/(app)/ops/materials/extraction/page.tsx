import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listExtractionRuns } from "@/modules/ops/extraction";
import { isSwitchOn } from "@/modules/platform/switches/service";
import { aiProviderView } from "@/modules/platform/providers/ai";
import { Badge, Card, EmptyState, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { MsTabs } from "../tabs";

export const metadata = { title: "AI colour extraction" };

export default async function Extraction() {
  const actor = await requirePagePermission(["ops.ai.paint_extraction", "ops.paint_schedules.manage"], "ops");
  const [runs, on, provider] = await Promise.all([pageData(() => listExtractionRuns(actor)), isSwitchOn("ai.ops.colour_extraction"), aiProviderView()]);
  return (
    <>
      <PageHeader eyebrow="Operations · Materials & Submittals" tone="ops" title="AI Colour Extraction" subtitle="Optional help reading paint schedules from drawings and specifications you select. Every entry is reviewed by a person; the AI never approves, orders or sends anything." />
      <MsTabs active="extraction" />
      <div className="mb-4">
        {on ? <Notice tone="success" title="AI colour extraction is ON">Provider: {provider ? `${provider.name} (${provider.kind}${provider.model ? `, ${provider.model}` : ""})` : "none active — extraction will be refused"}. Requests are made from a project&apos;s paint schedule page.</Notice>
          : <Notice tone="info" title="AI colour extraction is OFF (default)">Paint schedules are entered and reviewed manually. Only the CEO can switch this on in Administration → System switches.</Notice>}
      </div>
      <Card title="Recent extraction runs" subtitle="Each run records the requesting user, the exact document versions, provider, model and prompt version.">
        {runs.length === 0 ? <EmptyState title="No extraction runs yet">Open a project under <Link className="text-ops hover:underline" href="/ops/materials/schedules">Project Paint Schedules</Link> to select documents.</EmptyState> : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead><tr><th>When</th><th>Project</th><th>Documents</th><th>Result</th><th>Provider / model / prompt</th></tr></thead>
              <tbody>{runs.map((r) => (
                <tr key={r.id}>
                  <td>{fmtDateTime(r.createdAt)}</td>
                  <td><Link className="text-ops hover:underline" href={`/ops/materials/schedules/${r.schedule.projectId}`}>{r.schedule.project.code} · {r.schedule.project.name}</Link></td>
                  <td className="text-xs">{(r.sources as { title: string; version: number }[]).map((s) => `${s.title} v${s.version}`).join(", ")}</td>
                  <td>{r.status === "SUCCEEDED" ? <Badge tone="green">{r.itemCount} proposals</Badge> : <Badge tone="red">{r.status}</Badge>}{r.error && <p className="text-xs text-red-700">{r.error}</p>}</td>
                  <td className="text-xs">{r.provider} · {r.model} · {r.promptVersion}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
