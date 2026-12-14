import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getJob } from "@/modules/platform/jobs/service";
import { REGISTER_MAP } from "@/modules/platform/automations/register";
import { Card, DefinitionList, PageHeader, StatusBadge, fmtDateTime } from "@/components/ui";
import { ConfirmAction } from "@/components/client/action-form";
import { jobAction } from "../../integration-actions";
import { JOB_STATUS_LABEL, KIND_LABEL } from "../../integration-labels";

export const metadata = { title: "Integration job" };

const SAFE_KEYS = new Set(["companyReference", "projectName", "tenderCode", "kind", "awardId", "operationId", "changeOrderId", "reference"]);

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("platform.jobs.manage");
  const { id } = await params;
  const j = await pageData(() => getJob(actor, id));
  const reg = j.automationKey ? REGISTER_MAP.get(j.automationKey) : null;
  const payload = (j.payload ?? {}) as Record<string, unknown>;
  const summary = Object.entries(payload).filter(([k, v]) => SAFE_KEYS.has(k) && (typeof v === "string" || typeof v === "number"));
  return (
    <>
      <PageHeader back={{ href: "/admin/jobs", label: "Integration jobs" }} eyebrow={<span className="font-mono">{j.id}</span>} title={KIND_LABEL[j.kind] ?? j.kind} actions={<StatusBadge status={j.status} label={JOB_STATUS_LABEL[j.status]} />} />
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card title="History" padded={false}>
            <table className="table-base">
              <thead><tr><th>When</th><th>Event</th><th>Details</th></tr></thead>
              <tbody>
                {j.events.map((e) => (
                  <tr key={e.id}><td className="text-xs">{fmtDateTime(e.at)}</td><td className="text-xs font-medium">{e.event}</td><td className="text-xs">{e.message ?? "—"}</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
          {summary.length > 0 && <Card title="Payload summary" subtitle="Identifiers only. The full payload is kept in the job record."><DefinitionList items={summary.map(([k, v]) => [k, String(v)])} /></Card>}
        </div>
        <div className="space-y-6">
          <Card title="Job">
            <DefinitionList items={[
              ["Started by", j.automationKey ? `Automation ${reg ? reg.key : j.automationKey} v${j.automationVersion ?? "?"}` : "Manual request"],
              ["Source", `${j.sourceModule ?? "—"} · ${j.sourceType ?? "—"} · ${j.sourceId ?? "—"}`],
              ["Attempts", `${j.attempts} of ${j.maxAttempts}`],
              ["Next attempt", j.status === "PENDING" ? fmtDateTime(j.nextRunAt) : "—"],
              ["Last error", j.lastError ?? "—"],
              ["Suspended because", j.suspendedReason ?? "—"],
              ["Correlation id", <span key="c" className="font-mono text-xs">{j.correlationId}</span>],
              ["Idempotency key", <span key="i" className="break-all font-mono text-xs">{j.idempotencyKey}</span>],
              ["Created", fmtDateTime(j.createdAt)],
              ["Finished", j.finishedAt ? fmtDateTime(j.finishedAt) : "—"],
            ]} />
          </Card>
          {(j.status === "SUSPENDED" || j.status === "FAILED" || j.status === "PENDING") && (
            <Card title="Actions">
              <div className="flex flex-wrap gap-2">
                {j.status === "SUSPENDED" && <ConfirmAction action={jobAction} variant="primary" label="Resume" confirmText="Resume this job now? Its switches are checked again before it runs." reasonLabel="Note (optional)" fields={{ jobId: j.id, op: "resume" }} />}
                {j.status === "FAILED" && <ConfirmAction action={jobAction} variant="primary" label="Retry once" confirmText="Run this job one more time now?" reasonLabel="Note (optional)" fields={{ jobId: j.id, op: "retry" }} />}
                <ConfirmAction action={jobAction} variant="danger" label="Cancel job" confirmText="Cancel this job? It will not run again. The business record shows it as cancelled." requireReason fields={{ jobId: j.id, op: "cancel" }} />
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
