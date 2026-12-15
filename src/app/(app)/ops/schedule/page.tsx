import Link from "next/link";
import clsx from "clsx";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getSchedule } from "@/modules/ops/schedule";
import { listProjects } from "@/modules/ops/projects";
import { MANAGEMENT_PERMS } from "@/modules/ops/access";
import { can } from "@/modules/platform/permissions/check";
import { listActiveUsersBasic } from "@/modules/platform/users/service";
import { addDays, parseDateOnly, startOfMonth, endOfMonth, startOfWeek, todayDateOnly, toDateOnlyString, daysBetweenInclusive } from "@/lib/dates";
import { Card, PageHeader, Badge, buttonClass, fmtDate } from "@/components/ui";
import { ActionForm, SubmitButton, ConfirmAction } from "@/components/client/action-form";
import { createAssignmentAction, cancelAssignmentAction, updateAssignmentDetailsAction } from "../actions";

export const metadata = { title: "Schedule" };
type View = "day" | "week" | "month" | "gantt";

export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string; projectId?: string }> }) {
  const actor = await requirePagePermission(MANAGEMENT_PERMS, "ops");
  const sp = await searchParams;
  const view: View = (["day", "week", "month", "gantt"] as const).includes(sp.view as View) ? (sp.view as View) : "week";
  let anchor = todayDateOnly();
  try { if (sp.date) anchor = parseDateOnly(sp.date); } catch { /* keep today */ }
  const range = view === "day" ? [anchor, anchor] : view === "week" ? [startOfWeek(anchor), addDays(startOfWeek(anchor), 6)] : view === "month" ? [startOfWeek(startOfMonth(anchor)), addDays(startOfWeek(endOfMonth(anchor)), 6)] : [addDays(anchor, -14), addDays(anchor, 76)];
  const [from, to] = range as [Date, Date];
  const data = await pageData(() => getSchedule(actor, from, to, sp.projectId || undefined));
  const manageSchedule = can(actor, "ops.schedule.manage");
  const [projects, users] = manageSchedule ? await Promise.all([listProjects(actor), listActiveUsersBasic()]) : [[], []];
  const step = view === "day" ? 1 : view === "week" ? 7 : view === "month" ? 31 : 30;
  const nav = (d: Date) => `/ops/schedule?view=${view}&date=${toDateOnlyString(d)}${sp.projectId ? `&projectId=${sp.projectId}` : ""}`;
  const userName = (id: string) => data.users.find((u) => u.id === id)?.name ?? "Unknown";
  const conflictCount = data.assignments.filter((a) => a.overlapping).length;

  return (
    <>
      <PageHeader eyebrow="Operations" tone="ops" title="Schedule" subtitle="Assignments and timelines are planned by people. LUMIA only detects conflicts and incomplete phases." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 dark:border-navy-700 dark:bg-navy-900">
          {(["day", "week", "month", "gantt"] as const).map((v) => (
            <Link key={v} href={`/ops/schedule?view=${v}&date=${toDateOnlyString(anchor)}${sp.projectId ? `&projectId=${sp.projectId}` : ""}`} className={clsx("rounded-md px-3 py-1.5 text-sm capitalize", v === view ? "bg-navy-900 text-white dark:bg-sky-600" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-navy-800")}>{v === "gantt" ? "Timeline" : v}</Link>
          ))}
        </div>
        <Link href={nav(addDays(anchor, -step))} className={buttonClass("secondary", "sm")} aria-label="Previous">‹</Link>
        <Link href={nav(todayDateOnly())} className={buttonClass("secondary", "sm")}>Today</Link>
        <Link href={nav(addDays(anchor, step))} className={buttonClass("secondary", "sm")} aria-label="Next">›</Link>
        <span className="text-sm font-medium">{fmtDate(from, { dateStyle: "medium" }, "UTC")} – {fmtDate(to, { dateStyle: "medium" }, "UTC")}</span>
        {conflictCount > 0 && <Badge tone="red">{conflictCount} overlapping assignments</Badge>}
      </div>

      {view === "gantt" ? <Gantt data={data} from={from} to={to} /> : view === "month" ? <Month data={data} from={from} to={to} anchor={anchor} userName={userName} /> : <Grid data={data} from={from} to={to} userName={userName} manage={manageSchedule} />}

      {manageSchedule && (
        <Card title="Assign employee" className="mt-6">
          <ActionForm action={createAssignmentAction} resetOnSuccess>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <label className="block lg:col-span-2"><span className="label">Project *</span><select name="projectId" required className="input" defaultValue={sp.projectId ?? ""}><option value="">Select…</option>{projects.filter((p) => p.status !== "CANCELLED" && p.status !== "COMPLETED").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label className="block lg:col-span-2"><span className="label">Site</span><select name="siteId" className="input"><option value="">—</option>{projects.flatMap((p) => p.sites.map((s) => <option key={s.id} value={s.id}>{p.name} · {s.name}</option>))}</select></label>
              <label className="block lg:col-span-2"><span className="label">Employee *</span><select name="userId" required className="input"><option value="">Select…</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role})</option>)}</select></label>
              <label className="block"><span className="label">From *</span><input type="date" name="startDate" required defaultValue={toDateOnlyString(anchor)!} className="input" /></label>
              <label className="block"><span className="label">To *</span><input type="date" name="endDate" required defaultValue={toDateOnlyString(anchor)!} className="input" /></label>
              <label className="block"><span className="label">Start time</span><input type="time" name="workStart" className="input" /></label>
              <label className="block"><span className="label">End time</span><input type="time" name="workEnd" className="input" /></label>
              <label className="block lg:col-span-2"><span className="label">Responsibilities (shown to the employee)</span><input name="notes" className="input" /></label>
              <label className="block lg:col-span-2"><span className="label">Override reason (only if overlapping)</span><input name="overrideReason" className="input" placeholder="Required to confirm a conflict" /></label>
            </div>
            <SubmitButton>Save assignment</SubmitButton>
          </ActionForm>
        </Card>
      )}
      {manageSchedule && data.assignments.length > 0 && (
        <Card title="Assignments in view" className="mt-6" padded={false}>
          <table className="table-base">
            <thead><tr><th>Employee</th><th>Project</th><th>Dates</th><th>Notes</th><th /></tr></thead>
            <tbody>
              {data.assignments.map((a) => (
                <tr key={a.id} className={a.overlapping ? "bg-red-50/60 dark:bg-red-500/10" : undefined}>
                  <td>{userName(a.userId)}{a.overlapping && <Badge tone="red" className="ms-2">Overlap</Badge>}{a.overrideReason && <div className="text-xs text-amber-700">Override: {a.overrideReason}</div>}</td>
                  <td>{a.project.name}</td>
                  <td className="text-xs whitespace-nowrap">{toDateOnlyString(a.startDate)} → {toDateOnlyString(a.endDate)}</td>
                  <td className="text-xs">{a.notes}</td>
                  <td className="space-y-1">
                    <details>
                      <summary className="cursor-pointer text-xs font-semibold text-sky-700">Change hours</summary>
                      <ActionForm action={updateAssignmentDetailsAction} className="mt-1 w-64 space-y-1">
                        <input type="hidden" name="assignmentId" value={a.id} />
                        <div className="flex gap-1"><input type="time" name="workStart" defaultValue={a.workStart ?? ""} className="input" aria-label="Start time" /><input type="time" name="workEnd" defaultValue={a.workEnd ?? ""} className="input" aria-label="End time" /></div>
                        <input name="notes" defaultValue={a.notes ?? ""} className="input" placeholder="Responsibilities" aria-label="Responsibilities" />
                        <input name="changeNote" required minLength={3} className="input" placeholder="What changed (shown to employee)" aria-label="Change note" />
                        <SubmitButton size="sm" variant="secondary">Save change</SubmitButton>
                      </ActionForm>
                    </details>
                    <ConfirmAction action={cancelAssignmentAction} fields={{ assignmentId: a.id }} label="Cancel" confirmText="Cancel this assignment?" requireReason />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}

type Data = Awaited<ReturnType<typeof getSchedule>>;

function Grid({ data, from, to, userName }: { data: Data; from: Date; to: Date; userName: (id: string) => string; manage: boolean }) {
  const days = Array.from({ length: daysBetweenInclusive(from, to) }, (_, i) => addDays(from, i));
  const people = [...new Set(data.assignments.map((a) => a.userId))].sort((a, b) => userName(a).localeCompare(userName(b)));
  const today = toDateOnlyString(todayDateOnly());
  if (people.length === 0) return <Card><p className="text-sm text-slate-500">No assignments in this period.</p></Card>;
  return (
    <Card padded={false}>
      <div className="overflow-x-auto">
        <table className="table-base min-w-[720px]">
          <thead><tr><th className="w-44">Employee</th>{days.map((d) => <th key={d.toISOString()} className={clsx(toDateOnlyString(d) === today && "!bg-ops-soft !text-ops")}>{fmtDate(d, { weekday: "short", day: "numeric", month: "short" }, "UTC")}</th>)}</tr></thead>
          <tbody>
            {people.map((uid) => (
              <tr key={uid}>
                <td className="font-medium">{userName(uid)}</td>
                {days.map((d) => {
                  const items = data.assignments.filter((a) => a.userId === uid && a.startDate <= d && a.endDate >= d);
                  return (
                    <td key={d.toISOString()} className="min-w-[110px]">
                      {items.map((a) => <div key={a.id} className={clsx("mb-1 rounded px-1.5 py-1 text-xs", a.overlapping && items.length > 1 ? "bg-red-100 text-red-800 ring-1 ring-red-300 dark:bg-red-500/20 dark:text-red-200" : "bg-ops-soft text-ops dark:bg-ops/20")}><Link href={`/ops/projects/${a.projectId}`} className="hover:underline">{a.project.name}</Link></div>)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Month({ data, from, to, anchor, userName }: { data: Data; from: Date; to: Date; anchor: Date; userName: (id: string) => string }) {
  const days = Array.from({ length: daysBetweenInclusive(from, to) }, (_, i) => addDays(from, i));
  const month = anchor.getUTCMonth();
  const today = toDateOnlyString(todayDateOnly());
  return (
    <Card padded={false}>
      <div className="grid grid-cols-7 border-b border-slate-200 text-center text-xs font-semibold text-slate-500 uppercase dark:border-navy-700">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="py-2">{d}</div>)}</div>
      <div className="grid grid-cols-7">
        {days.map((d) => {
          const items = data.assignments.filter((a) => a.startDate <= d && a.endDate >= d);
          const plans = data.plans.filter((p) => toDateOnlyString(p.planDate) === toDateOnlyString(d));
          const conflict = items.some((a) => a.overlapping && items.filter((b) => b.userId === a.userId).length > 1);
          return (
            <Link key={d.toISOString()} href={`/ops/schedule?view=day&date=${toDateOnlyString(d)}`} className={clsx("min-h-24 border-e border-b border-slate-100 p-1.5 text-xs hover:bg-slate-50 dark:border-navy-800 dark:hover:bg-navy-800/50", d.getUTCMonth() !== month && "bg-slate-50/60 text-slate-400 dark:bg-navy-950/40")}>
              <div className={clsx("mb-1 inline-grid h-6 w-6 place-items-center rounded-full font-medium", toDateOnlyString(d) === today && "bg-ops text-white")}>{d.getUTCDate()}</div>
              {items.length > 0 && <div className={clsx("rounded px-1", conflict ? "bg-red-100 text-red-800" : "bg-ops-soft text-ops")}>{items.length} assigned{conflict ? " · conflict" : ""}</div>}
              {plans.length > 0 && <div className="mt-0.5 rounded bg-slate-100 px-1 text-slate-600 dark:bg-navy-800 dark:text-slate-300">{plans.length} plan{plans.length > 1 ? "s" : ""}</div>}
              <div className="mt-0.5 hidden truncate text-slate-500 lg:block">{[...new Set(items.map((a) => userName(a.userId)))].slice(0, 2).join(", ")}</div>
            </Link>
          );
        })}
      </div>
    </Card>
  );
}

function Gantt({ data, from, to }: { data: Data; from: Date; to: Date }) {
  const total = daysBetweenInclusive(from, to);
  const pos = (d: Date | null) => (d ? ((d.getTime() - from.getTime()) / 86_400_000 / total) * 100 : null);
  const width = (a: Date, b: Date) => ((daysBetweenInclusive(a, b)) / total) * 100;
  const clamp = (v: number) => Math.max(0, Math.min(100, v));
  const today = todayDateOnly();
  const todayPos = pos(today)!;
  const months: Date[] = [];
  for (let d = startOfMonth(from); d <= to; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) months.push(d);
  const bar = (start: Date | null, end: Date | null, cls: string, label?: string) => {
    if (!start || !end || end < from || start > to) return null;
    const l = clamp(pos(start)!);
    const w = clamp(pos(start)! + width(start, end)) - l;
    return <div className={clsx("absolute h-3 rounded-sm", cls)} style={{ left: `${l}%`, width: `${Math.max(w, 0.5)}%` }} title={label} />;
  };
  return (
    <Card padded={false}>
      <div className="flex items-center gap-4 border-b border-slate-100 px-4 py-2 text-xs text-slate-500 dark:border-navy-800">
        <span className="flex items-center gap-1"><span className="h-2.5 w-5 rounded-sm bg-ops/25" /> Planned</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-5 rounded-sm bg-ops" /> Actual / elapsed</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-5 rounded-sm bg-amber-400" /> Incomplete past planned end</span>
        <span className="flex items-center gap-1"><span className="h-3 w-0.5 bg-red-500" /> Today</span>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[900px]">
          <div className="grid grid-cols-[260px_1fr] border-b border-slate-200 text-xs text-slate-500 dark:border-navy-700">
            <div className="px-3 py-2 font-semibold">Project / phase</div>
            <div className="relative h-8">{months.map((m) => { const p = pos(m)!; return p >= 0 && p < 100 ? <div key={m.toISOString()} className="absolute top-0 h-full border-s border-slate-200 ps-1 pt-2 dark:border-navy-700" style={{ left: `${p}%` }}>{fmtDate(m, { month: "short", year: "numeric" }, "UTC")}</div> : null; })}</div>
          </div>
          {data.projects.length === 0 && <p className="p-4 text-sm text-slate-500">No projects.</p>}
          {data.projects.map((p) => {
            const elapsedEnd = p.actualEnd ?? (p.actualStart ? today : null);
            const plannedDays = p.plannedStart && p.plannedEnd ? daysBetweenInclusive(p.plannedStart, p.plannedEnd) : null;
            const actualDays = p.actualStart ? daysBetweenInclusive(p.actualStart, p.actualEnd ?? today) : null;
            return (
              <div key={p.id} className="border-b border-slate-100 dark:border-navy-800">
                <div className="grid grid-cols-[260px_1fr] items-center">
                  <div className="px-3 py-2 text-sm">
                    <Link href={`/ops/projects/${p.id}`} className="font-medium hover:underline">{p.name}</Link>
                    <div className="text-[11px] text-slate-500">Planned {plannedDays ?? "—"} d · {p.actualEnd ? "Actual" : "Elapsed"} {actualDays ?? "—"} d</div>
                  </div>
                  <div className="relative h-8">
                    <div className="absolute top-0 bottom-0 w-0.5 bg-red-500/70" style={{ left: `${todayPos}%` }} />
                    <div className="absolute inset-x-0 top-1.5">{bar(p.plannedStart, p.plannedEnd, "bg-ops/25", "Planned")}</div>
                    <div className="absolute inset-x-0 top-[18px]">{bar(p.actualStart, elapsedEnd, "bg-ops", "Actual")}</div>
                  </div>
                </div>
                {p.phases.map((ph) => {
                  const late = ph.plannedEnd && ph.plannedEnd < today && ph.percentComplete < 100;
                  return (
                    <div key={ph.id} className="grid grid-cols-[260px_1fr] items-center bg-slate-50/50 dark:bg-navy-950/30">
                      <div className="flex justify-between px-3 py-1 ps-6 text-xs"><span className="truncate">{ph.name}</span><span className={clsx("num", late && "font-semibold text-amber-600")}>{ph.percentComplete}%</span></div>
                      <div className="relative h-6">
                        <div className="absolute top-0 bottom-0 w-0.5 bg-red-500/40" style={{ left: `${todayPos}%` }} />
                        <div className="absolute inset-x-0 top-1.5">{bar(ph.plannedStart, ph.plannedEnd, late ? "bg-amber-400" : "bg-ops/25", `Planned · ${ph.percentComplete}%`)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
