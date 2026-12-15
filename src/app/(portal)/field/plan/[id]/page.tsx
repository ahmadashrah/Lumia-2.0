import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, CheckCircle2, HelpCircle, MessageCircle, UserRound } from "lucide-react";
import { dateFmt, fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { LocalizedText } from "../../ui";
import { pageData } from "@/lib/server/page";
import { getMyPlan } from "@/modules/ops/plans";
import { localizePlan } from "@/modules/ops/field";
import { can } from "@/modules/platform/permissions/check";
import { AckButton } from "@/components/client/field/ack-button";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { startThreadAction } from "../../actions";

export const metadata = { title: "Daily plan" };

const PRIORITY_TONE: Record<string, string> = { HIGH: "bg-red-100 text-red-900", MEDIUM: "bg-amber-100 text-amber-900", LOW: "bg-slate-100 text-slate-800" };

export default async function FieldPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const plan = await pageData(() => getMyPlan(actor, id));
  const view = localizePlan(plan.snapshot, lang);
  return (
    <div className="space-y-4 pb-4">
      <FieldHeader back={t.back} title={t.dailyPlan} sub={[plan.snapshot.projectName, dateFmt(lang, { dateStyle: "full", timeZone: "UTC" }).format(new Date(plan.snapshot.planDate + "T00:00:00Z")), `${t.version} ${plan.version}`].map((x) => `\u2068${x}\u2069`).join(" · ")} />
      {plan.previouslyAcked && !plan.acknowledgedAt && (
        <div role="alert" className="flex gap-2 rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
          <AlertTriangle className="shrink-0 text-amber-700" aria-hidden />
          <div>
            <p className="font-semibold">{t.planRevised}</p>
            {plan.changeNote && <p dir="auto" className="mt-1">{plan.changeNote}</p>}
          </div>
        </div>
      )}
      <div className="card space-y-1 p-4 text-sm">
        {plan.snapshot.siteName && <p><span className="text-slate-600 dark:text-slate-300">{t.site}: </span><span className="font-semibold" dir="auto">{plan.snapshot.siteName}</span>{plan.snapshot.siteAddress && <span dir="auto" className="block">{plan.snapshot.siteAddress}</span>}</p>}
        {plan.responsibleManager && <p className="flex items-center gap-1"><UserRound size={16} aria-hidden /><span className="text-slate-600 dark:text-slate-300">{t.responsibleManager}: </span><span className="font-semibold" dir="auto">{plan.responsibleManager.name}</span></p>}
      </div>
      <section className="space-y-2" aria-label={t.tasks}>
        <h2 className="text-lg font-semibold">{t.tasks}</h2>
        <ol className="space-y-2">
          {view.tasks.map((task, i) => (
            <li key={i} className="card space-y-2 p-4">
              <div className="flex items-start gap-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-navy-900 text-sm font-bold text-white dark:bg-navy-700">{i + 1}</span>
                <LocalizedText value={task.description} t={t} className="flex-1 text-base font-medium" />
                <span className={`rounded px-2 py-0.5 text-xs font-semibold ${PRIORITY_TONE[task.priority] ?? ""}`}>{(t.priority as Record<string, string>)[task.priority] ?? task.priority}</span>
              </div>
              {task.workArea.text && <div className="text-sm"><p className="font-semibold text-slate-600 dark:text-slate-300">{t.area}</p><LocalizedText value={task.workArea} t={t} /></div>}
              {task.expectedOutcome.text && <div className="text-sm"><p className="font-semibold text-slate-600 dark:text-slate-300">{t.expected}</p><LocalizedText value={task.expectedOutcome} t={t} /></div>}
              {task.assignees.length > 0 && <p className="text-xs text-slate-600 dark:text-slate-300" dir="auto">{t.crew}: {task.assignees.join(", ")}</p>}
            </li>
          ))}
        </ol>
      </section>
      {view.notes.text && (
        <section className="card p-4">
          <h2 className="font-semibold">{t.notes}</h2>
          <LocalizedText value={view.notes} t={t} className="mt-1" />
        </section>
      )}
      {plan.documents.some((d) => d.fileId) && (
        <section className="card p-4">
          <h2 className="font-semibold">{t.documents}</h2>
          <ul className="mt-2 space-y-2">
            {plan.documents.filter((d) => d.fileId).map((d) => (
              <li key={d.id}>
                <a href={`/api/files/${d.fileId}?inline=1`} target="_blank" rel="noopener" className="flex min-h-12 items-center justify-between gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-ops dark:border-navy-700">
                  <span dir="auto">{d.title}</span><span className="shrink-0 text-xs text-slate-600 dark:text-slate-300">{t.currentRevision} {d.revision}{d.label ? ` (${d.label})` : ""}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="space-y-3">
        {plan.acknowledgedAt ? (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-700 p-4 text-white shadow-lg" role="status">
            <CheckCircle2 aria-hidden /> <span className="font-semibold">{t.ackDone}</span>
            <span className="ms-auto text-xs opacity-90">{dateFmt(lang, { dateStyle: "short", timeStyle: "short" }).format(plan.acknowledgedAt)}</span>
          </div>
        ) : (
          <AckButton planId={plan.id} version={plan.version} label={t.ackButton} />
        )}
        {plan.question ? (
          <Link href={`/field/messages/${plan.question.id}`} className="flex min-h-14 items-center gap-2 rounded-xl bg-white p-4 font-semibold ring-1 ring-slate-300 dark:bg-navy-800 dark:ring-navy-700">
            <MessageCircle size={22} aria-hidden /> {t.needClarification} — {t.messages}
          </Link>
        ) : (
          <details className="rounded-xl bg-white ring-1 ring-slate-300 dark:bg-navy-800 dark:ring-navy-700">
            <summary className="flex min-h-14 cursor-pointer items-center gap-2 p-4 text-base font-semibold"><HelpCircle size={22} aria-hidden /> {t.needClarification}</summary>
            <ActionForm action={startThreadAction} className="space-y-3 px-4 pb-4">
              <input type="hidden" name="category" value="PLAN_QUESTION" />
              <input type="hidden" name="planId" value={plan.id} />
              <label className="block"><span className="mb-1 block font-medium">{t.clarificationTitle}</span><textarea name="body" required rows={4} maxLength={4000} dir="auto" className="input text-base" /></label>
              <p className="text-sm text-slate-600 dark:text-slate-300">{t.clarificationNotAck}</p>
              <SubmitButton size="lg" className="w-full">{t.send}</SubmitButton>
            </ActionForm>
          </details>
        )}
      </div>
    </div>
  );
}
