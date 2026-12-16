import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { listCategories } from "@/modules/safety/library";
import { listReminderRules } from "@/modules/safety/certifications";
import { AUTOMATED_HANDOVERS } from "@/modules/safety/interface";
import { getSwitchStates } from "@/modules/platform/switches/service";
import { SWITCHES } from "@/modules/platform/switches/catalog";
import { Badge, Card, Notice, PageHeader, Unavailable } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { addReminderRuleAction, archiveCategoryAction, removeReminderRuleAction, saveCategoryAction } from "../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../tabs";

export const metadata = { title: "Safety Hub settings" };

const KEYS = ["module.safety", "ai.safety.assistant", "integration.safety.crm_contacts", "integration.safety.ops_projects", "integration.safety.tender_documents", "integration.safety.external_email", "automation.safety.reminders", "automation.safety.award_handover"];

export default async function SafetySettings() {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const [categories, rules, states] = await Promise.all([pageData(() => listCategories(actor, { includeArchived: true })), tryData(() => listReminderRules(actor)), getSwitchStates([...KEYS, "global.automation_shutdown"])]);
  const lib = isCeo(actor) || can(actor, "safety.library.manage");
  const certs = isCeo(actor) || can(actor, "safety.certifications.manage");
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="Settings" subtitle="Categories, reminder rules and the CEO's Safety Hub controls." />
      <SafetyTabs active="settings" />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="CEO controls" subtitle="Only the CEO changes these, in Administration → Switches. New AI and automations are OFF by default." actions={isCeo(actor) ? <Link className="text-sm underline" href="/admin/switches">Open switches</Link> : undefined}>
          {states["global.automation_shutdown"] && <Notice tone="warn" title="Emergency shutdown active">Automations and AI are stopped. Approved safety documents stay readable.</Notice>}
          <ul className="divide-y divide-slate-100 text-sm dark:divide-navy-800">
            {KEYS.map((k) => {
              const s = SWITCHES.find((x) => x.key === k)!;
              return <li key={k} className="flex items-start justify-between gap-3 py-2"><span><span className="font-medium">{s.label}</span><span className="block text-xs text-slate-500">{s.description}</span></span><Badge tone={states[k] ? "green" : "gray"}>{states[k] ? "ON" : "OFF"}</Badge></li>;
            })}
          </ul>
        </Card>
        <Card title="Future automated handovers" subtitle="Documented interfaces only. They require a separate CEO specification and cannot run, whatever their switch says.">
          <ul className="space-y-1 text-sm">{AUTOMATED_HANDOVERS.map((h) => <li key={h.description}>{h.description} <Badge>Not implemented</Badge></li>)}</ul>
        </Card>
        <Card title="Library categories">
          <ul className="mb-3 space-y-1 text-sm">{categories.map((c) => <li key={c.id} className="flex items-center justify-between gap-2"><span>{c.name} {c.archivedAt && <Badge>Archived</Badge>}</span>{lib && <ConfirmAction action={archiveCategoryAction} fields={{ id: c.id, archive: c.archivedAt ? "0" : "1" }} label={c.archivedAt ? "Restore" : "Archive"} confirmText="Documents keep their category." requireReason />}</li>)}</ul>
          {lib && (
            <ActionForm action={saveCategoryAction} resetOnSuccess>
              <label className="block"><span className="label">New category</span><input name="name" className="input" required placeholder="e.g. Fall protection, SDS, WCB/COR" /></label>
              <label className="mt-3 block"><span className="label">Description</span><input name="description" className="input" /></label>
              <SubmitButton size="sm">Add category</SubmitButton>
            </ActionForm>
          )}
        </Card>
        <Card title="Internal reminder rules" subtitle="In-app notices only (no email or SMS). They run only while the CEO has the reminders automation ON. None are configured by default.">
          {!rules.ok ? <Unavailable reason={rules.error} /> : (
            <ul className="mb-3 space-y-1 text-sm">{rules.data.length === 0 && <li className="text-slate-500">No rules.</li>}{rules.data.map((r) => <li key={r.id} className="flex items-center justify-between gap-2"><span>{r.kind === "TRAINING_DUE" ? "Training due" : "Certification expiry"} · {r.daysBefore} days before{r.notifyManagers ? " · also managers" : ""}</span>{certs && <ConfirmAction action={removeReminderRuleAction} fields={{ id: r.id }} label="Remove" confirmText="Remove this rule?" />}</li>)}</ul>
          )}
          {certs && (
            <ActionForm action={addReminderRuleAction} resetOnSuccess>
              <div className="grid grid-cols-2 gap-3">
                <label className="block"><span className="label">Remind about</span><select name="kind" className="input"><option value="TRAINING_DUE">Training due</option><option value="CERT_EXPIRY">Certification expiry</option></select></label>
                <label className="block"><span className="label">Days before</span><input name="daysBefore" type="number" min={0} max={365} required className="input" /></label>
              </div>
              <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" name="notifyManagers" /> Also notify safety managers</label>
              <SubmitButton size="sm">Add rule</SubmitButton>
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
