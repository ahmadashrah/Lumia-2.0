import Link from "next/link";
import { Upload } from "lucide-react";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getMaterial, listManufacturers, DOC_TYPE_LABEL } from "@/modules/ops/materials";
import { listProjects } from "@/modules/ops/projects";
import { Badge, Card, EmptyState, LinkButton, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { archiveDocAction, archiveMaterialAction, linkProjectAction, unlinkProjectAction, updateMaterialAction } from "../actions";

export const metadata = { title: "Material" };

function size(b: number) {
  return b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
}

export default async function MaterialPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requirePagePermission(["ops.materials.read", "ops.materials.manage"], "ops");
  const m = await pageData(() => getMaterial(actor, id));
  const manage = isCeo(actor) || can(actor, "ops.materials.manage");
  const [makers, projects] = manage ? await Promise.all([pageData(() => listManufacturers(actor)), pageData(() => listProjects(actor))]) : [[], []];
  const linked = new Set(m.projectLinks.filter((l) => !l.removedAt).map((l) => l.projectId));
  return (
    <>
      <PageHeader
        eyebrow={`Material Library · ${m.manufacturer.name}`}
        tone="ops"
        title={<span>{m.productName} {m.archivedAt && <Badge>Archived</Badge>}</span>}
        subtitle={[m.productCode, m.category, m.finishes.join(" · ")].filter(Boolean).join(" — ")}
        back={{ href: "/ops/materials", label: "Material Library" }}
        actions={manage ? (
          <div className="flex flex-wrap gap-2">
            {!m.archivedAt && <LinkButton href={`/ops/materials/upload?material=${m.id}`}><Upload size={16} aria-hidden /> Upload Data Sheets</LinkButton>}
            <ConfirmAction action={archiveMaterialAction} fields={{ id: m.id, archive: m.archivedAt ? "0" : "1" }} label={m.archivedAt ? "Restore" : "Archive"} confirmText={m.archivedAt ? "Restore this material to the library?" : "Archive this material? Documents and history are kept; it can be restored."} requireReason />
          </div>
        ) : undefined}
      />
      {m.archivedAt && <p className="mb-4 text-sm text-slate-600">Archived: {m.archiveReason}</p>}
      <div className="grid gap-6 xl:grid-cols-[1fr_400px]">
        <div className="space-y-6">
          <Card title="Documents" subtitle="Stored exactly as uploaded by the manufacturer. The newest revision is current; earlier revisions remain available.">
            {m.documents.length === 0 ? <EmptyState title="No documents yet" /> : (
              <ul className="divide-y divide-slate-200 dark:divide-navy-700">
                {m.documents.map((d) => (
                  <li key={d.id} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium">{d.title} <Badge tone="blue">{DOC_TYPE_LABEL[d.type]}</Badge> {d.archivedAt && <Badge>Archived</Badge>}</p>
                      {manage && <ConfirmAction action={archiveDocAction} fields={{ id: d.id, materialId: m.id, archive: d.archivedAt ? "0" : "1" }} label={d.archivedAt ? "Restore" : "Archive"} confirmText={d.archivedAt ? "Restore this document?" : "Archive this document? Employees will no longer see it; all revisions are kept."} requireReason />}
                    </div>
                    <ul className="mt-2 space-y-1 text-sm">
                      {d.revisions.map((r, i) => (
                        <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="font-mono">Rev {r.revision}</span>
                          {i === 0 ? <Badge tone="green">Current</Badge> : <Badge>Superseded</Badge>}
                          {r.label && <span>{r.label}</span>}
                          <span className="text-slate-500">{fmtDateTime(r.uploadedAt)}{r.file ? ` · ${r.file.originalName} · ${size(r.file.sizeBytes)}` : ""}</span>
                          {r.file?.mimeType === "application/pdf" && <a className="text-ops hover:underline" href={`/api/files/${r.fileId}?inline=1`} target="_blank" rel="noopener">Preview</a>}
                          <a className="text-ops hover:underline" href={`/api/files/${r.fileId}`}>Download</a>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {manage && (
            <Card title="Edit details">
              <ActionForm action={updateMaterialAction}>
                <input type="hidden" name="id" value={m.id} />
                <input type="hidden" name="version" value={m.version} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block"><span className="label">Manufacturer</span><select name="manufacturerId" defaultValue={m.manufacturerId} className="input">{makers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                  <label className="block"><span className="label">Product name</span><input name="productName" defaultValue={m.productName} className="input" required /></label>
                  <label className="block"><span className="label">Product code</span><input name="productCode" defaultValue={m.productCode ?? ""} className="input" /></label>
                  <label className="block"><span className="label">Category</span><input name="category" defaultValue={m.category} className="input" required /></label>
                </div>
                <label className="block"><span className="label">Finishes (separate with ;)</span><input name="finishes" defaultValue={m.finishes.join("; ")} className="input" /></label>
                <label className="block"><span className="label">Description</span><textarea name="description" defaultValue={m.description ?? ""} rows={3} className="input" /></label>
                <label className="block"><span className="label">Notes</span><textarea name="notes" defaultValue={m.notes ?? ""} rows={2} className="input" /></label>
                <SubmitButton>Save changes</SubmitButton>
              </ActionForm>
            </Card>
          )}
          {!manage && (m.description || m.notes) && <Card title="Details"><p className="whitespace-pre-line text-sm">{m.description}</p>{m.notes && <p className="mt-2 whitespace-pre-line text-sm text-slate-600">{m.notes}</p>}</Card>}
        </div>
        <Card title="Approved for projects" subtitle="The project references this library record; no file is copied.">
          <ul className="space-y-2 text-sm">
            {m.projectLinks.filter((l) => !l.removedAt).map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2">
                <Link className="text-ops hover:underline" href={`/ops/projects/${l.projectId}`}>{l.project.code} · {l.project.name}</Link>
                {manage && <ConfirmAction action={unlinkProjectAction} fields={{ projectId: l.projectId, materialId: m.id }} label="Remove" confirmText="Remove this material from the project? Employees will no longer see its data sheets there." requireReason />}
              </li>
            ))}
            {linked.size === 0 && <li className="text-slate-500">Not associated with any project you can see.</li>}
          </ul>
          {manage && !m.archivedAt && (
            <ActionForm action={linkProjectAction} resetOnSuccess className="mt-4">
              <input type="hidden" name="materialId" value={m.id} />
              <label className="block"><span className="label">Approve for project</span><select name="projectId" className="input" required><option value="">Choose…</option>{projects.filter((p) => !linked.has(p.id)).map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
              <label className="block"><span className="label">Note (optional)</span><input name="notes" className="input" maxLength={500} /></label>
              <SubmitButton size="sm">Associate</SubmitButton>
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
