import { requirePagePermission } from "@/lib/server/guards";
import { listPeriods, periodKeyOf } from "@/modules/finance/periods";
import { getUsersBasic } from "@/modules/platform/users/service";
import { can } from "@/modules/platform/permissions/check";
import { Card, EmptyState, PageHeader, StatusBadge, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { periodAction } from "../actions";

export default async function PeriodsPage() {
  const actor = await requirePagePermission("finance.read", "finance");
  const { rows, events } = await listPeriods(actor);
  const people = await getUsersBasic([...new Set([...events.map((e) => e.actorUserId), ...rows.map((r) => r.changedById)])]);
  const canClose = can(actor, "finance.period.close");
  const current = periodKeyOf(new Date());
  return (
    <>
      <PageHeader tone="finance" title="Accounting periods" subtitle="Periods are open unless closed here. Closed periods reject new postings; reopening requires a reason and later entries are flagged as historical adjustments." />
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card title="Periods that have been closed" padded={false}>
          {rows.length === 0 ? <div className="p-5"><EmptyState title="No period has been closed yet">Every month is currently open for posting.</EmptyState></div> : (
            <table className="table-base">
              <thead><tr><th>Period</th><th>Status</th><th>Last change</th><th /></tr></thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.key}>
                    <td className="font-mono">{p.key}</td>
                    <td><StatusBadge status={p.status} /></td>
                    <td className="text-xs">{fmtDateTime(p.changedAt)} · {people.find((u) => u.id === p.changedById)?.name ?? "Unknown"}</td>
                    <td className="text-end">
                      {canClose && p.status === "CLOSED" && <ConfirmAction action={periodAction} label="Reopen" confirmText={`Reopen ${p.key}? Entries posted while reopened are flagged as historical adjustments.`} requireReason fields={{ key: p.key, status: "OPEN" }} />}
                      {canClose && p.status === "OPEN" && <ConfirmAction action={periodAction} label="Close again" confirmText={`Close ${p.key}?`} fields={{ key: p.key, status: "CLOSED" }} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <div className="space-y-6">
          {canClose && (
            <Card title="Close a period">
              <ActionForm action={periodAction} resetOnSuccess className="space-y-3">
                <input type="hidden" name="status" value="CLOSED" />
                <label className="block"><span className="label">Month</span><input type="month" name="key" required className="input" defaultValue="" max={current} /></label>
                <SubmitButton>Close period</SubmitButton>
              </ActionForm>
            </Card>
          )}
          <Card title="History">
            {events.length === 0 ? <p className="text-sm text-slate-500">No changes yet.</p> : (
              <ul className="space-y-2 text-sm">
                {events.map((e) => <li key={e.id}><span className="font-mono">{e.periodKey}</span> {e.action === "CLOSE" ? "closed" : "reopened"} · {people.find((u) => u.id === e.actorUserId)?.name ?? "Unknown"} · {fmtDateTime(e.at)}{e.reason && <span className="block text-xs text-slate-500">{e.reason}</span>}</li>)}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
