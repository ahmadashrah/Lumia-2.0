import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { ATTACHMENT_KINDS, STATUS_LABEL, allowedManualStatuses, defaultEmail, generationRequirements, getDrawdown } from "@/modules/ops/drawdowns";
import { listTemplates } from "@/modules/ops/pdf-templates";
import { listSupplierContacts } from "@/modules/ops/suppliers";
import { Badge, Card, EmptyState, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { DrawdownEmailEditor } from "@/components/client/materials-forms";
import {
  aiEmailDraftAction, approveDrawdownAction, drawdownAttachmentAction, drawdownNoteAction, drawdownStatusAction, generatePdfAction,
  saveEmailAction, sendDrawdownAction, sentOutsideAction, submitDrawdownAction, updateDrawdownAction, uploadPdfAction,
} from "../../actions";
import { MsTabs } from "../../tabs";
import { SEND_LABEL, sendTone, statusTone } from "../../status";

export const metadata = { title: "Drawdown request" };

const EDITABLE = ["DRAFT", "PENDING_REVIEW", "APPROVED"];
const LOCKED = ["QUEUED", "SENT", "UNCERTAIN", "SENT_OUTSIDE"];
async function opt<T>(f: () => Promise<T>): Promise<T | null> {
  const x = await tryData(f);
  return x.ok ? x.data : null;
}

export default async function DrawdownDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ template?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const actor = await requirePagePermission(["ops.drawdowns.manage", "ops.drawdowns.send"], "ops");
  const r = await pageData(() => getDrawdown(actor, id));
  const manage = isCeo(actor) || can(actor, "ops.drawdowns.manage");
  const sender = isCeo(actor) || can(actor, "ops.drawdowns.send");
  const editable = manage && EDITABLE.includes(r.status) && !LOCKED.includes(r.sendState);
  const [templates, contacts] = await Promise.all([
    manage ? opt(() => listTemplates(actor)) : Promise.resolve(null),
    manage ? opt(() => listSupplierContacts(actor)) : Promise.resolve(null),
  ]);
  const ready = (templates ?? []).filter((t) => t.status === "READY" && t.current);
  const chosen = sp.template ?? r.templateVersionId ?? ready[0]?.current?.id ?? null;
  const req = editable && chosen && ready.some((t) => t.current!.id === chosen) ? await opt(() => generationRequirements(actor, id, chosen)) : null;
  const pdf = r.generatedFileId ? r.files[r.generatedFileId] : null;
  const def = defaultEmail(r, r.project.name, pdf?.originalName ?? `${r.code}.pdf`, r.items);
  const contactOpts = (contacts ?? []).map((c) => ({ id: c.id, label: `${c.name} · ${c.supplier}${c.branch ? ` (${c.branch})` : ""} · ${c.email}` }));
  const selected = (contacts ?? []).filter((c) => r.recipients.includes(c.email)).map((c) => c.id);
  const approvalStale = !r.scheduleApproval || !!r.scheduleApproval.supersededAt;
  const manualKeys = req ? [...req.missingManual.map((l) => ({ key: l, label: l })), ...req.undetermined] : [];
  const knownManual = Object.keys(r.manualValues);
  const allManual = [...new Map([...manualKeys, ...knownManual.map((k) => ({ key: k, label: k.startsWith("data:") ? k.slice(5) : k }))].map((x) => [x.key, x])).values()];
  const nextStatuses = allowedManualStatuses(r.status).filter((s) => !(s === "CANCELLED" && ["QUEUED", "UNCERTAIN"].includes(r.sendState)));

  return (
    <>
      <PageHeader eyebrow="Operations · Materials & Submittals" tone="ops" title={<span className="flex flex-wrap items-center gap-2">{r.code} <Badge tone={statusTone(r.status)}>{STATUS_LABEL[r.status]}</Badge> <Badge tone={sendTone(r.sendState)}>{SEND_LABEL[r.sendState]}</Badge></span>}
        subtitle={<>{r.project.code} · <Link className="hover:underline" href={`/ops/materials/schedules/${r.projectId}`}>{r.project.name}</Link> · created {fmtDateTime(r.createdAt)} by {r.users[r.createdById] ?? "—"}</>} back={{ href: "/ops/materials/drawdowns", label: "Drawdown requests" }} />
      <MsTabs active="drawdowns" />
      <div className="mb-4 space-y-3">
        {approvalStale && <Notice tone="error" title="Paint schedule approval superseded">The schedule approval this request was built from is no longer current{r.scheduleApproval?.supersededReason ? ` (${r.scheduleApproval.supersededReason})` : ""}. It cannot be approved or sent; create a new request from the re-approved schedule.</Notice>}
        {r.sendState === "UNCERTAIN" && <Notice tone="error" title="Delivery outcome uncertain">The email provider did not confirm whether the message was delivered. Confirm it in Administration → Messages before anything else is sent. LUMIA will not resend automatically.</Notice>}
        {r.sendState === "FAILED" && <Notice tone="warn" title="Delivery failed">{r.sendError ?? "The provider rejected the message."} You can retry the approved request below, or record it as sent outside LUMIA.</Notice>}
        {!r.sendingAvailable && r.status === "APPROVED" && <Notice tone="info" title="Supplier email is OFF">The CEO has not enabled supplier email (default OFF). Approved requests can be recorded as sent outside LUMIA.</Notice>}
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          <Card title="Colours" subtitle="Copied from the approved paint schedule. Not editable here.">
            <div className="overflow-x-auto"><table className="table-base">
              <thead><tr><th>Ref</th><th>Colour</th><th>Manufacturer / product</th><th>Finish</th><th>Location</th><th>Samples</th></tr></thead>
              <tbody>{r.items.map((i) => <tr key={i.itemId}><td>{i.reference ?? "—"}</td><td>{[i.colourName, i.colourCode].filter(Boolean).join(" · ") || "—"} {i.isSubstitution && <Badge tone="amber">Substitution</Badge>}</td><td>{[i.manufacturer, i.product].filter(Boolean).join(" · ") || "—"}</td><td>{i.finish ?? "—"}</td><td>{i.location ?? "—"}</td><td>{i.sampleQuantity ?? "—"}</td></tr>)}</tbody>
            </table></div>
          </Card>

          <Card title="1. Request details" subtitle={editable ? "Saving any change returns the request to Draft and clears its approval." : undefined}>
            {editable ? (
              <ActionForm action={updateDrawdownAction}>
                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} />
                <label className="block"><span className="label">Required completion date</span><input type="date" name="requiredBy" defaultValue={r.requiredBy?.toISOString().slice(0, 10) ?? ""} className="input max-w-xs" /></label>
                <label className="block"><span className="label">Additional instructions</span><textarea name="instructions" rows={3} defaultValue={r.instructions ?? ""} className="input" maxLength={2000} /></label>
                {allManual.length > 0 && (
                  <fieldset className="space-y-2 rounded-lg border border-amber-300 p-3 dark:border-amber-500/40">
                    <legend className="px-1 text-sm font-medium">Information for the form that LUMIA cannot determine</legend>
                    {allManual.map((m) => <label key={m.key} className="block"><span className="label">{m.label}</span><input name={`m:${m.key}`} defaultValue={r.manualValues[m.key] ?? ""} className="input" /></label>)}
                  </fieldset>
                )}
                <SubmitButton size="sm">Save details</SubmitButton>
              </ActionForm>
            ) : (
              <dl className="grid gap-2 text-sm sm:grid-cols-2"><div><dt className="label">Required by</dt><dd>{r.requiredBy?.toISOString().slice(0, 10) ?? "—"}</dd></div><div><dt className="label">Instructions</dt><dd className="whitespace-pre-wrap">{r.instructions ?? "—"}</dd></div></dl>
            )}
          </Card>

          <Card title="2. Request PDF" subtitle={pdf ? `${r.pdfMethod === "UPLOAD" ? "Uploaded completed form" : `Generated from ${r.template?.name ?? "template"} v${r.template?.version ?? "?"}`} · ${r.generatedAt ? fmtDateTime(r.generatedAt) : ""} · SHA-256 ${r.generatedSha256?.slice(0, 12)}…` : "No PDF attached yet."}>
            {editable && (
              <div className="space-y-4">
                {ready.length === 0 ? <Notice tone="warn" title="Template configuration pending">No mapped supplier form is available. Upload the official form under PDF Templates, or attach a completed PDF below.</Notice> : (
                  <>
                    <form method="get" className="flex flex-wrap items-end gap-2">
                      <label className="block"><span className="label">Template</span><select name="template" defaultValue={chosen ?? ""} className="input">{ready.map((t) => <option key={t.id} value={t.current!.id}>{t.name} v{t.current!.version} (room for {t.capacity})</option>)}</select></label>
                      <button className="input w-auto cursor-pointer">Check requirements</button>
                    </form>
                    {req && (req.tooManyColours ? <Notice tone="warn" title="Too many colours">This form has room for {req.capacity}; the request has {req.colourCount}. Split the request or use another template.</Notice>
                      : req.missingManual.length + req.undetermined.length > 0 && req.missingManual.concat(req.undetermined.map((u) => u.key)).some((k) => !r.manualValues[k]?.trim()) ? <Notice tone="warn" title="Missing information">Fill in the highlighted fields under Request details, save, then generate.</Notice> : null)}
                    {chosen && <ActionForm action={generatePdfAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} /><input type="hidden" name="templateVersionId" value={chosen} /><SubmitButton size="sm">Generate PDF</SubmitButton></ActionForm>}
                  </>
                )}
                <details><summary className="cursor-pointer text-sm">Or attach a completed PDF</summary>
                  <ActionForm action={uploadPdfAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} /><input type="file" name="file" accept="application/pdf" required className="input" /><SubmitButton size="sm">Attach PDF</SubmitButton></ActionForm>
                </details>
              </div>
            )}
            {pdf && (
              <div className="mt-4 space-y-2">
                <iframe title="Request PDF preview" src={`/api/files/${pdf.id}?inline=1`} className="h-[520px] w-full rounded-lg border border-slate-200 dark:border-slate-700" />
                <a className="text-sm text-ops hover:underline" href={`/api/files/${pdf.id}`}>Download {pdf.originalName}</a>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="3. Email to supplier" subtitle={r.emailPreparation ? `Prepared: ${r.emailPreparation}` : "Only configured supplier representatives can be chosen."}>
            {editable ? (contactOpts.length === 0 ? <Notice tone="warn" title="No supplier contacts">Add representatives under <Link className="underline" href="/ops/materials/suppliers">Supplier Contacts</Link>.</Notice> : (
              <DrawdownEmailEditor saveAction={saveEmailAction} aiAction={aiEmailDraftAction} id={r.id} version={r.version} subject={r.subject ?? def.subject} body={r.body ?? def.body} contacts={contactOpts} selected={selected} aiAvailable={r.aiEmailAvailable} disabled={false} />
            )) : (
              <div className="space-y-2 text-sm"><p><span className="label">To</span> {r.recipients.join(", ") || "—"}</p><p><span className="label">Subject</span> {r.subject ?? "—"}</p><pre className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-sans dark:bg-navy-950">{r.body ?? "—"}</pre></div>
            )}
          </Card>

          <Card title="4. Review, approve and send">
            <div className="space-y-3 text-sm">
              {r.status === "DRAFT" && manage && <ActionForm action={submitDrawdownAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} /><p>Submit once the PDF, recipients and email are final.</p><SubmitButton size="sm">Submit for review</SubmitButton></ActionForm>}
              {r.status === "PENDING_REVIEW" && (sender ? (
                <div className="space-y-2">
                  <p>Approving confirms these exact recipients, this email and this PDF. Any later change clears the approval.</p>
                  <p className="font-mono text-xs">Fingerprint {r.currentHash.slice(0, 16)}…</p>
                  {!approvalStale && <ConfirmAction action={approveDrawdownAction} fields={{ id: r.id, version: String(r.version), hash: r.currentHash }} label="Approve request" variant="success" confirmText={`Approve sending ${pdf?.originalName ?? "the PDF"} to ${r.recipients.join(", ")}? It will not be sent until someone presses Send.`} />}
                </div>) : <p>Waiting for approval by someone with send permission.</p>)}
              {r.status === "APPROVED" && (
                <div className="space-y-2">
                  <p>Approved by {r.approvedById ? r.users[r.approvedById] : "—"} {r.approvedAt ? fmtDateTime(r.approvedAt) : ""} · fingerprint <span className="font-mono text-xs">{r.approvalHash?.slice(0, 16)}…</span></p>
                  {sender && !approvalStale && !LOCKED.includes(r.sendState) && (
                    <div className="flex flex-wrap gap-2">
                      {r.sendingAvailable && <ConfirmAction action={sendDrawdownAction} fields={{ id: r.id, version: String(r.version), hash: r.approvalHash ?? "" }} label={r.sendState === "FAILED" ? "Retry send" : "Send to supplier"} variant="primary" confirmText={`Send this email with ${pdf?.originalName ?? "the PDF"} to ${r.recipients.join(", ")} now?`} />}
                    </div>
                  )}
                  {sender && !LOCKED.includes(r.sendState) && (
                    <details><summary className="cursor-pointer">Record as sent outside LUMIA</summary>
                      <ActionForm action={sentOutsideAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} /><label className="block"><span className="label">How and to whom it was sent</span><textarea name="note" required minLength={5} rows={2} className="input" /></label><SubmitButton size="sm">Record</SubmitButton></ActionForm>
                    </details>
                  )}
                </div>
              )}
              {r.message && <p>Email provider status: <Badge tone={r.message.status === "SENT" ? "green" : r.message.status === "UNCERTAIN" || r.message.status === "FAILED" ? "red" : "amber"}>{r.message.status}</Badge>{r.message.lastError ? <span className="ms-2 text-xs text-slate-500">{r.message.lastError}</span> : null}</p>}
              {r.sentAt && <p>Sent: {fmtDateTime(r.sentAt)}</p>}
            </div>
          </Card>

          <Card title="5. Tracking" subtitle="Statuses after sending are always set by a person.">
            {manage && nextStatuses.length > 0 && (
              <ActionForm action={drawdownStatusAction}>
                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="version" value={r.version} />
                <div className="grid gap-2 sm:grid-cols-[200px_1fr]">
                  <select name="to" className="input" aria-label="New status">{nextStatuses.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
                  <input name="note" className="input" placeholder="Note (required for cancel, rejected, revision required)" aria-label="Note" />
                </div>
                <SubmitButton size="sm">Update status</SubmitButton>
              </ActionForm>
            )}
            {manage && (
              <details className="mt-4"><summary className="cursor-pointer text-sm">Add attachment (photo, supplier confirmation, sample document, client approval)</summary>
                <ActionForm action={drawdownAttachmentAction}><input type="hidden" name="id" value={r.id} />
                  <select name="kind" className="input" aria-label="Attachment type">{Object.entries(ATTACHMENT_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  <input type="file" name="file" required className="input" /><input name="note" className="input" placeholder="Note (optional)" aria-label="Note" />
                  <SubmitButton size="sm">Upload</SubmitButton>
                </ActionForm>
              </details>
            )}
            {manage && (
              <details className="mt-2"><summary className="cursor-pointer text-sm">Add note</summary>
                <ActionForm action={drawdownNoteAction} resetOnSuccess><input type="hidden" name="id" value={r.id} /><textarea name="note" rows={2} required className="input" aria-label="Note" /><SubmitButton size="sm">Add note</SubmitButton></ActionForm>
              </details>
            )}
          </Card>

          <Card title="History" subtitle="Append-only record of every step.">
            {r.events.length === 0 ? <EmptyState title="No history yet" /> : (
              <ol className="space-y-2 text-sm">{[...r.events].reverse().map((e) => (
                <li key={e.id} className="border-s-2 border-slate-200 ps-3 dark:border-slate-700">
                  <p><span className="font-medium">{e.kind.replaceAll("_", " ").toLowerCase()}</span>{e.fromStatus && e.toStatus ? ` · ${STATUS_LABEL[e.fromStatus]} → ${STATUS_LABEL[e.toStatus]}` : e.toStatus ? ` · → ${STATUS_LABEL[e.toStatus]}` : ""}{e.attachmentKind ? ` · ${ATTACHMENT_KINDS[e.attachmentKind as keyof typeof ATTACHMENT_KINDS] ?? e.attachmentKind}` : ""}</p>
                  <p className="text-xs text-slate-500">{fmtDateTime(e.createdAt)} · {e.actorId ? r.users[e.actorId] ?? "user" : "system"}</p>
                  {e.note && <p className="whitespace-pre-wrap">{e.note}</p>}
                  {e.fileId && r.files[e.fileId] && <a className="text-xs text-ops hover:underline" href={`/api/files/${e.fileId}?inline=1`} target="_blank" rel="noopener">{r.files[e.fileId]!.originalName}</a>}
                </li>
              ))}</ol>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
