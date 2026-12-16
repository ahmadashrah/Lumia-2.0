import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { listTemplates, listSubmissions } from "@/modules/safety/forms";
import { listCategories } from "@/modules/safety/library";
import { listSafetyProjects } from "@/modules/safety/projects";
import { Badge, Card, EmptyState, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { createTemplateAction, startSubmissionAction } from "../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../tabs";
import { human } from "../status";

export const metadata = { title: "Safety Forms" };

export default async function Forms() {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const [templates, records, categories, projects] = await Promise.all([
    pageData(() => listTemplates(actor, { includeArchived: true })),
    pageData(() => listSubmissions(actor, {})),
    pageData(() => listCategories(actor)),
    tryData(() => listSafetyProjects(actor)),
  ]);
  const manage = isCeo(actor) || can(actor, "safety.forms.manage");
  const active = templates.filter((t) => !t.archivedAt && t.current);
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="Safety Forms" subtitle="Blank templates (fillable PDFs or digital forms) are kept separate from completed records. Signatures are never automatic: each person signs with their own password." />
      <SafetyTabs active="forms" />
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-6">
          <Card title="Blank templates" padded={false}>
            {templates.length === 0 ? <div className="p-5"><EmptyState title="No form templates yet" /></div> : (
              <table className="table-base">
                <thead><tr><th>Template</th><th>Type</th><th>Current version</th><th /></tr></thead>
                <tbody>
                  {templates.map((t) => (
                    <tr key={t.id}>
                      <td><Link className="font-medium underline" href={`/safety/forms/${t.id}`}>{t.name}</Link> {t.confidential && <Badge tone="red">Confidential</Badge>} {t.requiresSignature && <Badge tone="blue">Signature</Badge>} {t.archivedAt && <Badge>Archived</Badge>}</td>
                      <td>{t.kind === "PDF" ? "Fillable PDF" : "Digital form"}</td>
                      <td>{t.current ? `v${t.current.version} · ${fmtDateTime(t.current.publishedAt)}` : <span className="text-amber-700">Not published</span>}</td>
                      <td />
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title="Completed records" subtitle="Confidential incident, near-miss and health records are listed only for people allowed to read them." padded={false}>
            {records.length === 0 ? <div className="p-5"><EmptyState title="No records" /></div> : (
              <table className="table-base">
                <thead><tr><th>Record</th><th>Form</th><th>Status</th><th>Started</th></tr></thead>
                <tbody>
                  {records.map((r) => (
                    <tr key={r.id}>
                      <td><Link className="font-medium underline" href={`/safety/forms/records/${r.id}`}>{r.code}</Link> {r.confidential && <Badge tone="red">Confidential</Badge>}</td>
                      <td>{r.templateVersion.template.name} <span className="text-xs text-slate-500">v{r.templateVersion.version}</span></td>
                      <td><Badge tone={r.status === "DRAFT" ? "amber" : r.status === "REVIEWED" ? "green" : "blue"}>{human(r.status)}</Badge></td>
                      <td>{fmtDateTime(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Fill in a form">
            {active.length === 0 ? <EmptyState title="No published templates" /> : (
              <ActionForm action={startSubmissionAction}>
                <label className="block"><span className="label">Form</span><select name="templateId" className="input" required>{active.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
                <label className="mt-3 block"><span className="label">Project (optional)</span>
                  <select name="projectId" className="input"><option value="">No project</option>{projects.ok && projects.data.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select>
                </label>
                <SubmitButton>Start</SubmitButton>
              </ActionForm>
            )}
          </Card>
          {manage && (
            <Card title="New template">
              <ActionForm action={createTemplateAction}>
                <label className="block"><span className="label">Name</span><input name="name" className="input" required /></label>
                <label className="mt-3 block"><span className="label">Type</span><select name="kind" className="input"><option value="DIGITAL">Digital form (fields defined in LUMIA)</option><option value="PDF">Fillable PDF uploaded by the company</option></select></label>
                <label className="mt-3 block"><span className="label">Category</span><select name="categoryId" className="input"><option value="">None</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                <label className="mt-3 block"><span className="label">Description</span><textarea name="description" rows={2} className="input" /></label>
                <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" name="requiresSignature" defaultChecked /> Requires the author&apos;s signature (password re-entry)</label>
                <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" name="confidential" /> Confidential (incident, near miss or health information)</label>
                <SubmitButton>Create</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
