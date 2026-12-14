import { notFound } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { pageData } from "@/lib/server/page";
import { getReport } from "@/modules/ops/reports";
import { can } from "@/modules/platform/permissions/check";
import { ReviseReportForm } from "@/components/client/field/revise-report-form";
import { REPORT_LANGUAGES } from "@/i18n/field";

export const metadata = { title: "My report" };

export default async function FieldReportDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const r = await pageData(() => getReport(actor, id));
  if (r.authorId !== actor.userId) notFound();
  const fmt = new Intl.DateTimeFormat(lang === "ar" ? "ar" : "en-CA", { dateStyle: "medium", timeStyle: "short" });
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.reportTitle} sub={`${r.project.name} · ${r.reportDate.toISOString().slice(0, 10)}`} />
      <div className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
        <CheckCircle2 className="text-emerald-600" /> {t.sentConfirmed}: {fmt.format(r.submittedAt)}
      </div>
      <div className="card space-y-3 p-4 text-sm">
        <Block label={t.workCompleted} text={r.workCompleted} />
        <Block label={t.workRemaining} text={r.workRemaining} />
        <Block label={t.problems} text={r.problems} />
        <Block label={t.extraNotes} text={r.notes} />
        {r.photos.length > 0 && <p className="text-slate-500">{r.photos.length} 📷</p>}
      </div>
      <details className="card p-4">
        <summary className="cursor-pointer font-semibold">{t.edit}</summary>
        <p className="my-2 text-xs text-slate-500">{t.originalKept}</p>
        <ReviseReportForm
          report={{ id: r.id, workCompleted: r.workCompleted, workRemaining: r.workRemaining ?? "", problems: r.problems ?? "", notes: r.notes ?? "", language: r.language }}
          languages={REPORT_LANGUAGES}
          t={{ workCompleted: t.workCompleted, workRemaining: t.workRemaining, problems: t.problems, extraNotes: t.extraNotes, language: t.language, editReason: t.editReason, saveChanges: t.saveChanges, sending: t.sending }}
        />
      </details>
      {r.revisions.length > 1 && (
        <div className="card p-4 text-xs text-slate-500">
          {r.revisions.map((v) => <p key={v.id}>{t.version} {v.revision} · {fmt.format(v.editedAt)}{v.reason ? ` — ${v.reason}` : ""}</p>)}
        </div>
      )}
    </div>
  );
}

function Block({ label, text }: { label: string; text: string | null }) {
  if (!text) return null;
  return <div><p className="label">{label}</p><p dir="auto" className="whitespace-pre-line">{text}</p></div>;
}
