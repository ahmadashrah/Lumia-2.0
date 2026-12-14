import { describe, it, expect } from "vitest";
import { add, dec, div, parseAmount, pct, round2, sumByCurrency, formatPct } from "@/lib/money";
import { ambiguityChoiceFor, resolveZonedTime } from "@/lib/zoned-time";

describe("money", () => {
  it("is decimal-safe (0.1 + 0.2 = 0.3) and rounds half-even", () => {
    expect(add("0.1", "0.2").toString()).toBe("0.3");
    expect(round2("2.345").toFixed(2)).toBe("2.34");
    expect(round2("2.355").toFixed(2)).toBe("2.36");
  });
  it("zero denominators return null (n/a), never Infinity or 0", () => {
    expect(div(5, 0)).toBeNull();
    expect(pct(0, 0)).toBeNull();
    expect(formatPct(pct(1, 0))).toBe("n/a");
    expect(pct(25, 200)?.toString()).toBe("12.5");
  });
  it("parses user amounts strictly", () => {
    expect(parseAmount("1,234.56")?.toString()).toBe("1234.56");
    expect(parseAmount("-10")?.toString()).toBe("-10");
    expect(parseAmount("1.234")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("1e5")).toBeNull();
  });
  it("never sums across currencies", () => {
    const m = sumByCurrency([{ a: "10", c: "CAD" }, { a: "5", c: "USD" }, { a: "2.5", c: "CAD" }], (r) => r.a, (r) => r.c);
    expect(m.get("CAD")?.toString()).toBe("12.5");
    expect(m.get("USD")?.toString()).toBe("5");
    expect(dec(null).toString()).toBe("0");
  });
});

describe("zoned time (ambiguous / non-existent local times)", () => {
  it("resolves an ordinary time", () => {
    const r = resolveZonedTime("2026-12-20T14:00", "America/Toronto");
    expect(r.ok && r.instant.toISOString()).toBe("2026-12-20T19:00:00.000Z");
  });
  it("detects ambiguous fall-back times and requires a choice", () => {
    const r = resolveZonedTime("2026-11-01T01:30", "America/Toronto");
    expect(r.ok).toBe(false);
    if (!r.ok && r.reason === "AMBIGUOUS") {
      expect(r.earlier.instant.toISOString()).toBe("2026-11-01T05:30:00.000Z"); // EDT
      expect(r.later.instant.toISOString()).toBe("2026-11-01T06:30:00.000Z"); // EST
    } else throw new Error("expected AMBIGUOUS");
    const later = resolveZonedTime("2026-11-01T01:30", "America/Toronto", "LATER");
    expect(later.ok && later.instant.toISOString()).toBe("2026-11-01T06:30:00.000Z");
  });
  it("rejects non-existent spring-forward times", () => {
    expect(resolveZonedTime("2026-03-08T02:30", "America/Toronto")).toEqual({ ok: false, reason: "NONEXISTENT" });
  });
  it("rejects invalid zones and dates", () => {
    expect(resolveZonedTime("2026-12-20T14:00", "Mars/Olympus")).toEqual({ ok: false, reason: "INVALID_ZONE" });
    expect(resolveZonedTime("2026-02-30T10:00", "UTC")).toEqual({ ok: false, reason: "INVALID_TIME" });
    expect(resolveZonedTime("20/12/2026 2pm", "UTC")).toEqual({ ok: false, reason: "INVALID_TIME" });
  });
  it("edit forms recover which occurrence an ambiguous stored instant is", () => {
    expect(ambiguityChoiceFor(new Date("2026-11-01T05:30:00Z"), "America/Toronto")).toBe("EARLIER");
    expect(ambiguityChoiceFor(new Date("2026-11-01T06:30:00Z"), "America/Toronto")).toBe("LATER");
    expect(ambiguityChoiceFor(new Date("2027-01-15T19:00:00Z"), "America/Toronto")).toBeNull();
  });
});
