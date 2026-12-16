import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { tryData } from "@/lib/server/page";
import { listRuns } from "@/modules/safety/assistant";
import { listCurrentApproved } from "@/modules/safety/library";
import { SAFETY_TASKS, SAFETY_TASK_LABEL, readableMime } from "@/modules/platform/providers/ai-safety";
import { isSwitchOn } from "@/modules/platform/switches/service";
import { Badge, Card, EmptyState, Notice, PageHeader, Unavailable, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { runAssistantAction } from "../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../tabs";
import { human } from "../status";

export const metadata = { title: "AI Safety Assistant" };

export default async function Assistant() {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const allowed = isCeo(actor) || can(actor, "safety.ai.use");
  const [on, shutdown] = await Promise.all([isSwitchOn("ai.safety.assistant"), isSwitchOn("global.automation_shutdown")]);
  const [docs, runs] = await Promise.all([tryData(() => listCurrentApproved(actor)), allowed ? tryData(() => listRuns(actor)) : Promise.resolve(null)]);
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="AI Safety Assistant" subtitle="Runs only when you ask, over approved documents you select. It drafts and flags with citations; a person reviews everything before use. It never decides compliance, approves work, declares anything safe, signs, sends or changes records." />
      <SafetyTabs active="assistant" />
      {!on && <Notice tone="info" title="Switched off">The CEO has not switched the AI Safety Assistant on. Every Safety Hub function works without it.</Notice>}
      {shutdown && <Notice tone="warn" title="Emergency shutdown active">AI assistance is unavailable.</Notice>}
      {!allowed && <Notice tone="info">You need the “Use the AI Safety Assistant” permission.</Notice>}
      <div className="mt-4 grid gap-6 xl:grid-cols-[1fr_420px]">
        <Card title="Your requests" padded={false}>
          {!runs ? <div className="p-5"><EmptyState title="—" /></div> : !runs.ok ? <div className="p-4"><Unavailable reason={runs.error} /></div> : runs.data.length === 0 ? <div className="p-5"><EmptyState title="No requests yet" /></div> : (
            <table className="table-base"><thead><tr><th>Request</th><th>Task</th><th>Result</th><th>Review</th><th>When</th></tr></thead>
              <tbody>{runs.data.map((r) => <tr key={r.id}><td><Link className="underline" href={`/safety/assistant/${r.id}`}>{r.question.slice(0, 80)}</Link></td><td>{SAFETY_TASK_LABEL[r.task as keyof typeof SAFETY_TASK_LABEL] ?? r.task}</td><td><Badge tone={r.status === "SUCCEEDED" ? "green" : "red"}>{human(r.status)}</Badge></td><td>{r.reviewOutcome ? <Badge tone={r.reviewOutcome === "ACCEPTED" ? "green" : "gray"}>{human(r.reviewOutcome)}</Badge> : <Badge tone="amber">Not reviewed</Badge>}</td><td>{fmtDateTime(r.createdAt)}</td></tr>)}</tbody>
            </table>
          )}
        </Card>
        {allowed && on && !shutdown && (
          <Card title="Ask">
            <ActionForm action={runAssistantAction}>
              <label className="block"><span className="label">Task</span><select name="task" className="input">{SAFETY_TASKS.map((t) => <option key={t} value={t}>{SAFETY_TASK_LABEL[t]}</option>)}</select></label>
              <label className="mt-3 block"><span className="label">Request</span><textarea name="question" rows={4} className="input" required placeholder="e.g. Which procedures cover working from ladders above 3 m?" /></label>
              <fieldset className="mt-3"><legend className="label">Approved documents to use (PDF, images or text)</legend>
                {!docs.ok ? <Unavailable reason={docs.error} /> : (
                  <div className="max-h-60 overflow-y-auto rounded border border-slate-200 p-2 text-sm dark:border-navy-700">{docs.data.map((d) => <label key={d.id} className="flex items-center gap-2"><input type="checkbox" name="revisionIds" value={d.current.id} disabled={!readableMime(d.current.mimeType)} /> {d.title} (rev {d.current.revision}){!readableMime(d.current.mimeType) && <span className="text-xs text-slate-500"> — export to PDF to use</span>}</label>)}</div>
                )}
              </fieldset>
              <SubmitButton>Ask the assistant</SubmitButton>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
