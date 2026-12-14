import Link from "next/link";
import { notFound } from "next/navigation";
import { Camera, ClipboardCheck, FileText, Palette, Trophy, Phone, MapPin, CheckCircle2, AlertTriangle, ListChecks } from "lucide-react";
import { fieldContext } from "./i18n";
import { pageData } from "@/lib/server/page";
import { fieldHome } from "@/modules/ops/field";
import { can } from "@/modules/platform/permissions/check";
import { PendingSync } from "@/components/client/field/pending-sync";

export const metadata = { title: "My work today" };

export default async function FieldHome() {
  const { actor, t, lang, user } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const home = await pageData(() => fieldHome(actor));
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <div>
        <p className="text-sm text-slate-500">{new Intl.DateTimeFormat(lang === "ar" ? "ar" : "en-CA", { dateStyle: "full", timeZone: "UTC" }).format(new Date(home.date + "T00:00:00Z"))}</p>
        <h1 className="text-2xl font-bold text-navy-900 dark:text-white">{t.todaysWork}</h1>
      </div>
      <PendingSync userId={user.id} t={{ pendingQueue: t.pendingQueue, sendAll: t.sendAll, photosWaiting: t.photosWaiting, waitingToSend: t.waitingToSend }} />
      {home.work.length === 0 && (
        <div className="card p-5 text-center">
          <p className="font-semibold">{t.noWorkToday}</p>
          <p className="mt-1 text-sm text-slate-500">{t.noWorkHint}</p>
        </div>
      )}
      {home.work.map((w) => (
        <section key={w.projectId} className="card overflow-hidden">
          <div className="bg-ops px-4 py-3 text-white">
            <p className="text-xs opacity-80">{w.projectCode}</p>
            <h2 className="text-lg font-semibold" dir="auto">{w.projectName}</h2>
          </div>
          <div className="space-y-3 p-4">
            {w.site && (
              <div className="flex gap-3">
                <MapPin className="mt-0.5 shrink-0 text-ops" size={20} />
                <div>
                  <p className="font-medium" dir="auto">{w.site.name}</p>
                  <p className="text-sm text-slate-600 select-all dark:text-slate-300" dir="auto">{w.site.address}</p>
                  {w.site.instructions && <p dir="auto" className="mt-1 rounded bg-amber-50 p-2 text-sm whitespace-pre-line text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{w.site.instructions}</p>}
                </div>
              </div>
            )}
            {w.managers.map((m) => (
              <div key={m.name} className="flex items-center justify-between gap-3">
                <span className="text-sm"><span className="text-slate-500">{t.manager}: </span><span className="font-medium">{m.name}</span></span>
                {m.phone && <a href={`tel:${m.phone}`} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white"><Phone size={16} />{t.call}</a>}
              </div>
            ))}
            {w.plan ? (
              <Link href={`/field/plan/${w.plan.id}`} className={`flex items-center gap-3 rounded-xl border-2 p-4 ${w.plan.acknowledged ? "border-emerald-200 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10" : "border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10"}`}>
                {w.plan.acknowledged ? <CheckCircle2 className="text-emerald-600" size={28} /> : <AlertTriangle className="text-amber-600" size={28} />}
                <span className="flex-1">
                  <span className="block font-semibold">{t.todaysPlan} · {t.version} {w.plan.version}</span>
                  <span className="block text-sm">{w.plan.acknowledged ? t.acknowledged : t.notAcknowledged}</span>
                </span>
                <ListChecks size={22} className="text-slate-500" />
              </Link>
            ) : (
              <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500 dark:bg-navy-800">{t.noPlan}</p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <BigButton href={`/field/photos?projectId=${w.projectId}`} icon={<Camera size={28} />} label={t.uploadPhotos} tone="bg-ops text-white" />
              <BigButton href={`/field/report?projectId=${w.projectId}`} icon={<ClipboardCheck size={28} />} label={w.reportSubmitted ? `${t.reportDone} ✓` : t.submitReport} tone={w.reportSubmitted ? "bg-emerald-600 text-white" : "bg-navy-900 text-white"} />
              <BigButton href={`/field/drawings/${w.projectId}`} icon={<FileText size={24} />} label={`${t.drawings} (${w.drawings})`} tone="bg-white text-navy-900 ring-1 ring-slate-200 dark:bg-navy-800 dark:text-white dark:ring-navy-700" />
              <BigButton href={`/field/paint/${w.projectId}`} icon={<Palette size={24} />} label={`${t.paintColours} (${w.paintItems})`} tone="bg-white text-navy-900 ring-1 ring-slate-200 dark:bg-navy-800 dark:text-white dark:ring-navy-700" />
            </div>
          </div>
        </section>
      ))}
      <div className="grid grid-cols-2 gap-3">
        <BigButton href="/field/score" icon={<Trophy size={24} />} label={`${t.myScore}: ${home.score}`} tone="bg-white text-navy-900 ring-1 ring-slate-200 dark:bg-navy-800 dark:text-white dark:ring-navy-700" />
        <BigButton href="/field/reports" icon={<FileText size={24} />} label={t.myReports} tone="bg-white text-navy-900 ring-1 ring-slate-200 dark:bg-navy-800 dark:text-white dark:ring-navy-700" />
      </div>
    </div>
  );
}

function BigButton({ href, icon, label, tone }: { href: string; icon: React.ReactNode; label: string; tone: string }) {
  return (
    <Link href={href} className={`flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl p-3 text-center text-sm font-semibold shadow-sm active:scale-[0.98] ${tone}`}>
      {icon}
      <span>{label}</span>
    </Link>
  );
}
