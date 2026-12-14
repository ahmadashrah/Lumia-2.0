import { requireCeoPage } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listProviders } from "@/modules/platform/providers/service";
import { PROVIDER_KINDS, forcedSandbox, type ProviderKind } from "@/modules/platform/providers/adapters";
import { DEFAULT_AI_MODEL } from "@/modules/platform/providers/ai";
import { Badge, Card, EmptyState, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { providerActiveAction, saveProviderAction, testProviderAction } from "../integration-actions";

export const metadata = { title: "Providers" };

const FIELD_LABEL: Record<string, string> = { host: "SMTP host", port: "Port", secure: "TLS on connect", username: "Username", fromAddress: "Sender address", accountSid: "Account SID", fromNumber: "Sender number", simulate: "Simulated outcome", model: "Model" };
const AI_SIM_LABEL: Record<string, string> = { ECHO: "Copy the original text (normal)", OMIT_FACTS: "Test: drop facts (fact check must flag)", INVALID: "Test: invalid output (must be rejected)", REFUSE: "Test: refusal" };

function ConfigFields({ kind, config }: { kind: ProviderKind; config?: Record<string, string | number | boolean> }) {
  const meta = PROVIDER_KINDS[kind];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {meta.fields.map((f) => {
        const v = config?.[f];
        if (f === "secure") return <label key={f} className="block"><span className="label">{FIELD_LABEL[f]}</span><select name={`config.${f}`} defaultValue={v === true ? "true" : "false"} className="input"><option value="false">No (STARTTLS)</option><option value="true">Yes</option></select></label>;
        if (f === "simulate" && kind === "SANDBOX_AI") return <label key={f} className="block"><span className="label">{FIELD_LABEL[f]}</span><select name={`config.${f}`} defaultValue={String(v ?? "ECHO")} className="input">{Object.entries(AI_SIM_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>;
        if (f === "model") return <label key={f} className="block"><span className="label">{FIELD_LABEL[f]}</span><input name={`config.${f}`} defaultValue={v === undefined ? "" : String(v)} className="input" placeholder={DEFAULT_AI_MODEL} /><span className="mt-1 block text-xs text-slate-500">Leave empty for {DEFAULT_AI_MODEL}.</span></label>;
        if (f === "simulate") return <label key={f} className="block"><span className="label">{FIELD_LABEL[f]}</span><select name={`config.${f}`} defaultValue={String(v ?? "SENT")} className="input"><option value="SENT">Accepted</option><option value="REJECTED">Rejected</option><option value="UNCERTAIN">Uncertain (timeout)</option></select></label>;
        return <label key={f} className="block"><span className="label">{FIELD_LABEL[f]}</span><input name={`config.${f}`} defaultValue={v === undefined ? "" : String(v)} className="input" placeholder={kind === "ZOHO_MAIL" && f === "host" ? "smtp.zoho.com" : kind === "ZOHO_MAIL" && f === "port" ? "465" : undefined} /></label>;
      })}
      {meta.secret && (
        <label className="block sm:col-span-2"><span className="label">{meta.secret}</span>
          <input name="secret" type="password" autoComplete="new-password" className="input" placeholder={config ? "Leave blank to keep the stored value" : ""} />
          <span className="mt-1 block text-xs text-slate-500">Stored encrypted. It is never displayed again.</span>
        </label>
      )}
    </div>
  );
}

export default async function ProvidersPage() {
  const actor = await requireCeoPage();
  const providers = await pageData(() => listProviders(actor));
  const sandbox = forcedSandbox();
  return (
    <>
      <PageHeader eyebrow="CEO Administration" title="Providers" subtitle="Email and SMS providers for authorized automations, and the AI provider used only by the OPS client-report writer. One active provider per channel. Nothing is configured by default." />
      {sandbox && <div className="mb-4"><Notice tone="info" title="Sandbox mode is forced">This environment records messages without sending them, whatever provider is active (LUMIA_FORCE_SANDBOX_PROVIDERS). Real credentials can be stored but no real email, SMS or AI request leaves the system.</Notice></div>}
      <div className="space-y-4">
        {providers.length === 0 && <EmptyState title="No providers" />}
        {providers.map((p) => (
          <Card
            key={p.id}
            title={<span className="flex items-center gap-2">{p.name}{p.active ? <Badge tone="green">Active for {p.channel}</Badge> : <Badge>Inactive</Badge>}</span>}
            subtitle={`${PROVIDER_KINDS[p.kind as ProviderKind]?.label ?? p.kind}${p.hasSecret ? " · credential stored" : ""}${p.lastCheckAt ? ` · last check ${fmtDateTime(p.lastCheckAt)}: ${p.lastCheckOk ? "OK" : "failed"}${p.lastCheckMessage ? ` — ${p.lastCheckMessage}` : ""}` : ""}`}
            actions={
              <span className="inline-flex flex-wrap gap-1">
                <ActionForm action={testProviderAction}><input type="hidden" name="providerId" value={p.id} /><SubmitButton size="sm" variant="secondary">Test connection</SubmitButton></ActionForm>
                <ConfirmAction action={providerActiveAction} variant={p.active ? "danger" : "primary"} label={p.active ? "Deactivate" : "Make active"} confirmText={p.active ? `Deactivate ${p.name}? ${p.channel} messages will fail until another provider is active.` : `Make ${p.name} the active ${p.channel} provider? Any other active ${p.channel} provider is deactivated.`} fields={{ providerId: p.id, active: p.active ? "0" : "1" }} />
              </span>
            }
          >
            <ActionForm action={saveProviderAction} className="space-y-3">
              <input type="hidden" name="providerId" value={p.id} />
              <input type="hidden" name="kind" value={p.kind} />
              <label className="block"><span className="label">Name</span><input name="name" defaultValue={p.name} required className="input" /></label>
              <ConfigFields kind={p.kind as ProviderKind} config={p.config} />
              <SubmitButton variant="secondary" size="sm">Save</SubmitButton>
            </ActionForm>
          </Card>
        ))}
        <Card title="Add a provider" subtitle="Choose the provider type. Test the connection before making it active.">
          <div className="space-y-3">
            {(Object.keys(PROVIDER_KINDS) as ProviderKind[]).map((k) => (
              <details key={k} className="rounded-lg border border-slate-200 p-3 dark:border-navy-700">
                <summary className="cursor-pointer text-sm font-medium">{PROVIDER_KINDS[k].label}</summary>
                <ActionForm action={saveProviderAction} resetOnSuccess className="mt-3 space-y-3">
                  <input type="hidden" name="kind" value={k} />
                  <label className="block"><span className="label">Name</span><input name="name" required className="input" /></label>
                  <ConfigFields kind={k} />
                  <SubmitButton size="sm">Add provider</SubmitButton>
                </ActionForm>
              </details>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
