import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getDocument, listCategories } from "@/modules/safety/library";
import { Badge, Card, DefinitionList, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { archiveDocumentAction, decideRevisionAction, updateDocumentAction, uploadRevisionAction } from "../../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../../tabs";
import { REVISION_LABEL, REVISION_TONE, fileUrl } from "../../status";
import { DocumentFields } from "../doc-fields";

export const metadata = { title: "Safety document" };

const previewable = (m: string) => m === "application/pdf" || m.startsWith("image/") || m.startsWith("video/") || m === "text/plain";

export default async function ManualDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const [d, categories] = await Promise.all([pageData(() => getDocument(actor, id)), pageData(() => listCategories(actor))]);
  const manage = isCeo(actor) || can(actor, "safety.library.manage");
  const cur = d.current;
  const name = (u: string | null) => (u ? (d.users[u] ?? "—") : "—");
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" back={{ href: "/safety/manuals", label: "Safety Manuals" }} title={d.title} subtitle={`${d.category.name}${d.archivedAt ? " · archived" : ""}`}
        actions={manage ? <ConfirmAction action={archiveDocumentAction} fields={{ id: d.id, archive: d.archivedAt ? "0" : "1" }} label={d.archivedAt ? "Restore" : "Archive"} confirmText={d.archivedAt ? "Make this document available again?" : "Archive this document? Employees will no longer see it. All revisions stay on record."} requireReason /> : undefined} />
      <SafetyTabs active="manuals" />
      {!cur && <Notice tone="warn" title="No approved revision">Employees see nothing from this document until a revision is approved by someone other than its uploader.</Notice>}
      <div className="mt-4 grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-6">
          {cur && (
            <Card title={<span>Current approved revision {cur.revision} <Badge tone="green">Current</Badge></span>} subtitle={`${cur.originalName} · published ${fmtDateTime(cur.publishedAt)} · approved by ${name(cur.decidedById)}`}
              actions={<><a className="text-sm underline" href={fileUrl(cur.fileId, true)} target="_blank" rel="noopener">Open</a> <a className="ml-3 text-sm underline" href={fileUrl(cur.fileId)}>Download original</a></>}>
              {previewable(cur.mimeType) ? (
                cur.mimeType.startsWith("image/") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={fileUrl(cur.fileId, true)} alt={d.title} className="max-h-[600px] rounded" />
                ) : cur.mimeType.startsWith("video/") ? (
                  <video src={fileUrl(cur.fileId, true)} controls className="w-full rounded" />
                ) : (
                  <iframe src={fileUrl(cur.fileId, true)} title={d.title} className="h-[600px] w-full rounded border border-slate-200 dark:border-navy-700" />
                )
              ) : <p className="text-sm text-slate-600">This format cannot be previewed in the browser. Download the original.</p>}
            </Card>
          )}
          <Card title="Revision history" subtitle="Every revision is kept with its uploader, approval and publication dates." padded={false}>
            <table className="table-base">
              <thead><tr><th>Rev</th><th>File</th><th>Change</th><th>Uploaded</th><th>Decision</th><th /></tr></thead>
              <tbody>
                {d.revisions.map((r) => (
                  <tr key={r.id}>
                    <td>{r.revision}</td>
                    <td><a className="underline" href={fileUrl(r.fileId)}>{r.originalName}</a></td>
                    <td className="max-w-xs">{r.changeSummary ?? "—"} {r.materialChange && <Badge tone="amber">Material change</Badge>}</td>
                    <td>{name(r.uploadedById)}<br /><span className="text-xs text-slate-500">{fmtDateTime(r.uploadedAt)}</span></td>
                    <td><Badge tone={REVISION_TONE[r.status]}>{REVISION_LABEL[r.status]}</Badge>{r.decidedById && <span className="block text-xs text-slate-500">{name(r.decidedById)} · {fmtDateTime(r.decidedAt)}{r.decisionNote ? ` · ${r.decisionNote}` : ""}</span>}{r.supersededAt && <span className="block text-xs text-slate-500">Superseded {fmtDateTime(r.supersededAt)}</span>}</td>
                    <td>
                      {manage && r.status === "PENDING_APPROVAL" && (
                        <div className="flex gap-1">
                          <ConfirmAction action={decideRevisionAction} fields={{ revisionId: r.id, decision: "APPROVE" }} label="Approve" variant="success" confirmText={`Approve revision ${r.revision} as the current procedure? The previous approved revision becomes superseded. You cannot approve a revision you uploaded.`} />
                          <ConfirmAction action={decideRevisionAction} fields={{ revisionId: r.id, decision: "REJECT" }} label="Reject" variant="danger" confirmText="Reject this revision?" requireReason />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Details">
            <DefinitionList items={[["Audience", d.audience === "ALL_STAFF" ? "All staff (portal)" : "Management only"], ["Emergency information", d.isEmergency ? "Yes" : "No"], ["Language", d.language], ["Tags", d.tags.join(", ") || "—"], ["Created by", name(d.createdById)]]} />
            {d.description && <p className="mt-3 text-sm">{d.description}</p>}
          </Card>
          {manage && !d.archivedAt && (
            <>
              <Card title="Upload a new revision" subtitle="It replaces the current revision only after approval by another person.">
                <ActionForm action={uploadRevisionAction} resetOnSuccess>
                  <input type="hidden" name="id" value={d.id} />
                  <label className="block"><span className="label">File</span><input type="file" name="file" required className="input" /></label>
                  <label className="mt-3 block"><span className="label">What changed</span><textarea name="changeSummary" required rows={2} className="input" /></label>
                  <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" name="materialChange" /> Material change to the procedure (courses that use it are flagged for possible retraining)</label>
                  <SubmitButton>Upload revision</SubmitButton>
                </ActionForm>
              </Card>
              <Card title="Edit details">
                <ActionForm action={updateDocumentAction}>
                  <input type="hidden" name="id" value={d.id} />
                  <input type="hidden" name="expectedVersion" value={d.version} />
                  <DocumentFields categories={categories} d={d} />
                  <SubmitButton>Save</SubmitButton>
                </ActionForm>
              </Card>
            </>
          )}
        </div>
      </div>
    </>
  );
}
