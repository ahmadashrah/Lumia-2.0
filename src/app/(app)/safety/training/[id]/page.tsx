import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { getCourse, trainingMatrix } from "@/modules/safety/training";
import { listCurrentApproved } from "@/modules/safety/library";
import { listSafetyProjects } from "@/modules/safety/projects";
import { listActiveUsersBasic } from "@/modules/platform/users/service";
import { Badge, Card, Notice, PageHeader, fmtDate, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { archiveCourseAction, assignCourseAction, cancelAssignmentAction, publishCourseAction, retrainAction, updateCourseAction } from "../../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../../tabs";
import { ATTEMPT_TONE, TRAINING_LABEL, TRAINING_TONE, fileUrl, human } from "../../status";

export const metadata = { title: "Course" };

const QUESTION_EXAMPLE = `[
  { "id": "q1", "type": "TF", "prompt": "Inspect the ladder before every use.", "answer": true, "points": 1 },
  { "id": "q2", "type": "MC", "prompt": "How many points of contact?", "options": ["One", "Two", "Three"], "answer": 2, "points": 1 },
  { "id": "q3", "type": "WRITTEN", "prompt": "Describe how you secure a ladder.", "points": 2 }
]`;

export default async function CourseDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const c = await pageData(() => getCourse(actor, id));
  const manage = isCeo(actor) || can(actor, "safety.training.manage");
  const [matrix, docs, projects, users] = await Promise.all([
    pageData(() => trainingMatrix(actor, { courseId: id })),
    manage ? pageData(() => listCurrentApproved(actor)) : Promise.resolve([]),
    manage ? tryData(() => listSafetyProjects(actor)) : Promise.resolve(null),
    manage ? listActiveUsersBasic() : Promise.resolve([]),
  ]);
  const cur = c.current;
  const ar = ((cur?.translations as Record<string, { title?: string; description?: string; instructions?: string }> | null) ?? {}).ar ?? {};
  const pinnedDocs = new Set(c.reading.map((r) => r.documentId));
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" back={{ href: "/safety/training", label: "Training Centre" }} title={c.title} subtitle={`${c.topic}${cur ? ` · version ${cur.version}` : " · not published"}`}
        actions={manage ? (
          <div className="flex gap-2">
            {cur && <ConfirmAction action={retrainAction} fields={{ id: c.id }} label="Require retraining" variant="danger" confirmText="Everyone assigned must complete the current version again (and pass its test). Earlier completions stay on record. No points are changed." requireReason />}
            <ConfirmAction action={archiveCourseAction} fields={{ id: c.id, archive: c.archivedAt ? "0" : "1" }} label={c.archivedAt ? "Restore" : "Archive"} confirmText="Records are kept." requireReason />
          </div>
        ) : undefined} />
      <SafetyTabs active="training" />
      {c.requalifyAfter && <Notice tone="warn" title={`Retraining required since ${fmtDate(c.requalifyAfter)}`}>{c.requalifyReason}</Notice>}
      <div className="mt-4 grid gap-6 xl:grid-cols-[1fr_440px]">
        <div className="space-y-6">
          {cur && (
            <Card title={`Current version ${cur.version}`} subtitle={`Published ${fmtDateTime(cur.publishedAt)}${cur.passScore ? ` · pass score ${cur.passScore}%` : ""}${cur.maxAttempts ? ` · ${cur.maxAttempts} attempts` : ""}`}>
              {cur.description && <p className="text-sm">{cur.description}</p>}
              {cur.instructions && <p className="mt-2 whitespace-pre-wrap text-sm">{cur.instructions}</p>}
              <h3 className="mt-4 text-sm font-semibold">Required reading</h3>
              <ul className="list-disc pl-5 text-sm">{c.reading.map((r) => <li key={r.id}>{r.document.title} — revision {r.revision} {r.status !== "APPROVED" && <Badge tone="amber">{human(r.status)}: learners see the current approved revision</Badge>}</li>)}{c.reading.length === 0 && <li className="text-slate-500">None</li>}</ul>
              {cur.mediaFileIds.length > 0 && <><h3 className="mt-4 text-sm font-semibold">Media</h3><ul className="text-sm">{cur.mediaFileIds.map((f) => <li key={f}><a className="underline" href={fileUrl(f, true)} target="_blank" rel="noopener">{f.slice(0, 8)}…</a></li>)}</ul></>}
              <h3 className="mt-4 text-sm font-semibold">Test ({c.questions.length} questions)</h3>
              <ol className="list-decimal pl-5 text-sm">{c.questions.map((q) => <li key={q.id}>{q.prompt} <Badge>{q.type}</Badge></li>)}</ol>
            </Card>
          )}
          <Card title="Assignments and status" padded={false}>
            {matrix.length === 0 ? <p className="p-4 text-sm text-slate-500">Not assigned yet.</p> : (
              <table className="table-base">
                <thead><tr><th>Person</th><th>Via</th><th>Due</th><th>Status</th><th>Valid until</th><th /></tr></thead>
                <tbody>{matrix.map((m) => (
                  <tr key={m.id}>
                    <td>{m.userName}</td><td>{human(m.via)}{m.activity ? ` · ${m.activity}` : ""}</td><td>{m.dueDate ? fmtDate(m.dueDate) : "—"}</td>
                    <td><Badge tone={TRAINING_TONE[m.status]}>{TRAINING_LABEL[m.status]}</Badge></td><td>{m.validUntil ? fmtDate(m.validUntil) : "—"}</td>
                    <td>{manage && <ConfirmAction action={cancelAssignmentAction} fields={{ id: m.id }} label="Cancel" confirmText="Cancel this assignment? Records are kept." requireReason />}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </Card>
          <Card title="Test attempts" padded={false}>
            {c.attempts.length === 0 ? <p className="p-4 text-sm text-slate-500">No attempts.</p> : (
              <table className="table-base">
                <thead><tr><th>Person</th><th>Version</th><th>Attempt</th><th>Score</th><th>Result</th><th>Date</th></tr></thead>
                <tbody>{c.attempts.map((a) => <tr key={a.id}><td>{a.userName}</td><td>v{a.courseVersion.version}</td><td>{a.attemptNo}</td><td>{a.scorePercent ?? "—"}{a.scorePercent !== null ? "%" : ""}</td><td><Badge tone={ATTEMPT_TONE[a.status]}>{human(a.status)}</Badge></td><td>{fmtDateTime(a.submittedAt)}</td></tr>)}</tbody>
              </table>
            )}
          </Card>
        </div>
        {manage && (
          <div className="space-y-6">
            <Card title="Assign">
              <ActionForm action={assignCourseAction} resetOnSuccess>
                <input type="hidden" name="id" value={c.id} />
                <label className="block"><span className="label">Assign by</span><select name="via" className="input"><option value="USER">Employee(s)</option><option value="ROLE">Role</option><option value="PROJECT">Project team</option></select></label>
                <label className="mt-3 block"><span className="label">Employees (for “Employee(s)”)</span><select name="userIds" multiple size={6} className="input">{users.filter((u) => u.role !== "CEO").map((u) => <option key={u.id} value={u.id}>{u.name} · {u.role}</option>)}</select></label>
                <label className="mt-3 block"><span className="label">Role (for “Role”)</span><select name="role" className="input"><option value="">—</option>{["EXECUTIVE", "MANAGER", "FINANCE", "ESTIMATOR", "C_AREA", "FIELD"].map((r) => <option key={r}>{r}</option>)}</select></label>
                <label className="mt-3 block"><span className="label">Project (for “Project team”)</span><select name="projectId" className="input"><option value="">—</option>{projects?.ok && projects.data.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
                <label className="mt-3 block"><span className="label">Activity (optional label)</span><input name="activity" className="input" placeholder="e.g. Spray application" /></label>
                <label className="mt-3 block"><span className="label">Due date (optional)</span><input name="dueDate" type="date" className="input" /></label>
                <SubmitButton>Assign</SubmitButton>
              </ActionForm>
            </Card>
            <Card title="Publish a new version" subtitle="Versions are immutable; attempts and completions keep the version they used.">
              <ActionForm action={publishCourseAction}>
                <input type="hidden" name="id" value={c.id} />
                <label className="block"><span className="label">Title</span><input name="title" className="input" required defaultValue={cur?.title ?? c.title} /></label>
                <label className="mt-3 block"><span className="label">Description</span><textarea name="description" rows={2} className="input" defaultValue={cur?.description ?? ""} /></label>
                <label className="mt-3 block"><span className="label">Instructions / procedure</span><textarea name="instructions" rows={4} className="input" defaultValue={cur?.instructions ?? ""} /></label>
                <fieldset className="mt-3"><legend className="label">Required reading (current approved revisions)</legend>
                  <div className="max-h-40 overflow-y-auto rounded border border-slate-200 p-2 text-sm dark:border-navy-700">{docs.map((d) => <label key={d.id} className="flex items-center gap-2"><input type="checkbox" name="reading" value={d.current.id} defaultChecked={pinnedDocs.has(d.id)} /> {d.title} (rev {d.current.revision})</label>)}</div>
                </fieldset>
                {cur && cur.mediaFileIds.length > 0 && <fieldset className="mt-3"><legend className="label">Keep media</legend>{cur.mediaFileIds.map((f) => <label key={f} className="flex items-center gap-2 text-sm"><input type="checkbox" name="keepMedia" value={f} defaultChecked /> {f.slice(0, 8)}…</label>)}</fieldset>}
                <label className="mt-3 block"><span className="label">Add photos or approved training videos</span><input type="file" name="media" multiple accept="image/*,video/*" className="input" /></label>
                <label className="mt-3 block"><span className="label">Test questions (JSON; MC answer = option index; WRITTEN is graded by a person)</span><textarea name="questions" rows={8} className="input font-mono text-xs" defaultValue={c.questions.length ? JSON.stringify(c.questions, null, 2) : QUESTION_EXAMPLE} /></label>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className="block"><span className="label">Pass score %</span><input name="passScore" type="number" min={1} max={100} className="input" defaultValue={cur?.passScore ?? ""} /></label>
                  <label className="block"><span className="label">Max attempts</span><input name="maxAttempts" type="number" min={1} max={20} className="input" defaultValue={cur?.maxAttempts ?? ""} /></label>
                </div>
                <details className="mt-3"><summary className="cursor-pointer text-sm">Arabic text (entered by a manager; never machine-translated)</summary>
                  <div dir="rtl" className="mt-2 space-y-2">
                    <input name="ar:title" className="input" placeholder="العنوان" defaultValue={ar.title ?? ""} />
                    <textarea name="ar:description" rows={2} className="input" defaultValue={ar.description ?? ""} />
                    <textarea name="ar:instructions" rows={3} className="input" defaultValue={ar.instructions ?? ""} />
                  </div>
                </details>
                <label className="mt-3 block"><span className="label">What changed</span><input name="changeNote" className="input" /></label>
                <SubmitButton>Publish version</SubmitButton>
              </ActionForm>
            </Card>
            <Card title="Course settings">
              <ActionForm action={updateCourseAction}>
                <input type="hidden" name="id" value={c.id} />
                <label className="block"><span className="label">Title</span><input name="title" className="input" defaultValue={c.title} /></label>
                <label className="mt-3 block"><span className="label">Topic</span><input name="topic" className="input" defaultValue={c.topic} /></label>
                <label className="mt-3 block"><span className="label">Renewal (months)</span><input name="renewalMonths" type="number" className="input" defaultValue={c.renewalMonths ?? ""} /></label>
                <SubmitButton variant="secondary">Save</SubmitButton>
              </ActionForm>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
