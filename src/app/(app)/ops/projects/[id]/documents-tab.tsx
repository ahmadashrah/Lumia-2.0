import type { Actor } from "@/modules/platform/context";
import type { getProject } from "@/modules/ops/projects";
import { listDocuments } from "@/modules/ops/documents";
import { Card, Badge, EmptyState, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton, ConfirmAction } from "@/components/client/action-form";
import { createDocumentAction, addRevisionAction, archiveDocumentAction } from "../../actions";
import { FileLink } from "@/components/file-link";

type Project = Awaited<ReturnType<typeof getProject>>;
export const DOC_CATEGORIES = [["DRAWING", "Drawing"], ["SPECIFICATION", "Specification"], ["ADDENDUM", "Addendum"], ["PAINT_SCHEDULE", "Paint schedule"], ["SAFETY", "Safety"], ["OTHER", "Other"]] as const;

export async function DocumentsTab({ actor, project, manage }: { actor: Actor; project: Project; manage: boolean }) {
  const docs = await listDocuments(actor, project.id);
  return (
    <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
      <Card title="Documents" padded={false}>
        {docs.length === 0 ? <div className="p-4"><EmptyState title="No documents yet" /></div> : (
          <ul className="divide-y divide-slate-100 dark:divide-navy-800">
            {docs.map((d) => {
              const cur = d.revisions[0];
              return (
                <li key={d.id} className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-medium">{d.title}</span> <Badge>{DOC_CATEGORIES.find((c) => c[0] === d.category)?.[1]}</Badge>
                      {d.source !== "manual" && <Badge tone="amber" className="ms-1">From tender handover</Badge>}
                      <div className="text-xs text-slate-500">Current: revision {cur?.revision}{cur?.label ? ` (${cur.label})` : ""} · {fmtDateTime(cur?.uploadedAt)}</div>
                    </div>
                    {cur?.file && <FileLink file={cur.file} />}
                  </div>
                  {d.revisions.length > 1 && (
                    <details className="mt-2 text-xs">
                      <summary className="cursor-pointer text-slate-500">Revision history ({d.revisions.length})</summary>
                      <ul className="mt-1 space-y-1">
                        {d.revisions.map((r) => <li key={r.id} className="flex items-center justify-between gap-2"><span>Rev {r.revision}{r.label ? ` (${r.label})` : ""} — {fmtDateTime(r.uploadedAt)}{r.notes ? ` — ${r.notes}` : ""}</span>{r.file && <FileLink file={r.file} compact />}</li>)}
                      </ul>
                    </details>
                  )}
                  {manage && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs font-medium text-slate-600">Upload new revision / archive</summary>
                      <ActionForm action={addRevisionAction} className="mt-2" resetOnSuccess>
                        <input type="hidden" name="projectId" value={project.id} />
                        <input type="hidden" name="documentId" value={d.id} />
                        <div className="grid gap-2 sm:grid-cols-3">
                          <input type="file" name="file" required className="input sm:col-span-2" />
                          <input name="label" placeholder="Label e.g. Rev C" className="input" />
                        </div>
                        <input name="notes" placeholder="What changed" className="input" />
                        <SubmitButton size="sm" variant="secondary">Upload revision</SubmitButton>
                      </ActionForm>
                      <div className="mt-2"><ConfirmAction action={archiveDocumentAction} fields={{ projectId: project.id, documentId: d.id }} label="Archive document" confirmText="Archived documents are hidden but all revisions are kept." requireReason /></div>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {manage && (
        <Card title="Upload document">
          <ActionForm action={createDocumentAction} resetOnSuccess>
            <input type="hidden" name="projectId" value={project.id} />
            <label className="block"><span className="label">Title *</span><input name="title" required className="input" /></label>
            <label className="block"><span className="label">Category</span><select name="category" className="input">{DOC_CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="block"><span className="label">Site</span><select name="siteId" className="input"><option value="">All sites</option>{project.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label className="block"><span className="label">Revision label</span><input name="label" className="input" placeholder="e.g. Rev A" /></label>
            <label className="block"><span className="label">File * (PDF, image, DWG, Office)</span><input type="file" name="file" required className="input" /></label>
            <SubmitButton>Upload</SubmitButton>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}
