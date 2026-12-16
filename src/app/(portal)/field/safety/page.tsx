import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, BookOpen, FileText, GraduationCap, IdCard, ShieldAlert } from "lucide-react";
import { fieldContext, dateFmt } from "../i18n";
import { FieldHeader } from "../back";
import { BigButton } from "../ui";
import { tryData } from "@/lib/server/page";
import { can } from "@/modules/platform/permissions/check";
import { listCurrentApproved } from "@/modules/safety/library";
import { myTraining } from "@/modules/safety/training";
import { myHazards } from "@/modules/safety/hazards";
import { myNotices } from "@/modules/safety/certifications";
import { portalDismissNoticeAction } from "./actions";
import { fmt } from "@/i18n/field";

export const metadata = { title: "Safety" };

export default async function FieldSafety() {
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const [emergency, training, hazards, notices] = await Promise.all([
    tryData(() => listCurrentApproved(actor, { emergencyOnly: true })),
    tryData(() => myTraining(actor)),
    tryData(() => myHazards(actor)),
    tryData(() => myNotices(actor)),
  ]);
  const d = dateFmt(lang, { dateStyle: "medium" });
  const todo = training.ok ? training.data.filter((a) => a.status !== "COMPLETED") : [];
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.safety} />
      <section role="alert" className="rounded-xl border-2 border-red-600 bg-red-50 p-4 text-red-900 dark:bg-red-500/10 dark:text-red-100">
        <h2 className="flex items-center gap-2 text-lg font-bold"><AlertTriangle aria-hidden /> {t.safetyEmergencyTitle}</h2>
        <p className="mt-1 text-base font-medium">{t.safetyEmergencyText}</p>
        {emergency.ok && emergency.data.length > 0 && (
          <ul className="mt-3 space-y-2">
            {emergency.data.map((doc) => (
              <li key={doc.id}><a href={`/api/files/${doc.current.fileId}?inline=1`} target="_blank" rel="noopener" className="flex min-h-12 items-center gap-2 rounded-lg bg-red-700 px-4 font-semibold text-white"><FileText size={20} aria-hidden /><span dir="auto">{doc.title}</span></a></li>
            ))}
          </ul>
        )}
      </section>
      {notices.ok && notices.data.length > 0 && (
        <section className="card p-4">
          <h2 className="font-semibold">{t.safetyReminders}</h2>
          <ul className="mt-2 space-y-2">{notices.data.map((n) => (
            <li key={n.id} className="flex items-center justify-between gap-2 text-sm"><span>{fmt(n.kind === "TRAINING_DUE" ? t.safetyNoticeTraining : t.safetyNoticeCert, { date: d.format(n.dueOn) })}</span><form action={portalDismissNoticeAction}><input type="hidden" name="id" value={n.id} /><button className="min-h-11 rounded-lg px-3 ring-1 ring-slate-300 dark:ring-navy-700" >{t.safetyDismiss}</button></form></li>
          ))}</ul>
        </section>
      )}
      <div className="grid grid-cols-2 gap-3">
        <BigButton href="/field/safety/report" icon={<ShieldAlert size={28} aria-hidden />} label={t.safetyReportHazard} tone="dark" />
        <BigButton href="/field/safety/procedures" icon={<BookOpen size={28} aria-hidden />} label={t.safetyProcedures} />
        <BigButton href="/field/safety/certifications" icon={<IdCard size={28} aria-hidden />} label={t.safetyMyCerts} />
        <BigButton href="#training" icon={<GraduationCap size={28} aria-hidden />} label={t.safetyMyTraining} badge={todo.length} />
      </div>
      <section id="training" className="card p-4">
        <h2 className="font-semibold">{t.safetyMyTraining}</h2>
        {!training.ok || training.data.length === 0 ? <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t.safetyNoTraining}</p> : (
          <ul className="mt-2 space-y-2">{training.data.map((a) => (
            <li key={a.id}><Link href={`/field/safety/course/${a.courseId}`} className="flex min-h-14 items-center justify-between gap-2 rounded-lg p-3 ring-1 ring-slate-300 dark:ring-navy-700">
              <span dir="auto" className="font-medium">{a.course.title}</span>
              <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-semibold ${a.status === "COMPLETED" ? "bg-emerald-100 text-emerald-800" : a.status === "OVERDUE" || a.status === "RETRAINING_REQUIRED" || a.status === "NO_ATTEMPTS_LEFT" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>{(t.safetyTrainingStatus as Record<string, string>)[a.status]}{a.dueDate && a.status !== "COMPLETED" ? ` · ${d.format(a.dueDate)}` : ""}</span>
            </Link></li>
          ))}</ul>
        )}
      </section>
      <section className="card p-4">
        <h2 className="font-semibold">{t.safetyMyHazards}</h2>
        <p className="text-xs text-slate-600 dark:text-slate-300">{t.safetyNoBlame}</p>
        {!hazards.ok || hazards.data.length === 0 ? <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t.safetyNoHazards}</p> : (
          <ul className="mt-2 space-y-2">{hazards.data.map((h) => (
            <li key={h.id} className="rounded-lg p-3 text-sm ring-1 ring-slate-300 dark:ring-navy-700"><span className="font-medium" dir="ltr">{h.code}</span> · <span dir="auto">{h.location}</span><span className="block text-xs">{(t.safetyHazardStatus as Record<string, string>)[h.status]} · {d.format(h.reportedAt)}</span></li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}
