import { DateTime } from "luxon";

/** Company timezone (CEO-configurable via COMPANY_TIMEZONE). Falls back to the server's zone — see DECISIONS D-25. */
export function companyTimezone(): string {
  return process.env.COMPANY_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** Date-only values are stored as UTC midnight (Prisma @db.Date). */
export function parseDateOnly(s: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`Invalid date ${s}`);
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new Error(`Invalid date ${s}`);
  return d;
}

export function toDateOnlyString(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

/** "Today" in the company timezone as a date-only value. */
export function todayDateOnly(now = new Date()): Date {
  return parseDateOnly(DateTime.fromJSDate(now).setZone(companyTimezone()).toISODate()!);
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86_400_000);
}

export function daysBetweenInclusive(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1;
}

export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function startOfWeek(d: Date): Date {
  const day = d.getUTCDay(); // 0 Sunday
  return addDays(d, -((day + 6) % 7)); // Monday
}

export function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

export function endOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
}
