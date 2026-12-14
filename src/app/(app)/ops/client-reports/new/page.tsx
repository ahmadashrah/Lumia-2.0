import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { todayDateOnly, toDateOnlyString } from "@/lib/dates";
import { clientReportProjectOptions, clientReportSources } from "@/modules/ops/client-reports";
import { Badge, Card, EmptyState, Notice, PageHeader, Unavailable, buttonClass } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { createClientReportAction } from "../actions";

export const metadata = { title: "New client report" };

export default async function NewClientReportPage({ searchParams }: { searchParams: Promise<{ projectId?: string; date?: string }> }) {
  const actor = await requirePagePermission("ops.client_reports.prepare", "ops");
  const sp = await searchParams;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : toDateOnlyString(todayDateOnly())!;
  const projects = await pageData(() => clientReportProjectOptions(actor));
  const src = sp.projectId ? await pageData(() => clientReportSources(actor, sp.projectId!, date)) : null;

  return (
    <>
      <PageHeader eyebrow="Operations" tone="ops" title="New client report" back={{ href: "/ops/client-reports", label: "Client reports" }}
        subtitle="Choose the employee report sections to include. The original text is kept with the draft for comparison." />

      <Card className="mb-6">
        <form className="flex flex-wrap items-end gap-3">
          <label className="min-w-64 flex-1">
            <span className="label">Project</span>
            <select name="projectId" defaultValue={sp.projectId ?? ""} className="input" required>
              <option value="" disabled>Select a project…</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
            </select>
          </label>
          <label><span className="label">Report date</span><input type="date" name="date" defaultValue={date} className="input" required /></label>
          <button className={buttonClass("secondary")}>Show reports</button>
        </form>
      </Card>

      {src && (
        <ActionForm action={createClientReportAction}>
          <input type="hidden" name="projectId" value={src.project.id} />
          <input type="hidden" name="date" value={src.date} />
          <Card title={`Employee reports — ${src.project.name} — ${src.date}`} subtitle="Tick the sections that should go into the client email.">
            {src.reports.length === 0 ? (
              <EmptyState title="No employee reports for this date." />
            ) : (
              <div className="space-y-4">
                {src.reports.map((r) => (
                  <fieldset key={r.id} className="rounded-lg border border-slate-200 p-3 dark:border-navy-700">
                    <legend className="px-1 text-sm font-medium">{r.authorName} <Badge tone="gray">rev. {r.revision}</Badge> <Badge tone="gray">{r.language.toUpperCase()}</Badge></legend>
                    {r.sections.length === 0 ? <p className="text-sm text-slate-500">This report has no text.</p> : (
                      <div className="space-y-2">
                        {r.sections.map((sec) => (
                          <label key={sec.key} className="flex items-start gap-2 text-sm">
                            <input type="checkbox" name="selection" value={`${r.id}:${sec.key}`} defaultChecked={sec.key !== "notes"} className="mt-1" />
                            <span>
                              <span className="font-medium">{sec.label}</span>
                              <span className="mt-0.5 block whitespace-pre-wrap text-slate-600 dark:text-slate-300" dir="auto">{sec.text}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </fieldset>
                ))}
              </div>
            )}
          </Card>

          <Card title="Photos" subtitle="Only photos approved for clients can be attached.">
            {src.photos.length === 0 ? <p className="text-sm text-slate-500">No client-approved photos on this project.</p> : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                {src.photos.map((p) => (
                  <label key={p.id} className="block cursor-pointer text-xs">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/files/${p.fileId}?inline=1`} alt={p.caption ?? "Project photo"} loading="lazy" className="aspect-square w-full rounded bg-slate-100 object-cover" />
                    <span className="mt-1 flex items-center gap-1"><input type="checkbox" name="photoId" value={p.id} /> {p.caption ?? p.file?.originalName}</span>
                  </label>
                ))}
              </div>
            )}
          </Card>

          <Card title="Recipients">
            {!src.recipients.available ? <Unavailable reason="Client contacts are unavailable (CRM or the Operations ↔ CRM link is switched off)." /> :
              src.recipients.options.length === 0 ? <Notice tone="warn">This project has no client contacts with an email address. Add them on the project’s Client tab before sending.</Notice> :
                <p className="text-sm">The draft will be addressed to: {src.recipients.options.map((o) => `${o.name} <${o.email}>`).join(", ")}. You can change this before approval.</p>}
          </Card>

          {src.reports.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <SubmitButton name="mode" value="MANUAL" pendingLabel="Preparing…">Prepare manually</SubmitButton>
              <SubmitButton name="mode" value="AI" variant="secondary" pendingLabel="Writing draft…" disabled={!src.ai.available}>Draft with AI</SubmitButton>
              {!src.ai.available && <span className="text-xs text-slate-500">AI drafting unavailable: {src.ai.reason}</span>}
              {src.ai.available && <span className="text-xs text-slate-500">The AI only rewrites and translates the selected text into a draft. You review and approve everything before it is sent.</span>}
            </div>
          )}
        </ActionForm>
      )}
    </>
  );
}
