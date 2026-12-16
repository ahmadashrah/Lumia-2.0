import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { listHazards, STATUS_LABEL } from "@/modules/safety/hazards";
import { listSafetyProjects } from "@/modules/safety/projects";
import { Badge, Card, EmptyState, Notice, PageHeader, buttonClass, fmtDate } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { reportHazardAction } from "../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../tabs";
import { HAZARD_TONE } from "../status";

export const metadata = { title: "Hazard Register" };

export default async function Hazards({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; projectId?: string; open?: string; recurring?: string; immediate?: string }> }) {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const sp = await searchParams;
  const [rows, projects] = await Promise.all([
    pageData(() => listHazards(actor, { q: sp.q, status: sp.status, projectId: sp.projectId || undefined, open: sp.open === "1", recurring: sp.recurring === "1", immediate: sp.immediate === "1" })),
    tryData(() => listSafetyProjects(actor)),
  ]);
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="Hazard Register" subtitle="Statuses change only by a person. A hazard is closed only after someone other than the person responsible verifies the corrective action. Reporting is never penalized." />
      <SafetyTabs active="hazards" />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <label className="block"><span className="label">Search</span><input name="q" defaultValue={sp.q} className="input" /></label>
        <label className="block"><span className="label">Status</span><select name="status" defaultValue={sp.status ?? ""} className="input"><option value="">Any</option>{Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="block"><span className="label">Project</span><select name="projectId" defaultValue={sp.projectId ?? ""} className="input"><option value="">All</option>{projects.ok && projects.data.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="open" value="1" defaultChecked={sp.open === "1"} /> Unresolved</label>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="recurring" value="1" defaultChecked={sp.recurring === "1"} /> Recurring</label>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="immediate" value="1" defaultChecked={sp.immediate === "1"} /> Immediate attention</label>
        <button className={buttonClass("secondary")}>Filter</button>
      </form>
      <div className="grid gap-6 xl:grid-cols-[1fr_400px]">
        <Card padded={false}>
          {rows.length === 0 ? <div className="p-5"><EmptyState title="No hazards match" /></div> : (
            <table className="table-base">
              <thead><tr><th>Hazard</th><th>Where</th><th>Reported</th><th>Target</th><th>Status</th></tr></thead>
              <tbody>{rows.map((h) => (
                <tr key={h.id}>
                  <td><Link className="font-medium underline" href={`/safety/hazards/${h.id}`}>{h.code}</Link> {h.immediateAttention && <Badge tone="red">Immediate</Badge>} {h.recurrenceOfId && <Badge tone="amber">Recurrence</Badge>} {h.recurrences > 0 && <Badge tone="amber">Recurred {h.recurrences}×</Badge>} {h.confidential && <Badge tone="red">Confidential</Badge>}<p className="max-w-md truncate text-xs text-slate-500">{h.description}</p></td>
                  <td>{h.project ? `${h.project.code} · ` : h.siteLabel ? `${h.siteLabel} · ` : ""}{h.location}</td>
                  <td>{fmtDate(h.reportedAt)}</td>
                  <td>{h.targetDate ? <span className={h.overdue ? "font-semibold text-red-700" : ""}>{fmtDate(h.targetDate)}{h.overdue ? " (overdue)" : ""}</span> : "—"}</td>
                  <td><Badge tone={HAZARD_TONE[h.status]}>{STATUS_LABEL[h.status]}</Badge></td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </Card>
        <Card title="Report a hazard">
          <Notice tone="warn">If anyone is in danger, stop work and follow the emergency procedure first. Do not wait for this software.</Notice>
          <ActionForm action={reportHazardAction}>
            <label className="mt-3 block"><span className="label">Project</span><select name="projectId" className="input"><option value="">Not a project site</option>{projects.ok && projects.data.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
            <label className="mt-3 block"><span className="label">Site (if not a project)</span><input name="siteLabel" className="input" /></label>
            <label className="mt-3 block"><span className="label">Exact location</span><input name="location" className="input" required /></label>
            <label className="mt-3 block"><span className="label">What is the hazard?</span><textarea name="description" rows={3} className="input" required /></label>
            <label className="mt-3 block"><span className="label">Work activity</span><input name="activity" className="input" /></label>
            <label className="mt-3 block"><span className="label">Controls already in place</span><textarea name="existingControls" rows={2} className="input" /></label>
            <label className="mt-3 block"><span className="label">Photos</span><input type="file" name="photos" multiple accept="image/*" className="input" /></label>
            <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" name="immediateAttention" /> Needs immediate attention</label>
            <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" name="confidential" /> Confidential (involves an incident or health information)</label>
            <SubmitButton>Report</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
