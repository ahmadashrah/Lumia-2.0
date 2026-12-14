import { notFound } from "next/navigation";
import { CheckCircle2, AlertTriangle } from "lucide-react";
import { fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { pageData } from "@/lib/server/page";
import { getMyPlan } from "@/modules/ops/plans";
import { can } from "@/modules/platform/permissions/check";
import { PlanView } from "@/components/plan-view";
import { AckButton } from "@/components/client/field/ack-button";

export const metadata = { title: "Daily plan" };

export default async function FieldPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const plan = await pageData(() => getMyPlan(actor, id));
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-24">
      <FieldHeader back={t.back} title={t.todaysPlan} sub={`${plan.snapshot.projectName} · ${plan.snapshot.planDate} · ${t.version} ${plan.version}`} />
      {plan.previouslyAcked && (
        <div className="flex gap-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
          <AlertTriangle className="shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">{t.planRevised}</p>
            {plan.changeNote && <p dir="auto" className="mt-1">{plan.changeNote}</p>}
          </div>
        </div>
      )}
      <div className="card p-4">
        <PlanView snapshot={plan.snapshot} labels={{ tasks: t.tasks, crew: t.crew, notes: t.notes, documents: t.documents, area: t.area, expected: t.expected, priority: t.priority }} />
        {plan.documents.some((d) => d.fileId) && (
          <ul className="mt-3 space-y-2">
            {plan.documents.filter((d) => d.fileId).map((d) => (
              <li key={d.id}>
                <a href={`/api/files/${d.fileId}?inline=1`} target="_blank" rel="noopener" className="flex min-h-11 items-center justify-between rounded-lg border border-slate-200 px-3 text-sm font-medium text-ops dark:border-navy-700">
                  <span>{d.title}{d.label ? ` (${d.label})` : ""}</span><span>{t.open}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="sticky bottom-4">
        {plan.acknowledgedAt ? (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-600 p-4 text-white shadow-lg">
            <CheckCircle2 /> <span className="font-semibold">{t.ackDone}</span>
            <span className="ms-auto text-xs opacity-90">{new Intl.DateTimeFormat(lang === "ar" ? "ar" : "en-CA", { dateStyle: "short", timeStyle: "short" }).format(plan.acknowledgedAt)}</span>
          </div>
        ) : (
          <AckButton planId={plan.id} version={plan.version} label={t.ackButton} />
        )}
      </div>
    </div>
  );
}
