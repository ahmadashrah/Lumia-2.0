import Link from "next/link";
import { DateTime } from "luxon";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { calendarEvents, countdown, deadlineBoard } from "@/modules/tender/calendar";
import { Badge, Card, EmptyState, PageHeader, buttonClass } from "@/components/ui";
import { formatInZone } from "@/lib/zoned-time";
import { STATUS_LABEL } from "../labels";

export const metadata = { title: "Deadline calendar" };

/** Month agenda of closings and site visits. Grouped by the day in the viewer-selected zone (default: each event's own zone). */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const actor = await requirePagePermission("tender.read", "tender");
  const { m } = await searchParams;
  const month = (m && /^\d{4}-\d{2}$/.test(m) ? DateTime.fromISO(`${m}-01`, { zone: "utc" }) : DateTime.utc().startOf("month")).startOf("month");
  // Widen by a day on each side so events near midnight in any zone are included, then group by their local date.
  const from = month.minus({ days: 1 }).toJSDate(), to = month.plus({ months: 1, days: 1 }).toJSDate();
  const now = new Date();
  const [events, board] = await Promise.all([pageData(() => calendarEvents(actor, from, to, now)), pageData(() => deadlineBoard(actor, now))]);
  const key = month.toFormat("yyyy-MM");
  const days = new Map<string, typeof events>();
  for (const e of events) {
    const local = DateTime.fromJSDate(e.at).setZone(e.timezone);
    if (local.toFormat("yyyy-MM") !== key) continue;
    const d = local.toISODate()!;
    days.set(d, [...(days.get(d) ?? []), e]);
  }
  const sorted = [...days.entries()].sort(([a], [b]) => a.localeCompare(b));
  return (
    <>
      <PageHeader tone="tender" title="Deadline calendar" back={{ href: "/tender", label: "Tenders" }} subtitle="Closings and site visits, in each invitation's own timezone." />
      {board.overdue.length > 0 && (
        <Card title="Overdue — closing passed, not submitted" className="mb-6" padded={false}>
          <ul className="divide-y divide-slate-100 dark:divide-navy-800">
            {board.overdue.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                <Link href={`/tender/${r.id}`} className="font-medium hover:underline">{r.projectName} <span className="font-mono text-xs text-slate-500">{r.code}</span></Link>
                <span className="flex items-center gap-2"><span className="text-xs text-slate-500">{r.estimator ?? "Unassigned"}</span><Badge tone="red">{countdown(r.msLeft)}</Badge></span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="mb-4 flex items-center gap-2">
        <Link className={buttonClass("secondary", "sm")} href={`/tender/calendar?m=${month.minus({ months: 1 }).toFormat("yyyy-MM")}`}>← Previous</Link>
        <h2 className="min-w-40 text-center font-semibold">{month.toFormat("LLLL yyyy")}</h2>
        <Link className={buttonClass("secondary", "sm")} href={`/tender/calendar?m=${month.plus({ months: 1 }).toFormat("yyyy-MM")}`}>Next →</Link>
      </div>
      {sorted.length === 0 ? <EmptyState title="Nothing scheduled this month" /> : (
        <div className="space-y-3">
          {sorted.map(([d, evs]) => (
            <Card key={d} title={DateTime.fromISO(d).toFormat("cccc d LLLL")} padded={false}>
              <ul className="divide-y divide-slate-100 dark:divide-navy-800">
                {evs.map((e, i) => (
                  <li key={`${e.tenderId}-${e.kind}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                    <span>
                      <Badge tone={e.kind === "CLOSING" ? (e.overdue ? "red" : "violet") : "teal"}>{e.kind === "CLOSING" ? "Closing" : "Site visit"}</Badge>{" "}
                      <Link href={`/tender/${e.tenderId}`} className="font-medium hover:underline">{e.projectName}</Link> <span className="font-mono text-xs text-slate-500">{e.code}</span>
                    </span>
                    <span className="text-xs text-slate-500">{formatInZone(e.at, e.timezone)} {e.timezone} · {e.estimator ?? "Unassigned"} · {STATUS_LABEL[e.status as keyof typeof STATUS_LABEL]}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
