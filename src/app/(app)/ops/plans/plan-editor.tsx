"use client";

import { PORTAL_LANGUAGES } from "@/i18n/field";
import { useState } from "react";
import { ActionForm, SubmitButton, type FormAction } from "@/components/client/action-form";
import { buttonClass } from "@/components/ui";

export interface EditorTask { description: string; workArea: string; priority: "HIGH" | "MEDIUM" | "LOW"; expectedOutcome: string; assigneeIds: string[] }

export function PlanEditor({
  action, hidden, people, sites, documents, initial, submitLabel, showDate,
}: {
  action: FormAction;
  hidden: Record<string, string>;
  people: Array<{ id: string; name: string; role: string }>;
  sites: Array<{ id: string; name: string }>;
  documents: Array<{ id: string; title: string; category: string }>;
  initial: { siteId: string | null; notes: string | null; contentLanguage?: string; assigneeIds: string[]; documentIds: string[]; tasks: EditorTask[]; planDate?: string };
  submitLabel: string;
  showDate?: boolean;
}) {
  const [assignees, setAssignees] = useState<string[]>(initial.assigneeIds);
  const [tasks, setTasks] = useState<EditorTask[]>(initial.tasks.length ? initial.tasks : [{ description: "", workArea: "", priority: "MEDIUM", expectedOutcome: "", assigneeIds: [] }]);
  const update = (i: number, patch: Partial<EditorTask>) => setTasks((t) => t.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const cleanTasks = tasks.filter((t) => t.description.trim()).map((t) => ({ ...t, assigneeIds: t.assigneeIds.filter((a) => assignees.includes(a)) }));
  return (
    <ActionForm action={action}>
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <input type="hidden" name="tasks" value={JSON.stringify(cleanTasks)} />
      <div className="grid gap-3 sm:grid-cols-2">
        {showDate && <label className="block"><span className="label">Plan date *</span><input type="date" name="planDate" defaultValue={initial.planDate} required className="input" /></label>}
        <label className="block"><span className="label">Site</span><select name="siteId" defaultValue={initial.siteId ?? ""} className="input"><option value="">—</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      </div>
      <fieldset>
        <legend className="label">Assigned employees</legend>
        <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {people.map((p) => (
            <label key={p.id} className="flex items-center gap-2 rounded-md p-1.5 text-sm hover:bg-slate-50 dark:hover:bg-navy-800">
              <input type="checkbox" name="assigneeIds" value={p.id} checked={assignees.includes(p.id)} onChange={(e) => setAssignees((a) => (e.target.checked ? [...a, p.id] : a.filter((x) => x !== p.id)))} />
              {p.name} <span className="text-xs text-slate-400">{p.role}</span>
            </label>
          ))}
          {people.length === 0 && <p className="text-sm text-slate-500">Add people to the project team or schedule first.</p>}
        </div>
      </fieldset>
      <div className="space-y-3">
        <span className="label">Tasks</span>
        {tasks.map((t, i) => (
          <div key={i} className="rounded-lg border border-slate-200 p-3 dark:border-navy-700">
            <div className="grid gap-2 sm:grid-cols-6">
              <input value={t.description} onChange={(e) => update(i, { description: e.target.value })} placeholder="Task description *" className="input sm:col-span-4" />
              <input value={t.workArea} onChange={(e) => update(i, { workArea: e.target.value })} placeholder="Work area" className="input" />
              <select value={t.priority} onChange={(e) => update(i, { priority: e.target.value as EditorTask["priority"] })} className="input">
                <option value="HIGH">High priority</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option>
              </select>
              <input value={t.expectedOutcome} onChange={(e) => update(i, { expectedOutcome: e.target.value })} placeholder="Expected accomplishment" className="input sm:col-span-6" />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
              {assignees.map((id) => {
                const p = people.find((x) => x.id === id);
                return (
                  <label key={id} className="flex items-center gap-1">
                    <input type="checkbox" checked={t.assigneeIds.includes(id)} onChange={(e) => update(i, { assigneeIds: e.target.checked ? [...t.assigneeIds, id] : t.assigneeIds.filter((x) => x !== id) })} />
                    {p?.name}
                  </label>
                );
              })}
              <button type="button" className="ms-auto text-red-600 hover:underline" onClick={() => setTasks((x) => x.filter((_, j) => j !== i))}>Remove task</button>
            </div>
          </div>
        ))}
        <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setTasks((x) => [...x, { description: "", workArea: "", priority: "MEDIUM", expectedOutcome: "", assigneeIds: [] }])}>+ Add task</button>
      </div>
      {documents.length > 0 && (
        <fieldset>
          <legend className="label">Supporting documents</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {documents.map((d) => <label key={d.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="documentIds" value={d.id} defaultChecked={initial.documentIds.includes(d.id)} />{d.title} <span className="text-xs text-slate-400">{d.category}</span></label>)}
          </div>
        </fieldset>
      )}
      <label className="block"><span className="label">Language this plan is written in</span><select name="contentLanguage" defaultValue={initial.contentLanguage ?? "en"} className="input sm:w-48">{PORTAL_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select></label>
      <label className="block"><span className="label">Special instructions for the crew</span><textarea name="notes" defaultValue={initial.notes ?? ""} rows={3} className="input" /></label>
      <SubmitButton>{submitLabel}</SubmitButton>
    </ActionForm>
  );
}
