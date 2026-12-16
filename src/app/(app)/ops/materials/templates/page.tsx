import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listTemplates } from "@/modules/ops/pdf-templates";
import { Badge, Card, EmptyState, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { archiveTemplateAction, uploadTemplateAction } from "../actions";
import { MsTabs } from "../tabs";

export const metadata = { title: "PDF templates" };

export default async function Templates() {
  const actor = await requirePagePermission(["ops.pdf_templates.manage", "ops.drawdowns.manage"], "ops");
  const rows = await pageData(() => listTemplates(actor, { includeArchived: true }));
  const manage = isCeo(actor) || can(actor, "ops.pdf_templates.manage");
  return (
    <>
      <PageHeader eyebrow="Operations · Materials & Submittals" tone="ops" title="PDF Templates" subtitle="Upload the supplier's official drawdown form. Its fields are read from the PDF itself; an administrator maps them before use. The uploaded original is never changed." />
      <MsTabs active="templates" />
      {rows.length === 0 && <Notice tone="warn" title="Template configuration pending">No official supplier form has been uploaded. LUMIA does not provide or imitate a Sherwin-Williams form; until one is uploaded and mapped, attach a completed PDF manually to each request.</Notice>}
      <div className="mt-4 grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-3">
          {rows.map((t) => (
            <Card key={t.id} title={<span className="flex flex-wrap items-center gap-2">{t.name} {t.archivedAt ? <Badge>Archived</Badge> : t.status === "READY" ? <Badge tone="green">Ready · {t.capacity} colour row(s)</Badge> : <Badge tone="amber">Pending mapping</Badge>}</span>} subtitle={`${t.supplier} · ${t.versions.length} version(s)${t.current ? ` · current v${t.current.version} (${t.current.kind === "FILLABLE" ? "fillable form" : "non-fillable, positioned text"}) uploaded ${fmtDateTime(t.current.uploadedAt)}` : ""}`}
              actions={manage ? <ConfirmAction action={archiveTemplateAction} fields={{ id: t.id, archive: t.archivedAt ? "0" : "1" }} label={t.archivedAt ? "Restore" : "Archive"} confirmText={t.archivedAt ? "Restore this template?" : "Archive this template? Requests already generated keep their PDFs."} requireReason /> : undefined}>
              <div className="flex flex-wrap gap-3 text-sm">
                {t.current && <Link className="text-ops hover:underline" href={`/ops/materials/templates/${t.current.id}`}>{manage ? "Field mapping" : "View fields"}</Link>}
                {t.current && <a className="text-ops hover:underline" href={`/api/files/${t.current.fileId}?inline=1`} target="_blank" rel="noopener">Preview original</a>}
              </div>
              {manage && !t.archivedAt && (
                <details className="mt-3"><summary className="cursor-pointer text-sm">Upload a new version</summary>
                  <ActionForm action={uploadTemplateAction}><input type="hidden" name="templateId" value={t.id} /><input type="file" name="file" accept="application/pdf" required className="input" /><SubmitButton size="sm">Upload version</SubmitButton><p className="text-xs text-slate-500">A new version starts unmapped (pending).</p></ActionForm>
                </details>
              )}
            </Card>
          ))}
          {rows.length === 0 && <Card><EmptyState title="No templates" /></Card>}
        </div>
        {manage && (
          <Card title="Upload an official form">
            <ActionForm action={uploadTemplateAction}>
              <label className="block"><span className="label">Template name</span><input name="name" className="input" required placeholder="e.g. Sherwin-Williams drawdown request (2026)" /></label>
              <label className="block"><span className="label">Supplier</span><input name="supplier" defaultValue="Sherwin-Williams" className="input" required /></label>
              <label className="block"><span className="label">PDF (fillable or not)</span><input type="file" name="file" accept="application/pdf" required className="input" /></label>
              <SubmitButton>Upload and read fields</SubmitButton>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
