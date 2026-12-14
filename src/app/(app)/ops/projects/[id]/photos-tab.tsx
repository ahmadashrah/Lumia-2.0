import type { Actor } from "@/modules/platform/context";
import type { getProject } from "@/modules/ops/projects";
import { listPhotos } from "@/modules/ops/documents";
import { can } from "@/modules/platform/permissions/check";
import { Card, EmptyState, Badge, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton, ConfirmAction } from "@/components/client/action-form";
import { uploadPhotoAction, photoApprovalAction } from "../../actions";

type Project = Awaited<ReturnType<typeof getProject>>;

export async function PhotosTab({ actor, project, manage }: { actor: Actor; project: Project; manage: boolean }) {
  const photos = await listPhotos(actor, project.id);
  const canApprove = can(actor, "ops.client_reports.prepare");
  return (
    <div className="space-y-6">
      {manage && (
        <Card title="Upload photos">
          <ActionForm action={uploadPhotoAction} resetOnSuccess>
            <input type="hidden" name="projectId" value={project.id} />
            <div className="grid gap-3 sm:grid-cols-3">
              <input type="file" name="photos" accept="image/*" multiple required className="input sm:col-span-2" />
              <select name="siteId" className="input"><option value="">No specific site</option>{project.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            </div>
            <input name="caption" placeholder="Caption (optional)" className="input" />
            <SubmitButton>Upload</SubmitButton>
          </ActionForm>
        </Card>
      )}
      {photos.length === 0 ? <EmptyState title="No photos yet" /> : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {photos.map((p) => (
            <figure key={p.id} className="card overflow-hidden">
              <a href={`/api/files/${p.fileId}?inline=1`} target="_blank" rel="noopener">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/files/${p.fileId}?inline=1`} alt={p.caption ?? "Project photo"} loading="lazy" className="aspect-square w-full bg-slate-100 object-cover" />
              </a>
              <figcaption className="space-y-1 p-2 text-xs">
                <div className="truncate">{p.caption ?? <span className="text-slate-400">No caption</span>}</div>
                <div className="text-slate-400">{fmtDateTime(p.uploadedAt)}{p.reportId ? " · from report" : ""}</div>
                {p.approvedForClient && <Badge tone="green">Approved for client</Badge>}
                {canApprove && <ConfirmAction action={photoApprovalAction} fields={{ projectId: project.id, photoId: p.id, approved: String(!p.approvedForClient) }} label={p.approvedForClient ? "Withdraw client approval" : "Approve for client"} confirmText="Approved photos can be attached to client daily reports." />}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}
