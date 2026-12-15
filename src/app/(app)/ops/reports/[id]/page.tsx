import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getReport } from "@/modules/ops/reports";
import { Card, PageHeader, Badge, fmtDate, fmtDateTime } from "@/components/ui";

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("ops.reports.read", "ops");
  const { id } = await params;
  const r = await pageData(() => getReport(actor, id));
  return (
    <>
      <PageHeader back={{ href: "/ops/reports", label: "Reports" }} eyebrow={r.project.name} tone="ops" title={`${r.authorName} — ${fmtDate(r.reportDate, { dateStyle: "full" }, "UTC")}`} subtitle={`Submitted ${fmtDateTime(r.submittedAt)} · language: ${r.language}`} actions={r.currentRevision > 1 ? <Badge tone="amber">Revised {r.currentRevision - 1}×</Badge> : <Badge tone="green">Original</Badge>} />
      <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
        <div className="space-y-4">
          {r.revisions.slice().reverse().map((rev) => (
            <Card key={rev.id} title={rev.revision === 1 ? "Original submission" : `Revision ${rev.revision}`} subtitle={`${fmtDateTime(rev.editedAt)}${rev.reason && rev.revision > 1 ? ` — “${rev.reason}”` : ""}`}>
              <dl className="space-y-3 text-sm" dir="auto">
                <div><dt className="label">Work completed</dt><dd className="whitespace-pre-line">{rev.workCompleted}</dd></div>
                {rev.workRemaining && <div><dt className="label">Work remaining</dt><dd className="whitespace-pre-line">{rev.workRemaining}</dd></div>}
                {rev.problems && <div><dt className="label text-red-600">Problems</dt><dd className="whitespace-pre-line">{rev.problems}</dd></div>}
                {rev.materialsNeeded && <div><dt className="label">Materials / equipment needed</dt><dd className="whitespace-pre-line">{rev.materialsNeeded}</dd></div>}
                {rev.notes && <div><dt className="label">Notes</dt><dd className="whitespace-pre-line">{rev.notes}</dd></div>}
              </dl>
            </Card>
          ))}
        </div>
        <Card title={`Photos (${r.photos.length})`}>
          <div className="grid grid-cols-2 gap-2">
            {r.photos.map((p) => (
              <a key={p.id} href={`/api/files/${p.fileId}?inline=1`} target="_blank" rel="noopener">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/files/${p.fileId}?inline=1`} alt={p.caption ?? "Report photo"} className="aspect-square w-full rounded-md object-cover" loading="lazy" />
              </a>
            ))}
            {r.photos.length === 0 && <p className="text-sm text-slate-500">No photos.</p>}
          </div>
        </Card>
      </div>
    </>
  );
}
