import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getClientReport, SECTIONS } from "@/modules/ops/client-reports";
import { Badge, Card, DefinitionList, Notice, PageHeader, StatusBadge, Unavailable, fmtDate, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, Field, SubmitButton } from "@/components/client/action-form";
import { approveClientReportAction, cancelClientReportAction, rewriteWithAiAction, sendClientReportAction, updateClientReportAction } from "../actions";
import { AI_RUN_STATUS_LABEL, CLIENT_REPORT_STATUS_LABEL } from "../labels";

export const metadata = { title: "Client report" };

const EDITABLE = ["DRAFT", "APPROVED", "FAILED"];

export default async function ClientReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ai?: string }> }) {
  const actor = await requirePagePermission(["ops.client_reports.prepare", "ops.client_reports.send"], "ops");
  const { id } = await params;
  const sp = await searchParams;
  const r = await pageData(() => getClientReport(actor, id));
  const name = (uid: string | null) => (uid ? (r.people.find((p) => p.id === uid)?.name ?? "Unknown") : "—");
  const editable = r.canPrepare && EDITABLE.includes(r.status);
  const photoById = new Map(r.photoOptions.map((p) => [p.id, p]));
  const attached = r.photoIds.map((pid) => photoById.get(pid));
  const lastRun = r.aiRuns[0];
  const selectedRecipients = new Set(r.recipientList.map((x) => x.contactId));
  const selectedPhotos = new Set(r.photoIds);
  const date = fmtDate(r.reportDate, undefined, "UTC");

  return (
    <>
      <PageHeader eyebrow={`Operations · ${r.project.code} · ${r.project.name}`} tone="ops" title={`Client report — ${date}`} back={{ href: "/ops/client-reports", label: "Client reports" }}
        actions={<span className="flex items-center gap-2"><StatusBadge status={r.status} label={CLIENT_REPORT_STATUS_LABEL[r.status]} /><Badge tone={r.preparation === "AI" ? "blue" : "gray"}>{r.preparation === "AI" ? "AI-assisted draft" : "Manual draft"}</Badge></span>} />

      <div className="mb-6 space-y-3">
        {sp.ai === "failed" && lastRun && lastRun.status !== "SUCCEEDED" && (
          <Notice tone="warn" title="The AI draft was not applied">{lastRun.error ?? "The AI did not return a usable draft."} The manual draft below is unchanged.</Notice>
        )}
        {sp.ai === "failed" && !lastRun && <Notice tone="warn" title="The AI draft could not be started">The manual draft below was prepared instead.</Notice>}
        {r.status === "FAILED" && <Notice tone="error" title="Not delivered">{r.sendError ?? "The provider rejected the email."} Nothing was sent. Review, approve and send again.</Notice>}
        {r.status === "UNCERTAIN" && <Notice tone="warn" title="Delivery uncertain">The provider did not confirm delivery. It will not be resent automatically; the CEO reconciles it in Administration → Outbound messages.</Notice>}
        {r.status === "SENT" && <Notice tone="success" title={`Sent ${fmtDateTime(r.sentAt)}`}>To {r.recipientList.map((x) => x.email).join(", ")}.</Notice>}
        {r.status === "CANCELLED" && <Notice tone="info" title="Cancelled">{r.cancelReason}</Notice>}
        {r.clarificationList.length > 0 && EDITABLE.includes(r.status) && (
          <Notice tone="warn" title="Check before approving">
            <ul className="list-disc ps-5">{r.clarificationList.map((c, i) => <li key={i}><span className="text-xs font-medium uppercase">{c.source === "AI" ? "AI question" : c.source === "CHECK" ? "Fact check" : "System"}:</span> {c.text}</li>)}</ul>
          </Notice>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Original employee text" subtitle="Exactly as selected when the draft was prepared (read-only).">
          <div className="space-y-3 text-sm">
            {r.sources.map((s, i) => (
              <div key={i}>
                <p className="text-xs font-medium uppercase text-slate-500">{SECTIONS[s.section]} · {s.authorName} · rev. {s.revision} · {s.language.toUpperCase()}</p>
                <p className="whitespace-pre-wrap" dir="auto">{s.text}</p>
              </div>
            ))}
          </div>
        </Card>

        {editable ? (
          <Card title="Email draft" subtitle="Saving any change returns the report to draft and clears its approval.">
            <ActionForm action={updateClientReportAction}>
              <input type="hidden" name="id" value={r.id} />
              <input type="hidden" name="version" value={r.version} />
              <Field label="Subject" required><input name="subject" defaultValue={r.subject} className="input" maxLength={200} required /></Field>
              <Field label="Email text" required><textarea name="body" defaultValue={r.body} rows={16} className="input font-mono text-sm" dir="auto" required /></Field>
              <fieldset>
                <legend className="label">Recipients (client contacts of this project)</legend>
                {!r.recipientOptions.available ? <Unavailable reason="Client contacts are unavailable (CRM or the Operations ↔ CRM link is switched off)." /> :
                  r.recipientOptions.options.length === 0 ? <p className="text-sm text-slate-500">No client contacts with an email address on this project.</p> :
                    <div className="space-y-1">{r.recipientOptions.options.map((o) => <label key={o.contactId} className="flex items-center gap-2 text-sm"><input type="checkbox" name="recipient" value={o.contactId} defaultChecked={selectedRecipients.has(o.contactId)} />{o.name} &lt;{o.email}&gt;</label>)}</div>}
              </fieldset>
              <fieldset>
                <legend className="label">Photos (client-approved only)</legend>
                {r.photoOptions.length === 0 ? <p className="text-sm text-slate-500">No client-approved photos.</p> : (
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {r.photoOptions.map((p) => (
                      <label key={p.id} className="block text-xs">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/api/files/${p.fileId}?inline=1`} alt={p.caption ?? "Project photo"} loading="lazy" className="aspect-square w-full rounded bg-slate-100 object-cover" />
                        <span className="mt-1 flex items-center gap-1"><input type="checkbox" name="photoId" value={p.id} defaultChecked={selectedPhotos.has(p.id)} />{p.caption ?? p.file?.originalName}</span>
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
              <SubmitButton pendingLabel="Saving…">Save draft</SubmitButton>
            </ActionForm>
          </Card>
        ) : (
          <EmailPreview subject={r.subject} body={r.body} recipients={r.recipientList} attachments={attached} title="Email" />
        )}
      </div>

      {EDITABLE.includes(r.status) && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <EmailPreview subject={r.subject} body={r.body} recipients={r.recipientList} attachments={attached} title={r.status === "APPROVED" ? "Approved email (exactly what will be sent)" : "Email as it would be sent (saved version)"} />
          <Card title="Approval and sending">
            <div className="space-y-4 text-sm">
              <DefinitionList items={[
                ["Prepared by", `${name(r.createdById)} · ${fmtDateTime(r.createdAt)}`],
                ["Approved", r.approvedAt ? `${name(r.approvedById)} · ${fmtDateTime(r.approvedAt)}` : "Not approved"],
              ]} />
              {!r.canSend && <p className="text-slate-500">Approving and sending requires the “Send client reports” permission.</p>}
              {r.canSend && r.status === "DRAFT" && (
                <ConfirmAction action={approveClientReportAction} fields={{ id: r.id, version: String(r.version) }} label="Approve this exact email" variant="primary"
                  confirmText={`Approve the email “${r.subject}” to ${r.recipientList.length} recipient(s) with ${r.photoIds.length} photo(s), exactly as shown. Any later edit clears this approval.`} />
              )}
              {r.canSend && r.status === "APPROVED" && (
                <ConfirmAction action={sendClientReportAction} fields={{ id: r.id, version: String(r.version), hash: r.approvalHash ?? "" }} label="Send to client" variant="primary"
                  confirmText={`Send “${r.subject}” now to ${r.recipientList.map((x) => x.email).join(", ")}. A sent email cannot be recalled.`} />
              )}
              {r.canPrepare && r.status === "DRAFT" && (
                <div className="border-t border-slate-100 pt-3 dark:border-navy-800">
                  {r.ai.available ? (
                    <ActionForm action={rewriteWithAiAction}>
                      <input type="hidden" name="id" value={r.id} />
                      <SubmitButton variant="secondary" pendingLabel="Writing…">Rewrite with AI</SubmitButton>
                      <p className="text-xs text-slate-500">Replaces the draft text with a professional rewrite/translation of the original selection. Recipients and photos are not changed.</p>
                    </ActionForm>
                  ) : <p className="text-xs text-slate-500">AI rewriting unavailable: {r.ai.reason}</p>}
                </div>
              )}
              {r.canPrepare && (
                <div className="border-t border-slate-100 pt-3 dark:border-navy-800">
                  <ConfirmAction action={cancelClientReportAction} fields={{ id: r.id }} label="Cancel this client report" variant="danger" confirmText="The report will not be sent. It stays in the record." requireReason />
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      <Card title="AI runs" subtitle="Every request to the AI writer, with prompt version and outcome." className="mt-6">
        {r.aiRuns.length === 0 ? <p className="text-sm text-slate-500">The AI was not used for this report.</p> : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead><tr><th>When</th><th>By</th><th>Provider / model</th><th>Prompt</th><th>Outcome</th></tr></thead>
              <tbody>
                {r.aiRuns.map((a) => (
                  <tr key={a.id}>
                    <td className="whitespace-nowrap">{fmtDateTime(a.createdAt)}</td>
                    <td>{name(a.requestedById)}</td>
                    <td>{a.providerKind}{a.model ? ` · ${a.model}` : ""}</td>
                    <td><Badge tone="gray">{a.promptVersion}</Badge></td>
                    <td><StatusBadge status={a.status === "SUCCEEDED" ? "SUCCEEDED" : "FAILED"} label={AI_RUN_STATUS_LABEL[a.status]} />{a.error && <div className="text-xs text-slate-500">{a.error}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function EmailPreview({ title, subject, body, recipients, attachments }: {
  title: string; subject: string; body: string; recipients: Array<{ name: string; email: string }>;
  attachments: Array<{ caption: string | null; file: { originalName: string } | null } | undefined>;
}) {
  return (
    <Card title={title}>
      <div className="space-y-2 text-sm">
        <p><span className="text-slate-500">To:</span> {recipients.length ? recipients.map((x) => `${x.name} <${x.email}>`).join(", ") : <span className="text-red-600">No recipients selected</span>}</p>
        <p><span className="text-slate-500">Subject:</span> <span className="font-medium">{subject}</span></p>
        <p><span className="text-slate-500">Attachments:</span> {attachments.length === 0 ? "None" : attachments.map((a, i) => a ? (a.file?.originalName ?? a.caption ?? "Photo") : <span key={i} className="text-red-600">Photo no longer available</span>).map((x, i) => <span key={i}>{i > 0 ? ", " : ""}{x}</span>)}</p>
        <pre className="whitespace-pre-wrap rounded-md bg-slate-50 p-3 font-sans dark:bg-navy-900" dir="auto">{body}</pre>
      </div>
    </Card>
  );
}
