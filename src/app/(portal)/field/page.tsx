import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, BookOpen, Camera, CheckCircle2, ClipboardCheck, Clock, FileText, ListChecks, MapPin, Megaphone, MessageCircle, Navigation, Palette, Phone, ShieldAlert, Trophy, Users } from "lucide-react";
import { fieldContext, dateFmt } from "./i18n";
import { BigButton, LocalizedText, StaffRole } from "./ui";
import { fmt } from "@/i18n/field";
import { pageData } from "@/lib/server/page";
import { fieldHome } from "@/modules/ops/field";
import { can } from "@/modules/platform/permissions/check";
import { PendingSync } from "@/components/client/field/pending-sync";

export const metadata = { title: "My work today" };

export default async function FieldHome({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const sp = await searchParams;
  const { actor, t, lang, user } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const home = await pageData(() => fieldHome(actor, undefined, lang));
  const w = home.work.find((x) => x.projectId === sp.project) ?? home.work[0] ?? null;
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm text-slate-600 dark:text-slate-300">{dateFmt(lang, { dateStyle: "full", timeZone: "UTC" }).format(new Date(home.date + "T00:00:00Z"))}</p>
        <h1 className="text-2xl font-bold text-navy-900 dark:text-white" dir="auto">{fmt(t.hello, { name: home.employeeName })}</h1>
      </div>
      <PendingSync userId={user.id} t={t} />

      {home.announcements.length > 0 && (
        <section aria-label={t.announcements} className="space-y-2">
          {home.announcements.map((a) => (
            <div key={a.id} className={`rounded-xl border-2 p-3 ${a.important ? "border-amber-400 bg-amber-50 dark:border-amber-500/50 dark:bg-amber-500/10" : "border-slate-200 bg-white dark:border-navy-700 dark:bg-navy-900"}`}>
              <p className="flex items-center gap-2 font-semibold"><Megaphone size={18} className="shrink-0 text-amber-700" aria-hidden />{a.important && <span className="sr-only">{t.important}: </span>}<span dir="auto">{a.title.text}</span></p>
              <LocalizedText value={a.body} t={t} className="mt-1 text-sm" />
            </div>
          ))}
        </section>
      )}

      {!w && (
        <div className="card space-y-3 p-5 text-center">
          <p className="text-lg font-semibold">{t.noWorkToday}</p>
          <p className="text-sm text-slate-600 dark:text-slate-300">{t.noWorkHint}</p>
          <div className="grid grid-cols-2 gap-3">
            <BigButton href="/field/contacts" icon={<Users size={26} aria-hidden />} label={t.contactManagement} tone="primary" />
            <BigButton href="/field/schedule" icon={<Clock size={26} aria-hidden />} label={t.schedule} />
          </div>
        </div>
      )}

      {home.work.length > 1 && (
        <nav aria-label={t.selectProject} className="space-y-1">
          <p className="font-semibold">{t.selectProject}</p>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {home.work.map((x) => (
              <Link key={x.projectId} href={`/field?project=${x.projectId}`} aria-current={x.projectId === w?.projectId ? "true" : undefined} className={`min-h-12 shrink-0 rounded-full px-4 py-3 text-sm font-semibold ${x.projectId === w?.projectId ? "bg-ops text-white" : "bg-white ring-1 ring-slate-300 dark:bg-navy-800 dark:ring-navy-700"}`} dir="auto">
                {x.projectName}
              </Link>
            ))}
          </div>
        </nav>
      )}

      {w && (
        <section className="card overflow-hidden">
          <div className="bg-ops px-4 py-3 text-white">
            <p className="text-xs font-medium">{w.projectCode}</p>
            <h2 className="text-xl font-semibold" dir="auto">{w.projectName}</h2>
          </div>
          <div className="space-y-4 p-4">
            {w.site && (
              <div className="flex gap-3">
                <MapPin className="mt-0.5 shrink-0 text-ops" size={22} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="font-medium" dir="auto">{w.site.name}</p>
                  <p className="text-sm text-slate-700 select-all dark:text-slate-300" dir="auto">{w.site.address}</p>
                  <a href={w.site.directionsUrl} target="_blank" rel="noopener" className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg bg-navy-900 px-4 text-sm font-semibold text-white dark:bg-navy-700"><Navigation size={18} aria-hidden /> {t.openDirections}</a>
                  {w.site.instructionsLocalized.text && (
                    <div className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-950 dark:bg-amber-500/10 dark:text-amber-100">
                      <p className="font-semibold">{t.siteInstructions}</p>
                      <LocalizedText value={w.site.instructionsLocalized} t={t} />
                    </div>
                  )}
                </div>
              </div>
            )}
            {(w.workStart || w.workEnd) && (
              <p className="flex items-center gap-2 text-sm">
                <Clock size={20} className="text-ops" aria-hidden />
                <span className="text-slate-600 dark:text-slate-300">{t.workHours}:</span>
                <span className="font-semibold" dir="ltr">{w.workStart ?? "—"} – {w.workEnd ?? "—"}</span>
                {w.scheduleChanged && <span className="rounded bg-amber-100 px-2 text-xs font-semibold text-amber-900">{t.changed}</span>}
              </p>
            )}
            {w.managers.map((m) => (
              <div key={m.userId} className="flex items-center justify-between gap-3">
                <span className="text-sm"><span className="text-slate-600 dark:text-slate-300"><StaffRole role={m.role} t={t} />: </span><span className="font-semibold" dir="auto">{m.name}</span></span>
                {m.phone ? (
                  <a href={`tel:${m.phone}`} className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-emerald-700 px-3 text-sm font-semibold text-white"><Phone size={18} aria-hidden />{t.call}</a>
                ) : (
                  <Link href={`/field/messages/new?projectId=${w.projectId}`} className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-white px-3 text-sm font-semibold ring-1 ring-slate-300 dark:bg-navy-800 dark:ring-navy-700"><MessageCircle size={18} aria-hidden />{t.sendMessage}</Link>
                )}
              </div>
            ))}
            {w.plan ? (
              <Link href={`/field/plan/${w.plan.id}`} className={`flex items-center gap-3 rounded-xl border-2 p-4 ${w.plan.acknowledged ? "border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10" : "border-amber-400 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10"}`}>
                {w.plan.acknowledged ? <CheckCircle2 className="text-emerald-700" size={30} aria-hidden /> : <AlertTriangle className="text-amber-700" size={30} aria-hidden />}
                <span className="flex-1">
                  <span className="block text-lg font-semibold">{t.dailyPlan} · {t.version} {w.plan.version}</span>
                  <span className="block text-sm">{w.plan.acknowledged ? t.acknowledged : t.notAcknowledged}</span>
                </span>
                <ListChecks size={24} className="text-slate-600" aria-hidden />
              </Link>
            ) : (
              <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-700 dark:bg-navy-800 dark:text-slate-300">{t.noPlan}</p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <BigButton href={w.plan ? `/field/plan/${w.plan.id}` : `/field/project/${w.projectId}#instructions`} icon={<ListChecks size={28} aria-hidden />} label={t.dailyPlan} tone="dark" />
              <BigButton href={`/field/project/${w.projectId}#scope`} icon={<BookOpen size={28} aria-hidden />} label={t.scopeOfWork} />
              <BigButton href={`/field/photos?projectId=${w.projectId}`} icon={<Camera size={28} aria-hidden />} label={t.uploadPhotos} tone="primary" />
              <BigButton href={`/field/report?projectId=${w.projectId}`} icon={<ClipboardCheck size={28} aria-hidden />} label={w.reportSubmitted ? `${t.reportDone} ✓` : t.submitReport} tone={w.reportSubmitted ? "done" : "dark"} />
              <BigButton href={`/field/drawings/${w.projectId}`} icon={<FileText size={26} aria-hidden />} label={`${t.drawings} (${w.drawings})`} />
              <BigButton href={`/field/paint/${w.projectId}`} icon={<Palette size={26} aria-hidden />} label={`${t.paintColours} (${w.paintItems})`} />
              <BigButton href="/field/contacts" icon={<Users size={26} aria-hidden />} label={t.contacts} />
              <BigButton href={`/field/project/${w.projectId}`} icon={<MapPin size={26} aria-hidden />} label={t.projectInfo} />
            </div>
          </div>
        </section>
      )}

      <div className="grid grid-cols-2 gap-3">
        <BigButton href="/field/score" icon={<Trophy size={26} aria-hidden />} label={`${t.myPoints}: ${home.score}`} />
        <BigButton href="/field/reports" icon={<ClipboardCheck size={26} aria-hidden />} label={home.unsubmittedReports > 0 ? `${t.unsubmittedReports}: ${home.unsubmittedReports}` : t.myReports} tone={home.unsubmittedReports > 0 ? "dark" : "plain"} />
      </div>
      <Link href="/field/messages" className="card flex min-h-14 items-center gap-3 p-4 font-semibold"><MessageCircle size={22} aria-hidden /> {t.messages}</Link>
      <Link href="/field/safety" className="flex min-h-14 items-center gap-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-4 font-semibold text-amber-950 dark:border-amber-500/50 dark:bg-amber-500/10 dark:text-amber-100"><ShieldAlert size={22} aria-hidden /> {t.safety}</Link>
    </div>
  );
}
