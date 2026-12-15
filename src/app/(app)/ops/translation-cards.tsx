import { Card } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { PORTAL_LANGUAGES, languageName } from "@/i18n/field";
import { loadTranslations, planDraftTranslations } from "@/modules/ops/translations";
import { setPlanTranslationAction, setProjectTranslationAction } from "./actions";

/**
 * Manual translations of content shown in the employee portal. Typed by a person (no machine/AI
 * translation). Editing the original text removes its translations, so they must be re-entered.
 */
export async function ProjectTranslationsCard({ project }: { project: { id: string; contentLanguage: string; scopeOfWork: string | null; sites: Array<{ id: string; name: string; instructions: string | null }> } }) {
  const langs = PORTAL_LANGUAGES.filter((l) => l.code !== project.contentLanguage);
  const [scope, sites] = await Promise.all([loadTranslations("PROJECT_SCOPE", [project.id]), loadTranslations("SITE_INSTRUCTIONS", project.sites.map((s) => s.id))]);
  const items = [
    ...(project.scopeOfWork ? [{ kind: "PROJECT_SCOPE", entityId: project.id, label: "Scope of work", original: project.scopeOfWork, tr: scope[project.id]?.scopeOfWork ?? {} }] : []),
    ...project.sites.filter((s) => s.instructions).map((s) => ({ kind: "SITE_INSTRUCTIONS", entityId: s.id, label: `Site access instructions — ${s.name}`, original: s.instructions!, tr: sites[s.id]?.instructions ?? {} })),
  ];
  return (
    <Card title="Translations for employees">
      <p className="mb-3 text-sm text-slate-500">Original language: <strong>{languageName(project.contentLanguage)}</strong>. Employees whose language has no translation see the original, marked as not translated.</p>
      {items.length === 0 && <p className="text-sm text-slate-500">Enter a scope of work or site instructions first.</p>}
      <div className="space-y-4">
        {items.map((it) =>
          langs.map((l) => (
            <ActionForm key={`${it.entityId}-${l.code}`} action={setProjectTranslationAction} className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-navy-700">
              <input type="hidden" name="projectId" value={project.id} />
              <input type="hidden" name="kind" value={it.kind} />
              <input type="hidden" name="entityId" value={it.entityId} />
              <input type="hidden" name="language" value={l.code} />
              <p className="text-sm font-semibold">{it.label} → {l.name} {it.tr[l.code] ? "" : <span className="text-amber-700">(not translated)</span>}</p>
              <p className="rounded bg-slate-50 p-2 text-xs whitespace-pre-line text-slate-600 dark:bg-navy-800" dir="auto">{it.original}</p>
              <textarea name="text" defaultValue={it.tr[l.code] ?? ""} rows={3} dir={l.dir} lang={l.code} className="input" />
              <SubmitButton size="sm" variant="secondary">Save {l.name} translation</SubmitButton>
            </ActionForm>
          )),
        )}
      </div>
    </Card>
  );
}

export async function PlanTranslationsCard({ plan }: { plan: { id: string; contentLanguage: string; notes: string | null; tasks: Array<{ description: string; workArea: string | null; expectedOutcome: string | null }> } }) {
  const draft = await planDraftTranslations(plan.id);
  const langs = PORTAL_LANGUAGES.filter((l) => l.code !== plan.contentLanguage);
  return (
    <Card title="Translations for employees">
      <p className="mb-3 text-sm text-slate-500">Written in <strong>{languageName(plan.contentLanguage)}</strong>. Translations are typed manually and reach employees when you publish. Changing a task’s original text removes its translation.</p>
      {langs.map((l) => (
        <details key={l.code} className="mb-2 rounded-lg border border-slate-200 dark:border-navy-700">
          <summary className="cursor-pointer p-3 text-sm font-semibold">{l.name} — {Object.keys(draft[l.code]?.tasks ?? {}).length}/{plan.tasks.length} tasks translated</summary>
          <ActionForm action={setPlanTranslationAction} className="space-y-3 p-3">
            <input type="hidden" name="planId" value={plan.id} />
            <input type="hidden" name="language" value={l.code} />
            <input type="hidden" name="taskCount" value={plan.tasks.length} />
            {plan.tasks.map((task, i) => (
              <fieldset key={i} className="space-y-1 rounded border border-slate-100 p-2 dark:border-navy-800">
                <legend className="text-xs font-semibold">Task {i + 1}</legend>
                <p className="text-xs text-slate-500" dir="auto">{task.description}</p>
                <input name={`task.${i}.description`} defaultValue={draft[l.code]?.tasks[i]?.description ?? ""} dir={l.dir} lang={l.code} className="input" placeholder="Task" />
                {task.workArea && <><p className="text-xs text-slate-500" dir="auto">{task.workArea}</p><input name={`task.${i}.workArea`} defaultValue={draft[l.code]?.tasks[i]?.workArea ?? ""} dir={l.dir} lang={l.code} className="input" placeholder="Work area" /></>}
                {task.expectedOutcome && <><p className="text-xs text-slate-500" dir="auto">{task.expectedOutcome}</p><input name={`task.${i}.expectedOutcome`} defaultValue={draft[l.code]?.tasks[i]?.expectedOutcome ?? ""} dir={l.dir} lang={l.code} className="input" placeholder="Expected result" /></>}
              </fieldset>
            ))}
            {plan.notes && (
              <label className="block"><span className="label">Special instructions</span><span className="mb-1 block text-xs text-slate-500" dir="auto">{plan.notes}</span><textarea name="notes" defaultValue={draft[l.code]?.notes ?? ""} rows={3} dir={l.dir} lang={l.code} className="input" /></label>
            )}
            <SubmitButton size="sm" variant="secondary">Save {l.name} translation</SubmitButton>
          </ActionForm>
        </details>
      ))}
    </Card>
  );
}
