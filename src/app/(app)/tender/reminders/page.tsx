import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listRules } from "@/modules/tender/reminders";
import { estimatorOptions } from "@/modules/tender/tenders";
import { can } from "@/modules/platform/permissions/check";
import { isSwitchOn } from "@/modules/platform/switches/service";
import { Badge, Card, EmptyState, Notice, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { upsertRuleAction } from "../actions";

export const metadata = { title: "Reminder rules" };

function offsetText(min: number) {
  if (min % 1440 === 0) return `${min / 1440} day(s)`;
  if (min % 60 === 0) return `${min / 60} hour(s)`;
  return `${min} minute(s)`;
}

function RuleFields({ r, users }: { r?: { name: string; kind: string; offsetMinutes: number; channel: string; notifyEstimator: boolean; extraUserIds: string[]; active: boolean }; users: Array<{ id: string; name: string }> }) {
  const unit = !r ? 60 : r.offsetMinutes % 1440 === 0 ? 1440 : r.offsetMinutes % 60 === 0 ? 60 : 1;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label className="block"><span className="label">Name *</span><input name="name" required defaultValue={r?.name} className="input" /></label>
      <label className="block"><span className="label">Before</span>
        <select name="kind" defaultValue={r?.kind ?? "SUBMISSION"} className="input"><option value="SUBMISSION">Submission deadline</option><option value="SITE_VISIT">Site visit</option></select>
      </label>
      <label className="block"><span className="label">How long before *</span>
        <span className="flex gap-1">
          <input name="offsetValue" type="number" min={1} required defaultValue={r ? r.offsetMinutes / unit : ""} className="input" />
          <select name="offsetUnit" aria-label="Unit" defaultValue={String(unit)} className="input w-28"><option value="1">minutes</option><option value="60">hours</option><option value="1440">days</option></select>
        </span>
      </label>
      <label className="block"><span className="label">Channel</span>
        <select name="channel" defaultValue={r?.channel ?? "EMAIL"} className="input"><option value="EMAIL">Internal email</option><option value="SMS">Internal SMS</option></select>
      </label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="notifyEstimator" defaultChecked={r?.notifyEstimator ?? true} /> Notify the assigned estimator</label>
      <label className="block lg:col-span-2"><span className="label">Also notify</span>
        <select name="extraUserIds" multiple defaultValue={r?.extraUserIds ?? []} className="input h-24">{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
      </label>
      <label className="block"><span className="label">Active</span>
        <select name="active" defaultValue={r && !r.active ? "0" : "1"} className="input"><option value="1">Active</option><option value="0">Inactive</option></select>
      </label>
    </div>
  );
}

export default async function ReminderRules() {
  const actor = await requirePagePermission(["tender.read", "tender.reminders.manage"], "tender");
  const [rules, users, on] = await Promise.all([pageData(() => listRules(actor)), pageData(() => estimatorOptions(actor)), isSwitchOn("automation.tender.deadline_reminders")]);
  const manage = can(actor, "tender.reminders.manage");
  return (
    <>
      <PageHeader tone="tender" title="Reminder rules" back={{ href: "/tender", label: "Tenders" }} subtitle="Internal email/SMS reminders before tender deadlines and site visits. No rules are configured by default." />
      <Notice tone={on ? "success" : "info"} title={on ? "Reminder sending is ON" : "Reminder sending is OFF"}>
        {on ? "Due reminders are sent by the background worker through the configured providers." : "Reminders are planned for each open tender but nothing is sent until the CEO switches on “Tender deadline reminders”."} Submitted, won, lost, declined, cancelled and archived tenders never receive submission reminders.
      </Notice>
      <div className="mt-6 space-y-4">
        {rules.length === 0 && <EmptyState title="No reminder rules" />}
        {rules.map((r) => (
          <Card key={r.id} title={<span className="flex items-center gap-2">{r.name}{!r.active && <Badge>Inactive</Badge>}</span>} subtitle={`${offsetText(r.offsetMinutes)} before the ${r.kind === "SITE_VISIT" ? "site visit" : "submission deadline"} · ${r.channel === "SMS" ? "SMS" : "email"} · ${[r.notifyEstimator ? "estimator" : null, ...r.extraUsers].filter(Boolean).join(", ")}`}>
            {manage && (
              <ActionForm action={upsertRuleAction} className="space-y-3">
                <input type="hidden" name="ruleId" value={r.id} />
                <RuleFields r={r} users={users} />
                <SubmitButton variant="secondary" size="sm">Save rule</SubmitButton>
              </ActionForm>
            )}
          </Card>
        ))}
        {manage && (
          <Card title="New rule">
            <ActionForm action={upsertRuleAction} resetOnSuccess className="space-y-3">
              <RuleFields users={users} />
              <SubmitButton>Add rule</SubmitButton>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
