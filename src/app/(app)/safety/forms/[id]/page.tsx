import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getTemplate } from "@/modules/safety/forms";
import { Badge, Card, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { archiveTemplateAction, publishTemplateAction, startSubmissionAction } from "../../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../../tabs";
import { fileUrl } from "../../status";

export const metadata = { title: "Form template" };

export default async function TemplateDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const t = await pageData(() => getTemplate(actor, id));
  const manage = isCeo(actor) || can(actor, "safety.forms.manage");
  const fieldsText = t.currentFields.map((f) => [f.key, f.label, f.type, f.required ? "yes" : "no", f.options?.join("; ") ?? ""].join(" | ")).join("\n");
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" back={{ href: "/safety/forms", label: "Safety Forms" }} title={t.name} subtitle={t.kind === "PDF" ? "Fillable PDF template" : "Digital form template"}
        actions={manage ? <ConfirmAction action={archiveTemplateAction} fields={{ id: t.id, archive: t.archivedAt ? "0" : "1" }} label={t.archivedAt ? "Restore" : "Archive"} confirmText="Completed records keep the version they were filled on." requireReason /> : undefined} />
      <SafetyTabs active="forms" />
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-6">
          <Card title={t.current ? `Current version ${t.current.version}` : "Not published"}>
            {t.confidential && <Notice tone="warn">Completed records of this form are confidential.</Notice>}
            {t.current?.fileId && <p className="text-sm"><a className="underline" href={fileUrl(t.current.fileId)}>Download the blank PDF</a> (completed copies are uploaded on each record).</p>}
            {t.currentFields.length > 0 && (
              <table className="table-base mt-2">
                <thead><tr><th>Key</th><th>Label</th><th>Type</th><th>Required</th></tr></thead>
                <tbody>{t.currentFields.map((f) => <tr key={f.key}><td className="font-mono text-xs">{f.key}</td><td>{f.label}</td><td>{f.type}{f.options ? ` (${f.options.join(", ")})` : ""}</td><td>{f.required ? "Yes" : "No"}</td></tr>)}</tbody>
              </table>
            )}
            {t.current && !t.archivedAt && (
              <ActionForm action={startSubmissionAction}><input type="hidden" name="templateId" value={t.id} /><SubmitButton size="sm">Fill in this form</SubmitButton></ActionForm>
            )}
          </Card>
          <Card title="Version history" padded={false}>
            <table className="table-base">
              <thead><tr><th>Version</th><th>Published</th><th>Notes</th></tr></thead>
              <tbody>{t.versions.map((v) => <tr key={v.id}><td>v{v.version} {v.id === t.current?.id && <Badge tone="green">Current</Badge>}</td><td>{fmtDateTime(v.publishedAt)}</td><td>{v.notes ?? "—"}</td></tr>)}</tbody>
            </table>
          </Card>
        </div>
        {manage && !t.archivedAt && (
          <Card title="Publish a new version" subtitle="Versions are immutable. Earlier records stay linked to the version they used.">
            <ActionForm action={publishTemplateAction}>
              <input type="hidden" name="id" value={t.id} />
              {t.kind === "PDF" ? (
                <label className="block"><span className="label">Blank fillable PDF</span><input type="file" name="file" accept="application/pdf" required className="input" /></label>
              ) : (
                <label className="block"><span className="label">Fields — one per line: key | label | type | required (yes/no) | options (a; b; c)</span>
                  <textarea name="fields" rows={10} className="input font-mono text-xs" defaultValue={fieldsText || "task | Task being performed | text | yes\nhazards | Hazards identified | textarea | yes\nppe | PPE checked | checkbox | yes"} />
                  <span className="text-xs text-slate-500">Types: text, textarea, number, date, checkbox, select.</span>
                </label>
              )}
              <label className="mt-3 block"><span className="label">Notes</span><input name="notes" className="input" /></label>
              <SubmitButton>Publish version</SubmitButton>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
