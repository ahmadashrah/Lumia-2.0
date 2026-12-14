import { db } from "@/lib/db";
import type { Actor } from "@/modules/platform/context";
import { getUsersBasic } from "@/modules/platform/users/service";
import { tenderGuard } from "./access";
import { OPEN_STATUSES } from "./tenders";

export type CalendarEvent = {
  tenderId: string; code: string; projectName: string; kind: "CLOSING" | "SITE_VISIT"; at: Date; timezone: string; status: string;
  estimator: string | null; overdue: boolean;
};

/** Closing deadlines and site visits in [from, to). Overdue = still open (Invited / In progress) after closing. */
export async function calendarEvents(actor: Actor, from: Date, to: Date, now = new Date()): Promise<CalendarEvent[]> {
  await tenderGuard(actor, "tender.read", "calendar.view");
  const tenders = await db.tdrTender.findMany({
    where: { status: { not: "ARCHIVED" }, OR: [{ closingAt: { gte: from, lt: to } }, { siteVisitAt: { gte: from, lt: to } }] },
    include: { opportunity: { select: { projectName: true } } },
  });
  const people = await getUsersBasic([...new Set(tenders.map((t) => t.estimatorId).filter((x): x is string => !!x))]);
  const name = (id: string | null) => (id ? (people.find((p) => p.id === id)?.name ?? "Unknown") : null);
  const out: CalendarEvent[] = [];
  for (const t of tenders) {
    const base = { tenderId: t.id, code: t.code, projectName: t.opportunity.projectName, timezone: t.closingTimezone, status: t.status, estimator: name(t.estimatorId) };
    if (t.closingAt >= from && t.closingAt < to) out.push({ ...base, kind: "CLOSING", at: t.closingAt, overdue: (OPEN_STATUSES as readonly string[]).includes(t.status) && t.closingAt < now });
    if (t.siteVisitAt && t.siteVisitAt >= from && t.siteVisitAt < to) out.push({ ...base, kind: "SITE_VISIT", at: t.siteVisitAt, overdue: false });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Open tenders by closing date: overdue first, then upcoming. */
export async function deadlineBoard(actor: Actor, now = new Date()) {
  await tenderGuard(actor, "tender.read", "calendar.board");
  const open = await db.tdrTender.findMany({ where: { status: { in: [...OPEN_STATUSES] } }, include: { opportunity: { select: { projectName: true } } }, orderBy: { closingAt: "asc" } });
  const people = await getUsersBasic([...new Set(open.map((t) => t.estimatorId).filter((x): x is string => !!x))]);
  const rows = open.map((t) => ({ id: t.id, code: t.code, projectName: t.opportunity.projectName, status: t.status, closingAt: t.closingAt, closingTimezone: t.closingTimezone, estimator: t.estimatorId ? (people.find((p) => p.id === t.estimatorId)?.name ?? "Unknown") : null, msLeft: t.closingAt.getTime() - now.getTime() }));
  return { overdue: rows.filter((r) => r.msLeft < 0), upcoming: rows.filter((r) => r.msLeft >= 0) };
}

/** Human countdown, e.g. "2d 4h", "3h 12m", "overdue by 1d 2h". */
export function countdown(ms: number) {
  const abs = Math.abs(ms);
  const d = Math.floor(abs / 86_400_000), h = Math.floor((abs % 86_400_000) / 3_600_000), m = Math.floor((abs % 3_600_000) / 60_000);
  const s = d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
  return ms < 0 ? `overdue by ${s}` : s;
}
