import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { getPackage, candidateRecipients, ITEM_LABEL } from "@/modules/safety/projects";
import { Badge, Card, Notice, PageHeader, Unavailable, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { approvePackageAction, approveSendAction, prepareSendAction, sendPackageAction, updateSendAction } from "../../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../../tabs";
import { PACKAGE_TONE, SEND_TONE, fileUrl, human } from "../../status";

export const metadata = { title: "Safety package" };

type Recipient = { contactId: string; name: string; email: string; companyName: string | null };

export default async function PackageDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const k = await pageData(() => getPackage(actor, id));
  const send = isCeo(actor) || can(actor, "safety.external.send");
  const approve = send || can(actor, "safety.projects.manage");
  const candidates = send && k.switches.crm && k.status === "APPROVED" ? await tryData(() => candidateRecipients(actor, k.projectId)) : null;
  const name = (u: string | null) => (u ? (k.names[u] ?? "—") : "—");
  const recipientPicker = (selected: string[]) =>
    !candidates ? null : !candidates.ok ? <Unavailable reason={candidates.error} /> : candidates.data.length === 0 ? <p className="text-sm text-slate-500">No active contacts of this project&apos;s client company with an email address.</p> : (
      <fieldset><legend className="label">Recipients (client company and project contacts only)</legend>
        {candidates.data.map((c) => <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="contactIds" value={c.id} defaultChecked={selected.includes(c.id)} disabled={!c.email} /> {c.name} · {c.position ?? c.projectRole ?? c.roles.join(", ")} · {c.email ?? "no email"}</label>)}
      </fieldset>
    );
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" back={{ href: "/safety/submissions", label: "Document Submissions" }} title={<span>{k.code} v{k.version} <Badge tone={PACKAGE_TONE[k.status]}>{human(k.status)}</Badge></span>} subtitle={`${k.title} · ${k.project.code} ${k.project.name}`} />
      <SafetyTabs active="submissions" />
      {k.status === "SUPERSEDED" && <Notice tone="warn" title="Superseded">A newer package of this project was approved. This one can no longer be sent.</Notice>}
      <div className="mt-4 grid gap-6 xl:grid-cols-[1fr_440px]">
        <div className="space-y-6">
          <Card title="Package PDF" subtitle={`sha256 ${k.sha256}`} actions={k.fileId ? <a className="text-sm underline" href={fileUrl(k.fileId)}>Download</a> : undefined}>
            {k.fileId && <iframe src={fileUrl(k.fileId, true)} title="Package" className="h-[560px] w-full rounded border border-slate-200 dark:border-navy-700" />}
          </Card>
          <Card title="Exact contents" padded={false}>
            <table className="table-base"><thead><tr><th>#</th><th>Item</th><th>Revision</th><th>In combined PDF</th></tr></thead>
              <tbody>{k.items.map((i, n) => <tr key={i.itemId}><td>{n + 1}</td><td>{ITEM_LABEL[i.kind]}: {i.label}</td><td>{i.revision ?? "—"}</td><td>{i.merged ? "Yes" : `Separate attachment (${i.filename})`}</td></tr>)}</tbody>
            </table>
          </Card>
          <Card title="Emails" padded={false}>
            {k.sends.length === 0 ? <p className="p-4 text-sm text-slate-500">None prepared.</p> : k.sends.map((s) => {
              const rec = s.recipients as unknown as Recipient[];
              const locked = ["QUEUED", "SENT", "UNCERTAIN"].includes(s.sendState);
              return (
                <div key={s.id} className="border-b border-slate-100 p-4 last:border-0 dark:border-navy-800">
                  <p className="text-sm font-semibold">{s.subject} <Badge tone={SEND_TONE[s.sendState]}>{human(s.sendState)}</Badge> {s.preparation === "AI_ASSISTED" && <Badge tone="blue">AI-assisted wording</Badge>}</p>
                  <p className="text-xs text-slate-500">To: {rec.map((r) => `${r.name} <${r.email}>`).join(", ")}</p>
                  <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-50 p-2 text-sm dark:bg-navy-800">{s.body}</pre>
                  <p className="mt-1 text-xs text-slate-500">Prepared by {name(s.createdById)} · {fmtDateTime(s.createdAt)}{s.approvedAt ? ` · approved by ${name(s.approvedById)} ${fmtDateTime(s.approvedAt)}` : ""}{s.sentAt ? ` · sent ${fmtDateTime(s.sentAt)}` : ""}{s.sendError ? ` · ${s.sendError}` : ""}</p>
                  {send && !locked && k.status === "APPROVED" && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {!s.approvalHash ? (
                        <ConfirmAction action={approveSendAction} fields={{ id: s.id, expectedVersion: String(s.version) }} label="Approve email" variant="success" confirmText="Approve exactly this package, these recipients and this text. Any change clears the approval." />
                      ) : (
                        <ConfirmAction action={sendPackageAction} fields={{ id: s.id, expectedVersion: String(s.version), hash: s.approvalHash }} label="Send" variant="primary" confirmText={`Send to ${rec.map((r) => r.email).join(", ")} through the configured email provider?`} />
                      )}
                      {k.switches.crm && (
                        <details className="w-full"><summary className="cursor-pointer text-sm">Edit</summary>
                          <ActionForm action={updateSendAction}>
                            <input type="hidden" name="id" value={s.id} /><input type="hidden" name="expectedVersion" value={s.version} />
                            {recipientPicker(rec.map((r) => r.contactId))}
                            <label className="mt-3 block"><span className="label">Subject</span><input name="subject" className="input" defaultValue={s.subject} /></label>
                            <label className="mt-3 block"><span className="label">Text</span><textarea name="body" rows={6} className="input" defaultValue={s.body} /></label>
                            <input type="hidden" name="preparation" value={s.preparation} />
                            <SubmitButton size="sm">Save (clears approval)</SubmitButton>
                          </ActionForm>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Approval">
            {k.status === "DRAFT" ? (approve ? <ConfirmAction action={approvePackageAction} fields={{ id: k.id, sha256: k.sha256 ?? "" }} label="Approve package" variant="success" confirmText="Approve this exact package (file fingerprint shown). Any earlier approved package of this project becomes superseded." /> : <p className="text-sm text-slate-500">Waiting for approval.</p>)
              : <p className="text-sm">Approved by {name(k.approvedById)} · {fmtDateTime(k.approvedAt)}</p>}
            <p className="mt-2 text-xs text-slate-500">Created by {name(k.createdById)} · {fmtDateTime(k.createdAt)}</p>
          </Card>
          {send && k.status === "APPROVED" && (
            <Card title="Prepare an email" subtitle="Recipients come only from the CRM: contacts of this project's client company or linked to the project.">
              {!k.switches.crm ? <Notice tone="info">The CRM connection for safety packages is switched off.</Notice> : (
                <ActionForm action={prepareSendAction} resetOnSuccess>
                  <input type="hidden" name="packageId" value={k.id} />
                  {recipientPicker([])}
                  <label className="mt-3 block"><span className="label">Subject</span><input name="subject" className="input" required defaultValue={`Project safety documentation — ${k.project.name}`} /></label>
                  <label className="mt-3 block"><span className="label">Text</span><textarea name="body" rows={6} className="input" required defaultValue={`Hello,\n\nPlease find attached our project safety package for ${k.project.name}.\n\nKind regards,\nAshrah Painting Ltd.`} /></label>
                  <label className="mt-3 block"><span className="label">Wording</span><select name="preparation" className="input"><option value="MANUAL">Written by me</option><option value="AI_ASSISTED">Adapted from an AI Assistant draft I reviewed</option></select></label>
                  <SubmitButton>Prepare</SubmitButton>
                </ActionForm>
              )}
              {!k.switches.email && <p className="mt-3 text-xs text-amber-700">External safety email is switched off: emails can be prepared and approved but not sent.</p>}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
