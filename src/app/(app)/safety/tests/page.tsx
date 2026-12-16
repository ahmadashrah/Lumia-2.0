import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listAttempts } from "@/modules/safety/training";
import { Badge, Card, EmptyState, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { gradeAttemptAction } from "../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../tabs";
import { ATTEMPT_TONE, human } from "../status";

export const metadata = { title: "Safety Tests" };

export default async function Tests() {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const attempts = await pageData(() => listAttempts(actor));
  const grade = isCeo(actor) || can(actor, "safety.training.manage");
  const waiting = attempts.filter((a) => a.status === "AWAITING_GRADING");
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="Safety Tests" subtitle="Multiple-choice and true/false answers are graded automatically by fixed rules; written answers are graded by a person. Every attempt, score, date and course version is kept and cannot be changed by the employee." />
      <SafetyTabs active="tests" />
      <div className="space-y-6">
        <Card title={`Written answers waiting for a person (${waiting.length})`}>
          {waiting.length === 0 ? <EmptyState title="Nothing to grade" /> : waiting.map((a) => {
            const answers = (a.answers as Record<string, unknown>) ?? {};
            const own = a.userId === actor.userId;
            return (
              <div key={a.id} className="mb-4 rounded-lg border border-slate-200 p-4 dark:border-navy-700">
                <p className="text-sm font-semibold">{a.userName} · <Link className="underline" href={`/safety/training/${a.courseVersion.courseId}`}>{a.courseVersion.title}</Link> v{a.courseVersion.version} · attempt {a.attemptNo} · {fmtDateTime(a.submittedAt)}</p>
                <p className="text-xs text-slate-500">Automatic points: {a.autoPoints} of {a.maxPoints}</p>
                {grade && !own ? (
                  <ActionForm action={gradeAttemptAction}>
                    <input type="hidden" name="id" value={a.id} />
                    {a.questions.filter((q) => q.type === "WRITTEN").map((q) => (
                      <div key={q.id} className="mt-3">
                        <p className="text-sm font-medium">{q.prompt}</p>
                        <p className="mt-1 whitespace-pre-wrap rounded bg-slate-50 p-2 text-sm dark:bg-navy-800" dir="auto">{String(answers[q.id] ?? "")}</p>
                        <label className="mt-1 inline-flex items-center gap-2 text-sm">Points (0–{q.points}) <input name={`p:${q.id}`} type="number" min={0} max={q.points} required className="input w-20" /></label>
                      </div>
                    ))}
                    <label className="mt-3 block"><span className="label">Note (optional)</span><input name="note" className="input" /></label>
                    <SubmitButton size="sm">Record grade</SubmitButton>
                  </ActionForm>
                ) : <p className="mt-2 text-sm text-slate-500">{own ? "You cannot grade your own test." : "Only training managers grade written answers."}</p>}
              </div>
            );
          })}
        </Card>
        <Card title="All attempts" padded={false}>
          {attempts.length === 0 ? <div className="p-5"><EmptyState title="No attempts yet" /></div> : (
            <table className="table-base">
              <thead><tr><th>Person</th><th>Course</th><th>Attempt</th><th>Score</th><th>Result</th><th>Submitted</th><th>Graded</th></tr></thead>
              <tbody>{attempts.map((a) => <tr key={a.id}><td>{a.userName}</td><td>{a.courseVersion.title} v{a.courseVersion.version}</td><td>{a.attemptNo}</td><td>{a.scorePercent !== null ? `${a.scorePercent}%` : "—"}{a.courseVersion.passScore ? ` / ${a.courseVersion.passScore}%` : ""}</td><td><Badge tone={ATTEMPT_TONE[a.status]}>{human(a.status)}</Badge></td><td>{fmtDateTime(a.submittedAt)}</td><td>{a.gradedAt ? fmtDateTime(a.gradedAt) : "—"}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}
