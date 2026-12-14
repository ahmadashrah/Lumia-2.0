import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listReports, missingReports } from "@/modules/ops/reports";
import { addDays, todayDateOnly, toDateOnlyString, parseDateOnly } from "@/lib/dates";
import { Card, PageHeader, Badge, EmptyState, fmtDate, fmtDateTime, buttonClass } from "@/components/ui";

export const metadata = { title: "Employee reports" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const actor = await requirePagePermission("ops.reports.read", "ops");
  const sp = await searchParams;
  const today = todayDateOnly();
  let from = addDays(today, -7), to = today;
  try { if (sp.from) from = parseDateOnly(sp.from); if (sp.to) to = parseDateOnly(sp.to); } catch { /* defaults */ }
  const [reports, missing] = await Promise.all([pageData(() => listReports(actor, { from, to })), pageData(() => missingReports(actor, today))]);
  return (
    <>
      <PageHeader eyebrow="Operations" tone="ops" title="Employee daily reports" subtitle="Original submissions are preserved; revisions are kept alongside." />
      {missing.length > 0 && (
        <Card title={`Missing today (${missing.length})`} className="mb-6">
          <div className="flex flex-wrap gap-2">{missing.map((m) => <Badge key={m.userId + m.projectId} tone="red">{m.name} — {m.projectName}</Badge>)}</div>
        </Card>
      )}
      <Card padded={false}>
        <form className="flex flex-wrap items-end gap-2 border-b border-slate-100 p-3 dark:border-navy-800">
          <label><span className="label">From</span><input type="date" name="from" defaultValue={toDateOnlyString(from)!} className="input" /></label>
          <label><span className="label">To</span><input type="date" name="to" defaultValue={toDateOnlyString(to)!} className="input" /></label>
          <button className={buttonClass("secondary")}>Show</button>
        </form>
        {reports.length === 0 ? <div className="p-4"><EmptyState title="No reports in this period" /></div> : (
          <table className="table-base">
            <thead><tr><th>Date</th><th>Employee</th><th>Project</th><th>Summary</th><th>Flags</th></tr></thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap"><Link className="font-medium hover:underline" href={`/ops/reports/${r.id}`}>{fmtDate(r.reportDate, undefined, "UTC")}</Link><div className="text-xs text-slate-400">{fmtDateTime(r.submittedAt)}</div></td>
                  <td>{r.authorName}</td>
                  <td>{r.project.name}</td>
                  <td className="max-w-md"><p className="line-clamp-2 text-sm" dir="auto">{r.workCompleted}</p></td>
                  <td className="space-x-1 whitespace-nowrap">{r.language !== "en" && <Badge>{r.language.toUpperCase()}</Badge>}{r.problems && <Badge tone="red">Problem</Badge>}{r.photos.length > 0 && <Badge>{r.photos.length} 📷</Badge>}{r.currentRevision > 1 && <Badge tone="amber">Revised</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
