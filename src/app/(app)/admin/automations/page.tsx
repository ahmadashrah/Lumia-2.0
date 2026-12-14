import Link from "next/link";
import { requireCeoPage } from "@/lib/server/guards";
import { AUTOMATION_REGISTER } from "@/modules/platform/automations/register";
import { getSetting } from "@/modules/platform/automations/settings";
import { automationHistory } from "@/modules/platform/jobs/service";
import { listSwitches } from "@/modules/platform/switches/service";
import { listActiveUsersBasic } from "@/modules/platform/users/service";
import { Badge, Card, Notice, PageHeader, StatusBadge, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { saveRecipientsAction } from "../integration-actions";
import { JOB_STATUS_LABEL, KIND_LABEL } from "../integration-labels";

export const metadata = { title: "Automations" };

export default async function AutomationsPage() {
  await requireCeoPage();
  const [switches, users, handoverRecipients, failureRecipients, histories] = await Promise.all([
    listSwitches(),
    listActiveUsersBasic(),
    getSetting("handover.notify.recipients"),
    getSetting("failure.notify.recipients"),
    Promise.all(AUTOMATION_REGISTER.map((a) => automationHistory(a.key, 10))),
  ]);
  const sw = new Map(switches.map((s) => [s.key, s]));
  const shutdown = sw.get("global.automation_shutdown")?.enabled;
  const emailUsers = users.filter((u) => u.email);
  return (
    <>
      <PageHeader eyebrow="CEO Administration" title="Automation register" subtitle="Every authorized automation: what starts it, who operates it, what data it may carry and where it goes. Switch them in Switches." />
      {shutdown && <div className="mb-4"><Notice tone="error" title="Emergency automation shutdown is ACTIVE">No automation runs while it is on.</Notice></div>}
      <div className="space-y-4">
        {AUTOMATION_REGISTER.map((a, i) => {
          const s = sw.get(a.key);
          const hist = histories[i];
          return (
            <Card key={a.key} title={<span className="flex items-center gap-2">{s?.label ?? a.key}{s?.enabled ? <Badge tone="green">ON</Badge> : <Badge>OFF</Badge>}<Badge tone="gray">v{a.version}</Badge></span>} subtitle={a.key}>
              <div className="grid gap-4 text-sm lg:grid-cols-2">
                <dl className="space-y-2">
                  <div><dt className="text-xs font-medium uppercase text-slate-500">Trigger</dt><dd>{a.trigger}</dd></div>
                  <div><dt className="text-xs font-medium uppercase text-slate-500">Operated by</dt><dd>{a.operatedBy}</dd></div>
                  <div><dt className="text-xs font-medium uppercase text-slate-500">Data it may carry</dt><dd><ul className="list-disc ps-5">{a.allowedData.map((d) => <li key={d}>{d}</li>)}</ul></dd></div>
                  <div><dt className="text-xs font-medium uppercase text-slate-500">Destinations</dt><dd><ul className="list-disc ps-5">{a.destinations.map((d) => <li key={d}>{d}</li>)}</ul></dd></div>
                </dl>
                <div>
                  <p className="mb-1 text-xs font-medium uppercase text-slate-500">Recent automated runs</p>
                  {hist.length === 0 ? <p className="text-xs text-slate-500">{a.key === "automation.tender.deadline_reminders" ? "Reminder deliveries are listed in Outbound messages." : "No automated runs yet."}</p> : (
                    <ul className="space-y-1 text-xs">
                      {hist.map((h) => (
                        <li key={h.id} className="flex items-center justify-between gap-2">
                          <Link href={`/admin/jobs/${h.id}`} className="hover:underline">{KIND_LABEL[h.kind] ?? h.kind} · {fmtDateTime(h.createdAt)}</Link>
                          <StatusBadge status={h.status} label={JOB_STATUS_LABEL[h.status]} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
        <Card title="Award notification recipients" subtitle="Internal people emailed when an award is handed over (automation “Award notifications”, or a manual run). None are set by default.">
          <ActionForm action={saveRecipientsAction} className="space-y-3">
            <input type="hidden" name="key" value="handover.notify.recipients" />
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block"><span className="label">Operations personnel</span>
                <select name="ops" multiple defaultValue={handoverRecipients.ops} className="input h-32">{emailUsers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
              </label>
              <label className="block"><span className="label">Finance personnel</span>
                <select name="finance" multiple defaultValue={handoverRecipients.finance} className="input h-32">{emailUsers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
              </label>
            </div>
            <p className="text-xs text-slate-500">Only active users with an email address are listed.</p>
            <SubmitButton variant="secondary" size="sm">Save recipients</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="Failure notification recipients" subtitle="Emailed when an integration job fails or a message delivery is uncertain or failed (automation “Failure notifications”). None are set by default.">
          <ActionForm action={saveRecipientsAction} className="space-y-3">
            <input type="hidden" name="key" value="failure.notify.recipients" />
            <label className="block"><span className="label">Recipients</span>
              <select name="users" multiple defaultValue={failureRecipients.users} className="input h-32">{emailUsers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
            </label>
            <SubmitButton variant="secondary" size="sm">Save recipients</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
