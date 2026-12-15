import Link from "next/link";
import { notFound } from "next/navigation";
import { MapPin, Navigation } from "lucide-react";
import { dateFmt, fieldContext } from "../i18n";
import { pageData } from "@/lib/server/page";
import { mySchedule } from "@/modules/ops/field";
import { addDays, todayDateOnly, toDateOnlyString } from "@/lib/dates";
import { can } from "@/modules/platform/permissions/check";

export const metadata = { title: "Schedule" };

/** Employee's own schedule: today or the next 7 days. Read-only; changes and cancellations are marked. */
export default async function FieldSchedulePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const sp = await searchParams;
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const week = sp.view === "week";
  const today = todayDateOnly();
  const days = week ? 7 : 1;
  const sched = await pageData(() => mySchedule(actor, today, days));
  const dayFmt = dateFmt(lang, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const list = Array.from({ length: days }, (_, i) => toDateOnlyString(addDays(today, i))!);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-navy-900 dark:text-white">{t.schedule}</h1>
      <div className="grid grid-cols-2 gap-2" role="tablist">
        <Link href="/field/schedule" role="tab" aria-selected={!week} className={`flex min-h-12 items-center justify-center rounded-xl font-semibold ${!week ? "bg-ops text-white" : "bg-white ring-1 ring-slate-300 dark:bg-navy-800 dark:ring-navy-700"}`}>{t.today}</Link>
        <Link href="/field/schedule?view=week" role="tab" aria-selected={week} className={`flex min-h-12 items-center justify-center rounded-xl font-semibold ${week ? "bg-ops text-white" : "bg-white ring-1 ring-slate-300 dark:bg-navy-800 dark:ring-navy-700"}`}>{t.thisWeek}</Link>
      </div>
      {list.map((date) => {
        const items = sched.items.filter((a) => a.startDate <= date && a.endDate >= date);
        return (
          <section key={date} className="space-y-2">
            <h2 className="font-semibold">{dayFmt.format(new Date(date + "T00:00:00Z"))}</h2>
            {items.length === 0 && <p className="card p-3 text-sm text-slate-600 dark:text-slate-300">{t.noSchedule}</p>}
            {items.map((a) => (
              <div key={a.id} className={`card space-y-1 p-4 ${a.cancelled ? "opacity-70" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className={`text-lg font-semibold ${a.cancelled ? "line-through" : ""}`} dir="auto">{a.projectName}</p>
                  {a.cancelled ? <span className="rounded bg-red-100 px-2 text-sm font-semibold text-red-900">{t.cancelled}</span> : a.changedAt ? <span className="rounded bg-amber-100 px-2 text-sm font-semibold text-amber-900">{t.changed}</span> : null}
                </div>
                {(a.workStart || a.workEnd) && <p className="text-sm"><span className="text-slate-600 dark:text-slate-300">{t.workHours}: </span><span className="font-semibold" dir="ltr">{a.workStart ?? "—"} – {a.workEnd ?? "—"}</span></p>}
                {a.address && <p className="flex gap-1 text-sm" dir="auto"><MapPin size={16} className="mt-0.5 shrink-0 text-ops" aria-hidden />{a.address}</p>}
                {a.managers.length > 0 && <p className="text-sm"><span className="text-slate-600 dark:text-slate-300">{t.responsibleManager}: </span><span dir="auto">{a.managers.join(", ")}</span></p>}
                {a.changeNote && !a.cancelled && <p className="rounded bg-amber-50 p-2 text-sm text-amber-950 dark:bg-amber-500/10 dark:text-amber-100" dir="auto">{a.changeNote}</p>}
                {a.directionsUrl && !a.cancelled && <a href={a.directionsUrl} target="_blank" rel="noopener" className="mt-1 inline-flex min-h-11 items-center gap-2 rounded-lg bg-navy-900 px-3 text-sm font-semibold text-white dark:bg-navy-700"><Navigation size={16} aria-hidden /> {t.openDirections}</a>}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
