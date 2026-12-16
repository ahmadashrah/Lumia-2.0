import Link from "next/link";
import { notFound } from "next/navigation";
import { BookOpen, FileText, ListChecks, MapPin, MessageCircle, Navigation, Palette, Phone } from "lucide-react";
import { dateFmt, fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { LocalizedText, StaffRole } from "../../ui";
import { fmt } from "@/i18n/field";
import { pageData } from "@/lib/server/page";
import { myProjectInfo } from "@/modules/ops/field";
import { can } from "@/modules/platform/permissions/check";

export const metadata = { title: "Project" };

/** Read-only project information for an assigned employee. */
export default async function FieldProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const p = await pageData(() => myProjectInfo(actor, id, lang));
  const d = dateFmt(lang, { dateStyle: "medium", timeZone: "UTC" });
  const day = (s: string) => d.format(new Date(s + "T00:00:00Z"));
  return (
    <div className="space-y-4">
      <FieldHeader back={t.back} title={p.project.name} sub={`${t.projectInfo} · ${p.project.code}`} />

      {p.sites.map((s) => (
        <section key={s.id} className="card space-y-2 p-4">
          <p className="flex items-center gap-2 font-semibold"><MapPin size={20} className="text-ops" aria-hidden /><span dir="auto">{s.name}</span></p>
          <p className="text-sm text-slate-700 select-all dark:text-slate-300" dir="auto">{s.address}</p>
          <a href={s.directionsUrl} target="_blank" rel="noopener" className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-navy-900 px-4 font-semibold text-white dark:bg-navy-700"><Navigation size={18} aria-hidden /> {t.openDirections}</a>
          {s.instructions.text && (
            <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-500/10 dark:text-amber-100">
              <p className="font-semibold">{t.siteInstructions}</p>
              <LocalizedText value={s.instructions} t={t} />
            </div>
          )}
        </section>
      ))}

      {p.staff.length > 0 && (
        <section className="card space-y-3 p-4">
          <h2 className="font-semibold">{t.contacts}</h2>
          {p.staff.map((m) => (
            <div key={m.userId} className="flex items-center justify-between gap-2">
              <div><p className="font-semibold" dir="auto">{m.name}</p><p className="text-sm text-slate-600 dark:text-slate-300"><StaffRole role={m.role} t={t} /></p></div>
              {m.phone ? <a href={`tel:${m.phone}`} className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-emerald-700 px-3 font-semibold text-white"><Phone size={18} aria-hidden />{t.call}</a> : <span className="text-xs text-slate-500">{t.noPhone}</span>}
            </div>
          ))}
          <Link href={`/field/messages/new?projectId=${p.project.id}`} className="flex min-h-12 items-center justify-center gap-2 rounded-lg bg-ops font-semibold text-white"><MessageCircle size={18} aria-hidden /> {t.sendMessage}</Link>
        </section>
      )}

      <section id="scope" className="card scroll-mt-20 p-4">
        <h2 className="flex items-center gap-2 font-semibold"><BookOpen size={20} aria-hidden /> {t.scopeOfWork}</h2>
        {p.scope.text ? <LocalizedText value={p.scope} t={t} className="mt-2" /> : <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t.noScope}</p>}
      </section>

      {(p.responsibilities.length > 0 || p.myTasksToday.length > 0) && (
        <section className="card space-y-3 p-4">
          <h2 className="font-semibold">{t.yourResponsibilities}</h2>
          {p.myTasksToday.map((task, i) => (
            <div key={i} className="rounded-lg bg-slate-50 p-3 dark:bg-navy-800"><LocalizedText value={task.description} t={t} className="font-medium" /></div>
          ))}
          {p.responsibilities.map((r) => (
            <div key={r.id} className="text-sm">
              <p className="font-semibold">{day(r.startDate)} – {day(r.endDate)}{(r.workStart || r.workEnd) && <span dir="ltr"> · {r.workStart ?? "—"}–{r.workEnd ?? "—"}</span>}</p>
              {r.notes && <p dir="auto" className="whitespace-pre-line">{r.notes}</p>}
            </div>
          ))}
        </section>
      )}

      <section id="instructions" className="card scroll-mt-20 p-4">
        <h2 className="flex items-center gap-2 font-semibold"><ListChecks size={20} aria-hidden /> {t.workInstructions}</h2>
        {p.planId ? (
          <>
            {p.workInstructions?.text && <LocalizedText value={p.workInstructions} t={t} className="mt-2" />}
            <Link href={`/field/plan/${p.planId}`} className="mt-3 flex min-h-12 items-center justify-center rounded-lg bg-navy-900 font-semibold text-white dark:bg-navy-700">{t.readPlan}</Link>
          </>
        ) : (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t.noPlan}</p>
        )}
      </section>

      {p.phases.length > 0 && (
        <section className="card space-y-3 p-4">
          <h2 className="font-semibold">{t.phases}</h2>
          {p.phases.map((ph) => (
            <div key={ph.id}>
              <div className="flex justify-between text-sm"><span dir="auto" className="font-medium">{ph.name}</span><span>{fmt(t.percentDone, { n: ph.percentComplete })}</span></div>
              <div className="mt-1 h-2.5 rounded-full bg-slate-200 dark:bg-navy-800" role="progressbar" aria-valuenow={ph.percentComplete} aria-valuemin={0} aria-valuemax={100} aria-label={ph.name}><div className="h-2.5 rounded-full bg-ops" style={{ width: `${ph.percentComplete}%` }} /></div>
            </div>
          ))}
        </section>
      )}

      <section className="card p-4">
        <h2 className="flex items-center gap-2 font-semibold"><FileText size={20} aria-hidden /> {t.drawings}</h2>
        {p.documents.length === 0 && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t.noDrawings}</p>}
        <ul className="mt-2 space-y-2">
          {p.documents.filter((doc) => doc.fileId).map((doc) => (
            <li key={doc.id}>
              <a href={`/api/files/${doc.fileId}?inline=1`} target="_blank" rel="noopener" className="flex min-h-12 items-center justify-between gap-2 rounded-lg border border-slate-300 px-3 dark:border-navy-700">
                <span className="min-w-0"><span className="block truncate font-semibold" dir="auto">{doc.title}</span><span className="block text-xs text-slate-600 dark:text-slate-300">{t.currentRevision}: {doc.revision}{doc.label ? ` (${doc.label})` : ""}</span></span>
                <span className="shrink-0 font-semibold text-ops">{t.open}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <Link href={`/field/paint/${p.project.id}`} className="card flex min-h-14 items-center gap-3 p-4 font-semibold"><Palette size={22} aria-hidden /> {t.paintColours} ({p.paintCount})</Link>
      <Link href={`/field/materials/${p.project.id}`} className="card flex min-h-14 items-center gap-3 p-4 font-semibold"><FileText size={22} aria-hidden /> {t.dataSheets}</Link>

      <section className="card p-4">
        <h2 className="font-semibold">{t.photos}</h2>
        {p.photos.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t.noPhotos}</p>
        ) : (
          <ul className="mt-2 grid grid-cols-3 gap-2">
            {p.photos.map((ph) => (
              <li key={ph.id}>
                {/* eslint-disable-next-line @next/next/no-img-element -- authenticated private file route */}
                <img src={`/api/files/${ph.fileId}?inline=1`} alt={ph.caption ?? ""} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
