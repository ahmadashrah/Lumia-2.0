import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listCourses, procedureChanges, trainingMatrix } from "@/modules/safety/training";
import { Badge, Card, EmptyState, Notice, PageHeader, fmtDate } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { createCourseAction } from "../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../tabs";
import { TRAINING_LABEL, TRAINING_TONE } from "../status";

export const metadata = { title: "Training Centre" };

export default async function Training() {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const [courses, changes, matrix] = await Promise.all([pageData(() => listCourses(actor, { includeArchived: true })), pageData(() => procedureChanges(actor)), pageData(() => trainingMatrix(actor))]);
  const manage = isCeo(actor) || can(actor, "safety.training.manage");
  const attention = matrix.filter((m) => m.status !== "COMPLETED");
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="Training Centre" subtitle="Internal courses with required reading, media and tests, assigned by employee, role, project or activity. Completing an internal course is not an external certification." />
      <SafetyTabs active="training" />
      {changes.length > 0 && (
        <Notice tone="warn" title="Procedures changed since these courses were published">
          <ul className="list-disc pl-5">{changes.map((c, i) => <li key={i}><Link className="underline" href={`/safety/training/${c.courseId}`}>{c.title}</Link>: {c.documentTitle} revision {c.pinned} → {c.current} (material change). Management decides whether retraining is required.</li>)}</ul>
        </Notice>
      )}
      <div className="mt-4 grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Card title="Courses" padded={false}>
            {courses.length === 0 ? <div className="p-5"><EmptyState title="No courses yet" /></div> : (
              <table className="table-base">
                <thead><tr><th>Course</th><th>Topic</th><th>Version</th><th>Assigned</th><th>Renewal</th></tr></thead>
                <tbody>{courses.map((c) => (
                  <tr key={c.id}>
                    <td><Link className="font-medium underline" href={`/safety/training/${c.id}`}>{c.title}</Link> {c.archivedAt && <Badge>Archived</Badge>} {c.requalifyAfter && <Badge tone="amber">Retraining since {fmtDate(c.requalifyAfter)}</Badge>}</td>
                    <td>{c.topic}</td>
                    <td>{c.current ? `v${c.current.version}` : <span className="text-amber-700">Not published</span>}</td>
                    <td>{c._count.assignments}</td>
                    <td>{c.renewalMonths ? `${c.renewalMonths} months (manual)` : "—"}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </Card>
          <Card title="Needs attention" subtitle="Assignments that are not completed." padded={false}>
            {attention.length === 0 ? <div className="p-5"><EmptyState title="Nothing outstanding" /></div> : (
              <table className="table-base">
                <thead><tr><th>Person</th><th>Course</th><th>Due</th><th>Status</th></tr></thead>
                <tbody>{attention.slice(0, 200).map((m) => <tr key={m.id}><td>{m.userName}</td><td>{m.course.title}</td><td>{m.dueDate ? fmtDate(m.dueDate) : "—"}</td><td><Badge tone={TRAINING_TONE[m.status]}>{TRAINING_LABEL[m.status]}</Badge></td></tr>)}</tbody>
              </table>
            )}
          </Card>
        </div>
        {manage && (
          <Card title="New course">
            <ActionForm action={createCourseAction}>
              <label className="block"><span className="label">Title</span><input name="title" className="input" required /></label>
              <label className="mt-3 block"><span className="label">Topic</span><input name="topic" className="input" required list="topics" placeholder="Ladders, scaffolding, PPE, WHMIS…" /></label>
              <datalist id="topics">{["Ladders", "Scaffolding", "PPE", "WHMIS", "Respirators", "Spray equipment", "Firestopping", "Fall protection", "Aerial lifts", "Site orientation"].map((t) => <option key={t} value={t} />)}</datalist>
              <label className="mt-3 block"><span className="label">Renewal every (months, optional)</span><input name="renewalMonths" type="number" min={1} max={120} className="input" /></label>
              <SubmitButton>Create</SubmitButton>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
