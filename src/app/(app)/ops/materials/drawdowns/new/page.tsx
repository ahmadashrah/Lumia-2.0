import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { drawdownCandidates } from "@/modules/ops/drawdowns";
import { listSchedules } from "@/modules/ops/paint-schedules";
import { Badge, Card, EmptyState, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { createDrawdownAction } from "../../actions";
import { MsTabs } from "../../tabs";

export const metadata = { title: "New drawdown request" };

export default async function NewDrawdown({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const sp = await searchParams;
  const actor = await requirePagePermission("ops.drawdowns.manage", "ops");
  const projects = (await pageData(() => listSchedules(actor))).filter((p) => p.approvedAt);
  const cand = sp.project ? await pageData(() => drawdownCandidates(actor, sp.project!)) : null;
  const project = projects.find((p) => p.id === sp.project);
  return (
    <>
      <PageHeader eyebrow="Operations · Materials & Submittals" tone="ops" title="New drawdown request" subtitle="Requests are built only from colours in an approved paint schedule that a person marked as needing a drawdown." back={{ href: "/ops/materials/drawdowns", label: "Drawdown requests" }} />
      <MsTabs active="drawdowns" />
      <Card title="1. Project">
        <form method="get" className="flex flex-wrap items-end gap-2">
          <label className="block min-w-64"><span className="label">Project with an approved paint schedule</span>
            <select name="project" defaultValue={sp.project ?? ""} className="input" required>
              <option value="">Choose…</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
            </select>
          </label>
          <button className="input w-auto cursor-pointer">Continue</button>
        </form>
        {projects.length === 0 && <p className="mt-3 text-sm text-slate-500">No project has an approved paint schedule yet. <Link className="text-ops hover:underline" href="/ops/materials/schedules">Open Project Paint Schedules</Link>.</p>}
      </Card>
      {cand && (
        <div className="mt-4">
          <Card title="2. Colours and details" subtitle={cand.approval ? `${project?.name ?? ""} · paint schedule approved ${fmtDateTime(cand.approval.approvedAt)}` : undefined}>
            {!cand.approval ? <Notice tone="warn" title="No current approval">The schedule for this project is not approved (or its approval was superseded).</Notice>
              : cand.items.length === 0 ? <EmptyState title="No colours marked for drawdowns">On the paint schedule page, mark accepted entries as “drawdown required”, then re-approve the schedule.</EmptyState> : (
              <ActionForm action={createDrawdownAction}>
                <input type="hidden" name="projectId" value={sp.project} />
                <fieldset className="space-y-2">
                  <legend className="label">Colours to request</legend>
                  {cand.items.map((i) => (
                    <label key={i.itemId} className="flex items-start gap-2 rounded-lg border border-slate-200 p-2 text-sm dark:border-slate-700">
                      <input type="checkbox" name="itemIds" value={i.itemId} defaultChecked className="mt-1" />
                      <span><span className="font-medium">{i.reference ?? "—"}</span> · {[i.manufacturer, i.product, i.colourName, i.colourCode, i.finish].filter(Boolean).join(" / ")}{i.location ? ` · ${i.location}` : ""}{i.sampleQuantity ? ` · ${i.sampleQuantity} sample(s)` : ""} {i.isSubstitution && <Badge tone="amber">Substitution</Badge>}</span>
                    </label>
                  ))}
                </fieldset>
                <label className="block"><span className="label">Required completion date (optional)</span><input type="date" name="requiredBy" className="input max-w-xs" /></label>
                <label className="block"><span className="label">Additional instructions (optional)</span><textarea name="instructions" rows={3} className="input" maxLength={2000} /></label>
                <SubmitButton>Create draft</SubmitButton>
              </ActionForm>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
