/**
 * Converting a wall-clock time in an IANA timezone to an exact instant, detecting
 * ambiguous (DST fall-back: the time happens twice) and non-existent (DST spring-forward gap) times.
 * Never guesses: ambiguous times require an explicit choice.
 */
import { DateTime, IANAZone } from "luxon";

export type ZonedResult =
  | { ok: true; instant: Date; offsetMinutes: number }
  | { ok: false; reason: "INVALID_ZONE" | "INVALID_TIME" | "NONEXISTENT" }
  | { ok: false; reason: "AMBIGUOUS"; earlier: { instant: Date; offsetMinutes: number }; later: { instant: Date; offsetMinutes: number } };

export function isValidZone(zone: string): boolean {
  return IANAZone.isValidZone(zone);
}

/** `local` = "YYYY-MM-DDTHH:mm" (seconds optional). */
export function resolveZonedTime(local: string, zone: string, choice?: "EARLIER" | "LATER" | null): ZonedResult {
  if (!isValidZone(zone)) return { ok: false, reason: "INVALID_ZONE" };
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local.trim());
  if (!m) return { ok: false, reason: "INVALID_TIME" };
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? "0"].map(Number);
  const wall = DateTime.fromObject({ year: y, month: mo, day: d, hour: h, minute: mi, second: s }, { zone: "UTC" });
  if (!wall.isValid || wall.month !== mo || wall.day !== d) return { ok: false, reason: "INVALID_TIME" };
  // Candidate offsets: those in effect a day before and a day after.
  const offsets = new Set<number>([wall.minus({ days: 1 }).setZone(zone, { keepLocalTime: false }).offset, wall.plus({ days: 1 }).setZone(zone).offset]);
  for (const probe of [-36, -12, 0, 12, 36]) offsets.add(wall.plus({ hours: probe }).setZone(zone).offset);
  const matches: Array<{ instant: Date; offsetMinutes: number }> = [];
  for (const off of offsets) {
    const instant = wall.minus({ minutes: off });
    const back = instant.setZone(zone);
    if (back.year === y && back.month === mo && back.day === d && back.hour === h && back.minute === mi && back.offset === off) {
      if (!matches.some((x) => x.instant.getTime() === instant.toMillis())) matches.push({ instant: instant.toJSDate(), offsetMinutes: off });
    }
  }
  if (matches.length === 0) return { ok: false, reason: "NONEXISTENT" };
  if (matches.length === 1) return { ok: true, ...matches[0] };
  matches.sort((a, b) => a.instant.getTime() - b.instant.getTime());
  const [earlier, later] = matches;
  if (choice === "EARLIER") return { ok: true, ...earlier };
  if (choice === "LATER") return { ok: true, ...later };
  return { ok: false, reason: "AMBIGUOUS", earlier, later };
}

export function formatInZone(instant: Date, zone: string, locale = "en-CA"): string {
  return DateTime.fromJSDate(instant).setZone(zone).setLocale(locale).toFormat("ccc d LLL yyyy, HH:mm ZZZZ");
}

export function toLocalInput(instant: Date, zone: string): string {
  return DateTime.fromJSDate(instant).setZone(zone).toFormat("yyyy-LL-dd'T'HH:mm");
}

/** Common zones offered first in pickers; any valid IANA zone is accepted. */
export const COMMON_ZONES = ["America/Vancouver", "America/Edmonton", "America/Regina", "America/Winnipeg", "America/Toronto", "America/Halifax", "America/St_Johns", "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York", "Europe/London", "Asia/Riyadh", "Asia/Dubai", "Asia/Amman", "UTC"];

/** For an edit form: which occurrence a stored instant is, when its wall-clock time is ambiguous in the zone (else null). */
export function ambiguityChoiceFor(instant: Date, zone: string): "EARLIER" | "LATER" | null {
  const r = resolveZonedTime(toLocalInput(instant, zone), zone);
  if (r.ok || r.reason !== "AMBIGUOUS") return null;
  return r.earlier.instant.getTime() === instant.getTime() ? "EARLIER" : "LATER";
}
