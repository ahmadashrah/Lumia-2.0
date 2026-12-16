import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { projectWorkspace, listTenderSafetyDocuments, ITEM_LABEL, PACKAGEABLE, type ItemKind } from "@/modules/safety/projects";
import { listCurrentApproved } from "@/modules/safety/library";
import { listCourses, trainingMatrix } from "@/modules/safety/training";
import { STATUS_LABEL } from "@/modules/safety/hazards";
import { Badge, Card, EmptyState, Notice, PageHeader, Unavailable, fmtDate, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { addProjectItemAction, attachTenderDocAction, createPackageAction, removeProjectItemAction, uploadProjectFileAction } from "../../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../../tabs";
import { HAZARD_TONE, PACKAGE_TONE, TRAINING_LABEL, TRAINING_TONE, fileUrl, human } from "../../status";

export const metadata = { title: "Project safety workspace" };

export default async function Workspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const ws = await pageData(() => projectWorkspace(actor, id));
  const manage = isCeo(actor) || can(actor, "safety.projects.manage");
  const [docs, courses, matrix, tender] = await Promise.all([
    manage ? pageData(() => listCurrentApproved(actor)) : Promise.resolve([]),
    manage ? tryData(() => listCourses(actor)) : Promise.resolve(null),
    tryData(() => trainingMatrix(actor, { projectId: id })),
    ws.switches.tender ? tryData(() => listTenderSafetyDocuments(actor, id)) : Promise.resolve(null),
  ]);
  const p = ws.project;
  const linked = new Set(ws.items.map((i) => `${i.kind}:${i.refId}`));
  const packageable = ws.items.filter((i) => PACKAGEABLE.includes(i.kind as ItemKind));
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" back={{ href: "/safety/projects", label: "Project Safety" }} title={`${p.code} · ${p.name}`} subtitle={`Project safety workspace${p.companyReference ? ` · ${p.companyReference}` : ""}`} />
      <SafetyTabs active="projects" />
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-6">
          <Card title="Workspace items" subtitle="Site plans, client requirements, procedures, SDS, completed forms, hazard assessments, meetings and inspections." padded={false}>
            {ws.items.length === 0 ? <div className="p-5"><EmptyState title="Nothing added yet" /></div> : (
              <table className="table-base">
                <thead><tr><th>Type</th><th>Item</th><th>Added</th><th /></tr></thead>
                <tbody>{ws.items.map((i) => (
                  <tr key={i.id}>
                    <td>{ITEM_LABEL[i.kind as ItemKind] ?? i.kind}</td>
                    <td>
                      {i.kind === "DOCUMENT" ? <Link className="underline" href={`/safety/manuals/${i.refId}`}>{i.label}</Link> : i.kind === "FORM" ? <Link className="underline" href={`/safety/forms/records/${i.refId}`}>{i.label}</Link> : i.kind === "HAZARD" ? <Link className="underline" href={`/safety/hazards/${i.refId}`}>{i.label}</Link> : i.kind === "COURSE" ? <Link className="underline" href={`/safety/training/${i.refId}`}>{i.label}</Link> : i.fileId ? <a className="underline" href={fileUrl(i.fileId, true)} target="_blank" rel="noopener">{i.label}</a> : i.label}
                      {i.kind === "DOCUMENT" && (i.currentRevision ? <Badge tone="green">Rev {i.currentRevision}</Badge> : <Badge tone="amber">No approved revision</Badge>)}
                      {i.note && <p className="text-xs text-slate-500">{i.note}</p>}
                    </td>
                    <td>{i.addedByName}<br /><span className="text-xs text-slate-500">{fmtDate(i.addedAt)}</span></td>
                    <td>{manage && <ConfirmAction action={removeProjectItemAction} fields={{ id: i.id }} label="Remove" confirmText="Remove from the workspace? Packages already made keep their exact contents." requireReason />}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </Card>
          <Card title="Hazards on this project" padded={false}>
            {ws.hazards.length === 0 ? <p className="p-4 text-sm text-slate-500">None reported.</p> : (
              <table className="table-base"><tbody>{ws.hazards.map((h) => <tr key={h.id}><td><Link className="underline" href={`/safety/hazards/${h.id}`}>{h.code}</Link></td><td>{h.location}</td><td>{fmtDate(h.reportedAt)}</td><td><Badge tone={HAZARD_TONE[h.status]}>{STATUS_LABEL[h.status]}</Badge></td></tr>)}</tbody></table>
            )}
          </Card>
          <Card title="Completed forms" padded={false}>
            {ws.forms.length === 0 ? <p className="p-4 text-sm text-slate-500">None.</p> : (
              <table className="table-base"><tbody>{ws.forms.map((f) => <tr key={f.id}><td><Link className="underline" href={`/safety/forms/records/${f.id}`}>{f.code}</Link></td><td>{f.template}</td><td>{fmtDateTime(f.submittedAt)}</td><td>{f.confidential ? <Badge tone="red">Confidential</Badge> : <Badge>{human(f.status)}</Badge>}</td></tr>)}</tbody></table>
            )}
          </Card>
          <Card title="Training records of the project team" padded={false}>
            {!matrix.ok ? <div className="p-4"><Unavailable reason={matrix.error} /></div> : matrix.data.length === 0 ? <p className="p-4 text-sm text-slate-500">No training assigned to the team.</p> : (
              <table className="table-base"><tbody>{matrix.data.map((m) => <tr key={m.id}><td>{m.userName}</td><td>{m.course.title}</td><td><Badge tone={TRAINING_TONE[m.status]}>{TRAINING_LABEL[m.status]}</Badge></td></tr>)}</tbody></table>
            )}
          </Card>
          <Card title="Required qualifications">
            {ws.requirements.length === 0 ? <p className="text-sm text-slate-500">None recorded for this project. <Link className="underline" href={`/safety/certifications?projectId=${id}`}>Certifications</Link></p> : <ul className="list-disc pl-5 text-sm">{ws.requirements.map((r) => <li key={r.id}>{r.name}{r.notes ? ` — ${r.notes}` : ""}</li>)}</ul>}
          </Card>
          <Card title="Packages" subtitle="Each package keeps its exact items, revisions and file fingerprint. Approval history is preserved." padded={false}>
            {ws.packages.length === 0 ? <p className="p-4 text-sm text-slate-500">No packages yet.</p> : (
              <table className="table-base"><tbody>{ws.packages.map((k) => <tr key={k.id}><td><Link className="underline" href={`/safety/submissions/${k.id}`}>{k.code} v{k.version}</Link> · {k.title}</td><td><Badge tone={PACKAGE_TONE[k.status]}>{human(k.status)}</Badge></td><td>{k.createdByName} · {fmtDate(k.createdAt)}</td><td>{k.sends.length} email(s)</td></tr>)}</tbody></table>
            )}
          </Card>
        </div>
        {manage && (
          <div className="space-y-6">
            <Card title="Export a project safety package" subtitle="A combined PDF (index, PDFs and images); other formats travel as separate attachments. Confidential records and employee training records are never included.">
              {packageable.length === 0 ? <EmptyState title="Add items first" /> : (
                <ActionForm action={createPackageAction}>
                  <input type="hidden" name="projectId" value={id} />
                  <label className="block"><span className="label">Title</span><input name="title" className="input" required defaultValue={`Project safety package — ${p.name}`} /></label>
                  <fieldset className="mt-3"><legend className="label">Include</legend>{packageable.map((i) => <label key={i.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="itemIds" value={i.id} defaultChecked /> {ITEM_LABEL[i.kind as ItemKind]}: {i.label}</label>)}</fieldset>
                  <SubmitButton>Generate package</SubmitButton>
                </ActionForm>
              )}
            </Card>
            <Card title="Add to workspace">
              <ActionForm action={addProjectItemAction} resetOnSuccess>
                <input type="hidden" name="projectId" value={id} />
                <input type="hidden" name="kind" value="DOCUMENT" />
                <label className="block"><span className="label">Library document (SWP, SDS, manual, client requirement…)</span><select name="refId" className="input" required>{docs.filter((d) => !linked.has(`DOCUMENT:${d.id}`)).map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select></label>
                <SubmitButton size="sm">Add document</SubmitButton>
              </ActionForm>
              {ws.forms.filter((f) => !f.confidential && !linked.has(`FORM:${f.id}`)).length > 0 && (
                <ActionForm action={addProjectItemAction} resetOnSuccess>
                  <input type="hidden" name="projectId" value={id} /><input type="hidden" name="kind" value="FORM" />
                  <label className="mt-3 block"><span className="label">Completed form (inspection, hazard assessment, meeting…)</span><select name="refId" className="input">{ws.forms.filter((f) => !f.confidential && !linked.has(`FORM:${f.id}`)).map((f) => <option key={f.id} value={f.id}>{f.code} · {f.template}</option>)}</select></label>
                  <SubmitButton size="sm">Add form</SubmitButton>
                </ActionForm>
              )}
              {ws.hazards.filter((h) => !h.confidential && !linked.has(`HAZARD:${h.id}`)).length > 0 && (
                <ActionForm action={addProjectItemAction} resetOnSuccess>
                  <input type="hidden" name="projectId" value={id} /><input type="hidden" name="kind" value="HAZARD" />
                  <label className="mt-3 block"><span className="label">Hazard assessment / corrective action</span><select name="refId" className="input">{ws.hazards.filter((h) => !h.confidential && !linked.has(`HAZARD:${h.id}`)).map((h) => <option key={h.id} value={h.id}>{h.code} · {h.location}</option>)}</select></label>
                  <SubmitButton size="sm">Add hazard</SubmitButton>
                </ActionForm>
              )}
              {courses?.ok && courses.data.length > 0 && (
                <ActionForm action={addProjectItemAction} resetOnSuccess>
                  <input type="hidden" name="projectId" value={id} /><input type="hidden" name="kind" value="COURSE" />
                  <label className="mt-3 block"><span className="label">Required training (reference only)</span><select name="refId" className="input">{courses.data.filter((c) => !linked.has(`COURSE:${c.id}`)).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
                  <SubmitButton size="sm">Add course</SubmitButton>
                </ActionForm>
              )}
            </Card>
            <Card title="Upload a project file" subtitle="Site plan, client safety requirements, meeting minutes, inspection report…">
              <ActionForm action={uploadProjectFileAction} resetOnSuccess>
                <input type="hidden" name="projectId" value={id} />
                <label className="block"><span className="label">Description</span><input name="label" className="input" required /></label>
                <label className="mt-3 block"><span className="label">File</span><input type="file" name="file" required className="input" /></label>
                <label className="mt-3 block"><span className="label">Note</span><input name="note" className="input" /></label>
                <SubmitButton size="sm">Upload</SubmitButton>
              </ActionForm>
            </Card>
            <Card title="Tender safety documents" subtitle="Manual retrieval of invitation, drawings, specifications and addenda (no estimating or financial data).">
              {!ws.switches.tender ? <Notice tone="info">The tender document connection is switched off.</Notice> : !tender?.ok ? <Unavailable reason={tender?.error ?? "Unavailable"} /> : tender.data.reason ? <p className="text-sm text-slate-500">{tender.data.reason}</p> : (
                <ul className="space-y-2 text-sm">{tender.data.docs.map((d) => (
                  <li key={d.documentId}><span className="font-medium">{d.title}</span> <Badge>{human(d.folder)}</Badge>
                    {d.versions.map((v) => (
                      <div key={v.versionId} className="ml-3 flex items-center gap-2">v{v.version}{v.isLatest && <Badge tone="green">Latest</Badge>}
                        {linked.has(`TENDER_DOC:${v.versionId}`) ? <Badge>In workspace</Badge> : <ActionForm action={attachTenderDocAction}><input type="hidden" name="projectId" value={id} /><input type="hidden" name="versionId" value={v.versionId} /><SubmitButton size="sm" variant="secondary">Add</SubmitButton></ActionForm>}
                      </div>
                    ))}
                  </li>
                ))}</ul>
              )}
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
