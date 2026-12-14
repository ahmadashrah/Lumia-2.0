import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { jobStatusCounts, listJobs } from "@/modules/platform/jobs/service";
import { messageStatusCounts } from "@/modules/platform/messages/service";
import { Card, EmptyState, Notice, PageHeader, StatusBadge, Tabs, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { runQueueNowAction } from "../integration-actions";
import { JOB_STATUS_LABEL, KIND_LABEL } from "../integration-labels";

export const metadata = { title: "Integration jobs" };
const FILTERS = ["ATTENTION", "PENDING", "RUNNING", "SUCCEEDED", "FAILED", "SUSPENDED", "CANCELLED", "ALL"] as const;

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const actor = await requirePagePermission("platform.jobs.manage");
  const sp = await searchParams;
  const status = (FILTERS as readonly string[]).includes(sp.status ?? "") ? sp.status! : "ATTENTION";
  const [rows, counts, msgCounts] = await Promise.all([
    status === "ATTENTION" ? pageData(async () => (await listJobs(actor, {})).filter((j) => j.status === "FAILED" || j.status === "SUSPENDED")) : pageData(() => listJobs(actor, { status })),
    jobStatusCounts(),
    messageStatusCounts(),
  ]);
  const msgAttention = (msgCounts.UNCERTAIN ?? 0) + (msgCounts.FAILED ?? 0) + (msgCounts.SUSPENDED ?? 0);
  return (
    <>
      <PageHeader eyebrow="Administration" title="Integration jobs" subtitle="Every handover and transfer between modules runs as a recorded job: idempotent, retried within limits, and suspended — never replayed silently — when a switch is off." />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <ActionForm action={runQueueNowAction}>
          <SubmitButton variant="secondary" size="sm">Process queue now</SubmitButton>
        </ActionForm>
        <span className="text-xs text-slate-500">The background worker (<code>npm run worker</code>) processes the queue automatically. Switches and the emergency shutdown still apply.</span>
        <Link href="/admin/messages" className="ms-auto text-sm text-blue-700 hover:underline dark:text-blue-300">Outbound messages{msgAttention ? ` (${msgAttention} need attention)` : ""}</Link>
      </div>
      {(counts.SUSPENDED ?? 0) > 0 && <div className="mb-4"><Notice tone="warn" title={`${counts.SUSPENDED} suspended job(s)`}>Suspended jobs wait for a person to resume or cancel them. Turning a switch back on does not replay them.</Notice></div>}
      <Tabs
        active={status}
        tabs={FILTERS.map((f) => ({ key: f, label: f === "ATTENTION" ? "Needs attention" : f === "ALL" ? "All" : JOB_STATUS_LABEL[f], href: `/admin/jobs?status=${f}`, count: f === "ATTENTION" ? (counts.FAILED ?? 0) + (counts.SUSPENDED ?? 0) : f === "ALL" ? undefined : counts[f as keyof typeof counts] }))}
      />
      <Card padded={false}>
        {rows.length === 0 ? <div className="p-6"><EmptyState title="No jobs" /></div> : (
          <table className="table-base">
            <thead><tr><th>Job</th><th>Source</th><th>Started by</th><th>Attempts</th><th>Status</th><th>Created</th></tr></thead>
            <tbody>
              {rows.map((j) => (
                <tr key={j.id}>
                  <td><Link href={`/admin/jobs/${j.id}`} className="font-medium hover:underline">{KIND_LABEL[j.kind] ?? j.kind}</Link><span className="block font-mono text-[11px] text-slate-500">{j.id}</span></td>
                  <td className="text-xs">{j.sourceModule ?? "—"} · {j.sourceType ?? "—"}</td>
                  <td className="text-xs">{j.automationKey ? `Automation v${j.automationVersion ?? "?"}` : "Manual"}</td>
                  <td className="text-xs">{j.attempts} / {j.maxAttempts}</td>
                  <td><StatusBadge status={j.status} label={JOB_STATUS_LABEL[j.status]} />{(j.lastError || j.suspendedReason) && <span className="block max-w-xs truncate text-xs text-slate-500" title={j.suspendedReason ?? j.lastError ?? ""}>{j.suspendedReason ?? j.lastError}</span>}</td>
                  <td className="text-xs">{fmtDateTime(j.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
