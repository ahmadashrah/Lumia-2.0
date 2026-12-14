import type { getProject } from "@/modules/ops/projects";
import { incompletePhases } from "@/modules/ops/projects";
import { toDateOnlyString } from "@/lib/dates";
import { Card, Badge, EmptyState, fmtDate, fmtDateTime } from "@/components/ui";
import { ProgressBar } from "@/components/progress";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { upsertPhaseAction, setPhaseProgressAction } from "../../actions";

type Project = Awaited<ReturnType<typeof getProject>>;

export function PhasesTab({ project, manage }: { project: Project; manage: boolean }) {
  const overdue = new Set(incompletePhases(project.phases).map((p) => p.id));
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">Completion percentages are entered manually by authorized managers. Overall project progress is the simple average of phase percentages.</p>
      {project.phases.length === 0 && <EmptyState title="No phases yet" />}
      {project.phases.map((ph) => (
        <Card key={ph.id} title={<span className="flex items-center gap-2">{ph.name}{overdue.has(ph.id) && <Badge tone="amber">Past planned end</Badge>}</span>} subtitle={`Planned ${fmtDate(ph.plannedStart, undefined, "UTC")} → ${fmtDate(ph.plannedEnd, undefined, "UTC")} · Actual ${fmtDate(ph.actualStart, undefined, "UTC")} → ${fmtDate(ph.actualEnd, undefined, "UTC")}`}>
          <ProgressBar value={ph.percentComplete} />
          {ph.progressLog.length > 0 && (
            <ul className="mt-3 space-y-1 text-xs text-slate-500">
              {ph.progressLog.map((l) => <li key={l.id}>{fmtDateTime(l.createdAt)} — set to {l.percent}%{l.note ? ` — “${l.note}”` : ""}</li>)}
            </ul>
          )}
          {manage && (
            <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 lg:grid-cols-2 dark:border-navy-800">
              <ActionForm action={setPhaseProgressAction}>
                <input type="hidden" name="projectId" value={project.id} />
                <input type="hidden" name="phaseId" value={ph.id} />
                <div className="flex gap-2">
                  <label className="block w-28"><span className="label">% complete</span><input type="number" name="percent" min={0} max={100} defaultValue={ph.percentComplete} required className="input" /></label>
                  <label className="block flex-1"><span className="label">Note</span><input name="note" className="input" placeholder="What was verified on site" /></label>
                </div>
                <SubmitButton size="sm">Record progress</SubmitButton>
              </ActionForm>
              <PhaseForm projectId={project.id} phase={ph} />
            </div>
          )}
        </Card>
      ))}
      {manage && (
        <Card title="Add phase">
          <PhaseForm projectId={project.id} />
        </Card>
      )}
    </div>
  );
}

function PhaseForm({ projectId, phase }: { projectId: string; phase?: Project["phases"][number] }) {
  return (
    <ActionForm action={upsertPhaseAction} resetOnSuccess={!phase}>
      <input type="hidden" name="projectId" value={projectId} />
      {phase && <input type="hidden" name="phaseId" value={phase.id} />}
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="block sm:col-span-2"><span className="label">Phase name</span><input name="name" defaultValue={phase?.name} required className="input" /></label>
        <label className="block"><span className="label">Planned start</span><input type="date" name="plannedStart" defaultValue={toDateOnlyString(phase?.plannedStart) ?? ""} className="input" /></label>
        <label className="block"><span className="label">Planned end</span><input type="date" name="plannedEnd" defaultValue={toDateOnlyString(phase?.plannedEnd) ?? ""} className="input" /></label>
      </div>
      <input type="hidden" name="sortOrder" value={phase?.sortOrder ?? 0} />
      <SubmitButton variant="secondary" size="sm">{phase ? "Save phase" : "Add phase"}</SubmitButton>
    </ActionForm>
  );
}
