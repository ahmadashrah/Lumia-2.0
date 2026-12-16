import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getSubmission } from "@/modules/safety/forms";
import { Badge, Card, DefinitionList, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { addAttachmentAction, reviewSubmissionAction, saveSubmissionAction, submitSubmissionAction, uploadCompletedAction } from "../../../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../../../tabs";
import { fileUrl, human } from "../../../status";

export const metadata = { title: "Safety form record" };

export default async function RecordDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const r = await pageData(() => getSubmission(actor, id));
  const t = r.templateVersion.template;
  const values = (r.values as Record<string, unknown> | null) ?? {};
  const editable = r.status === "DRAFT" && r.createdById === actor.userId;
  const manage = isCeo(actor) || can(actor, "safety.forms.manage");
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" back={{ href: "/safety/forms", label: "Safety Forms" }} title={`${r.code} · ${t.name}`} subtitle={`Template version ${r.templateVersion.version} · ${human(r.status)}`} />
      <SafetyTabs active="forms" />
      {r.confidential && <Notice tone="warn" title="Confidential record">Visible only to its author, the person it concerns, and people with the confidential-records permission. Never included in packages.</Notice>}
      {r.status !== "DRAFT" && (r.intact ? <Notice tone="success" title="Signed version intact">The record matches the fingerprint taken when it was submitted.</Notice> : <Notice tone="error" title="Fingerprint mismatch">The stored content no longer matches the submitted version. Report this to the CEO.</Notice>)}
      <div className="mt-4 grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-6">
          {r.fields.length > 0 && (
            <Card title="Form">
              {editable ? (
                <ActionForm action={saveSubmissionAction}>
                  <input type="hidden" name="id" value={r.id} />
                  <input type="hidden" name="expectedVersion" value={r.version} />
                  <input type="hidden" name="checkboxes" value={r.fields.filter((f) => f.type === "checkbox").map((f) => f.key).join(",")} />
                  <div className="grid gap-3">
                    {r.fields.map((f) => {
                      const v = values[f.key];
                      const name = `f:${f.key}`;
                      return (
                        <label key={f.key} className={f.type === "checkbox" ? "flex items-center gap-2 text-sm" : "block"}>
                          {f.type === "checkbox" ? <><input type="checkbox" name={name} defaultChecked={v === true} /> {f.label}{f.required ? " *" : ""}</> : <>
                            <span className="label">{f.label}{f.required ? " *" : ""}</span>
                            {f.type === "textarea" ? <textarea name={name} rows={3} className="input" defaultValue={String(v ?? "")} />
                              : f.type === "select" ? <select name={name} className="input" defaultValue={String(v ?? "")}><option value="">—</option>{f.options?.map((o) => <option key={o}>{o}</option>)}</select>
                              : <input name={name} type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"} className="input" defaultValue={String(v ?? "")} />}
                          </>}
                          {f.help && <span className="block text-xs text-slate-500">{f.help}</span>}
                        </label>
                      );
                    })}
                  </div>
                  <SubmitButton variant="secondary">Save draft</SubmitButton>
                </ActionForm>
              ) : (
                <DefinitionList items={r.fields.map((f) => [f.label, values[f.key] === true ? "Yes" : values[f.key] === false ? "No" : String(values[f.key] ?? "—")])} />
              )}
            </Card>
          )}
          {(t.kind === "PDF" || r.completedFileId) && (
            <Card title="Completed PDF">
              {r.templateVersion.fileId && <p className="text-sm"><a className="underline" href={fileUrl(r.templateVersion.fileId)}>Download the blank form (v{r.templateVersion.version})</a></p>}
              {r.completedFileId ? <p className="mt-2 text-sm"><a className="underline" href={fileUrl(r.completedFileId, true)} target="_blank" rel="noopener">Open the completed PDF</a> <span className="text-xs text-slate-500">sha256 {r.completedSha256?.slice(0, 16)}…</span></p> : <p className="mt-2 text-sm text-slate-500">Not uploaded yet.</p>}
              {editable && (
                <ActionForm action={uploadCompletedAction}>
                  <input type="hidden" name="id" value={r.id} />
                  <label className="block"><span className="label">Completed PDF</span><input type="file" name="file" accept="application/pdf" required className="input" /></label>
                  <SubmitButton size="sm">Upload</SubmitButton>
                </ActionForm>
              )}
            </Card>
          )}
          <Card title="Attachments and photos" padded={false}>
            {r.attachments.length === 0 ? <p className="p-4 text-sm text-slate-500">None.</p> : (
              <ul className="divide-y divide-slate-100 dark:divide-navy-800">{r.attachments.map((a) => <li key={a.id} className="px-4 py-2 text-sm"><a className="underline" href={fileUrl(a.fileId, true)} target="_blank" rel="noopener">{a.kind}</a> {a.note && `· ${a.note}`} <span className="text-xs text-slate-500">{fmtDateTime(a.addedAt)}</span></li>)}</ul>
            )}
            {editable && (
              <div className="border-t border-slate-100 p-4 dark:border-navy-800">
                <ActionForm action={addAttachmentAction} resetOnSuccess>
                  <input type="hidden" name="id" value={r.id} />
                  <div className="grid gap-2 sm:grid-cols-3">
                    <input type="file" name="file" required className="input sm:col-span-2" />
                    <select name="kind" className="input"><option value="PHOTO">Photo</option><option value="ATTACHMENT">Document</option></select>
                  </div>
                  <input name="note" placeholder="Note (optional)" className="input mt-2" />
                  <SubmitButton size="sm">Attach</SubmitButton>
                </ActionForm>
              </div>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          {editable && (
            <Card title="Submit" subtitle={t.requiresSignature ? "Re-enter your own password to sign. Only you can sign as yourself; the exact submitted version is preserved." : "After submitting, the record can no longer be changed."}>
              <ActionForm action={submitSubmissionAction}>
                <input type="hidden" name="id" value={r.id} />
                <input type="hidden" name="expectedVersion" value={r.version} />
                {t.requiresSignature && <label className="block"><span className="label">Your password</span><input type="password" name="password" required autoComplete="current-password" className="input" /></label>}
                <SubmitButton>{t.requiresSignature ? "Sign and submit" : "Submit"}</SubmitButton>
              </ActionForm>
            </Card>
          )}
          <Card title="Signatures">
            {r.signatures.length === 0 ? <p className="text-sm text-slate-500">No signatures.</p> : r.signatures.map((sg) => (
              <div key={sg.id} className="text-sm"><span className="font-medium">{sg.signerName}</span> · {fmtDateTime(sg.signedAt)}<p className="text-xs text-slate-500">{sg.statement}</p><p className="font-mono text-[10px] text-slate-400">{sg.contentHash}</p></div>
            ))}
          </Card>
          <Card title="Review">
            {r.reviewedAt ? <p className="text-sm">Reviewed {fmtDateTime(r.reviewedAt)}{r.reviewNote ? ` — ${r.reviewNote}` : ""}</p> : r.status === "SUBMITTED" && manage ? (
              <ConfirmAction action={reviewSubmissionAction} fields={{ id: r.id }} label="Record review" confirmText="Record that you reviewed this record. This does not change its content." requireReason reasonLabel="Review note" />
            ) : <Badge>{r.status === "DRAFT" ? "Draft" : "Not reviewed"}</Badge>}
          </Card>
        </div>
      </div>
    </>
  );
}
