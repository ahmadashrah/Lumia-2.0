import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getRun } from "@/modules/safety/assistant";
import { SAFETY_TASK_LABEL } from "@/modules/platform/providers/ai-safety";
import { Badge, Card, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { ConfirmAction } from "@/components/client/action-form";
import { reviewRunAction } from "../../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../../tabs";
import { human } from "../../status";

export const metadata = { title: "Assistant result" };

export default async function RunDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requirePagePermission(["safety.ai.use", ...SAFETY_STAFF], "safety");
  const run = await pageData(() => getRun(actor, id));
  const r = run.result;
  const src = new Map(r.sources.map((s) => [s.label, s]));
  const Cite = ({ c }: { c: { source: string; excerpt: string } }) => {
    const s = src.get(c.source);
    return <span className="mt-1 block border-l-2 border-amber-400 pl-2 text-xs text-slate-600 dark:text-slate-300">{s ? <Link className="underline" href={`/safety/manuals/${s.documentId}`}>{s.title}, revision {s.revision}</Link> : c.source}: “{c.excerpt}”</span>;
  };
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" back={{ href: "/safety/assistant", label: "AI Assistant" }} title={SAFETY_TASK_LABEL[run.task as keyof typeof SAFETY_TASK_LABEL] ?? run.task} subtitle={`${fmtDateTime(run.createdAt)} · ${run.provider} · prompt ${run.promptVersion}`} />
      <SafetyTabs active="assistant" />
      <Notice tone="warn" title="Draft for human review">This output may be incomplete or wrong. It is not a compliance determination and does not approve any work. Check it against the cited documents before using any part of it.</Notice>
      <div className="mt-4 grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Card title="Request"><p className="whitespace-pre-wrap text-sm">{run.question}</p>
            <p className="mt-2 text-xs text-slate-500">Sources: {r.sources.map((s) => `${s.label} ${s.title} (rev ${s.revision})`).join("; ")}{r.skipped?.length ? ` · not readable: ${r.skipped.join(", ")}` : ""}</p>
          </Card>
          {run.status !== "SUCCEEDED" ? <Notice tone="error" title={human(run.status)}>{run.error}</Notice> : (
            <>
              {r.warnings && r.warnings.length > 0 && <Notice tone="warn" title="Removed by citation checks">{r.warnings.map((w, i) => <p key={i}>{w}</p>)}</Notice>}
              {r.answer && <Card title="Answer"><p className="whitespace-pre-wrap text-sm">{r.answer}</p></Card>}
              {r.findings && r.findings.length > 0 && <Card title="Findings">{r.findings.map((f, i) => <div key={i} className="mb-3 text-sm"><p>{f.text}</p>{f.citations.map((c, j) => <Cite key={j} c={c} />)}</div>)}</Card>}
              {r.gaps && r.gaps.length > 0 && <Card title="Missing or conflicting information">{r.gaps.map((g, i) => <div key={i} className="mb-3 text-sm"><p>{g.description}</p>{g.citations.map((c, j) => <Cite key={j} c={c} />)}</div>)}</Card>}
              {r.questions && r.questions.length > 0 && <Card title="Draft test questions" subtitle="Copy into a course version yourself after checking them.">{r.questions.map((q, i) => <div key={i} className="mb-3 text-sm"><p>{i + 1}. [{q.type}] {q.prompt}</p>{q.options.length > 0 && <p className="text-xs">Options: {q.options.join(" · ")}</p>}<p className="text-xs">Suggested answer: {q.correct ?? "—"}</p><Cite c={q.citation} /></div>)}</Card>}
              {r.suggestedSources && r.suggestedSources.length > 0 && <Card title="Suggested package documents"><ul className="list-disc pl-5 text-sm">{r.suggestedSources.map((l) => <li key={l}>{src.get(l)?.title ?? l}</li>)}</ul></Card>}
              {r.email && <Card title="Draft email" subtitle="Copy into a package email yourself; recipients are chosen by you from the CRM."><p className="text-sm font-medium">{r.email.subject}</p><pre className="mt-2 whitespace-pre-wrap text-sm">{r.email.body}</pre></Card>}
              {r.notes && r.notes.length > 0 && <Card title="Notes"><ul className="list-disc pl-5 text-sm">{r.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Card>}
            </>
          )}
        </div>
        <Card title="Review">
          {run.reviewedAt ? <p className="text-sm"><Badge tone={run.reviewOutcome === "ACCEPTED" ? "green" : "gray"}>{human(run.reviewOutcome ?? "")}</Badge> {fmtDateTime(run.reviewedAt)}{run.reviewNote ? ` — ${run.reviewNote}` : ""}</p> : run.status === "SUCCEEDED" ? (
            <div className="flex gap-2">
              <ConfirmAction action={reviewRunAction} fields={{ id: run.id, outcome: "ACCEPTED" }} label="Accept as draft" variant="success" confirmText="You checked the output against the cited documents. It remains a draft that you copy into LUMIA yourself." />
              <ConfirmAction action={reviewRunAction} fields={{ id: run.id, outcome: "REJECTED" }} label="Reject" variant="danger" confirmText="Reject this output (for example an inaccuracy)." requireReason />
            </div>
          ) : <p className="text-sm text-slate-500">Nothing to review.</p>}
        </Card>
      </div>
    </>
  );
}
