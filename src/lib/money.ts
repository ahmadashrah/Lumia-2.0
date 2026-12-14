/**
 * Decimal-safe money arithmetic (never JS floats). See FINANCIAL_RULES.md.
 * Rounding to 2 decimals uses half-even at storage/presentation boundaries.
 * Amounts in different currencies are never combined: `sumByCurrency` keeps them apart.
 */
import Decimal from "decimal.js";

export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });
export type Money = InstanceType<typeof D>;
export type MoneyInput = Money | string | number | { toString(): string } | null | undefined;

/** ISO 4217 codes offered in forms. The company's currency is not assumed (DECISIONS D-24). */
export const CURRENCIES = ["CAD", "USD", "EUR", "GBP", "SAR", "AED", "JOD"] as const;

export function dec(v: MoneyInput): Money {
  if (v === null || v === undefined || v === "") return new D(0);
  if (v instanceof D) return v;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("Non-finite number");
    return new D(v.toString());
  }
  return new D(v.toString().trim().replace(/[,\s]/g, ""));
}

/** Parse user input strictly: digits with optional sign and up to `dp` decimals. Returns null if invalid. */
export function parseAmount(input: string | null | undefined, dp = 2): Money | null {
  if (input === null || input === undefined) return null;
  const s = input.trim().replace(/[,\s]/g, "").replace(/^\$/, "");
  if (!s) return null;
  if (!new RegExp(`^-?\\d{1,16}(\\.\\d{1,${dp}})?$`).test(s)) return null;
  return new D(s);
}

export const round2 = (v: MoneyInput) => dec(v).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN);
export const add = (...vs: MoneyInput[]) => vs.reduce<Money>((a, v) => a.plus(dec(v)), new D(0));
export const sub = (a: MoneyInput, b: MoneyInput) => dec(a).minus(dec(b));
export const mul = (a: MoneyInput, b: MoneyInput) => dec(a).times(dec(b));

/** a ÷ b, or null when b is zero (callers show "n/a", never 0 or Infinity). */
export function div(a: MoneyInput, b: MoneyInput): Money | null {
  const d = dec(b);
  return d.isZero() ? null : dec(a).dividedBy(d);
}

/** a ÷ b × 100, or null when b is zero. */
export function pct(a: MoneyInput, b: MoneyInput): Money | null {
  const r = div(a, b);
  return r === null ? null : r.times(100);
}

export const maxZero = (v: MoneyInput) => D.max(dec(v), 0);

/** Totals grouped per currency — never added across currencies. */
export function sumByCurrency<T>(rows: T[], amount: (r: T) => MoneyInput, currency: (r: T) => string): Map<string, Money> {
  const out = new Map<string, Money>();
  for (const r of rows) {
    const c = currency(r);
    out.set(c, (out.get(c) ?? new D(0)).plus(dec(amount(r))));
  }
  return out;
}

export function formatMoney(v: MoneyInput, currency: string, locale = "en-CA"): string {
  const n = round2(v);
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n.toFixed(2)));
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

export function formatPct(v: Money | null, dp = 1): string {
  return v === null ? "n/a" : `${v.toDecimalPlaces(dp, Decimal.ROUND_HALF_EVEN).toFixed(dp)}%`;
}

/** Prisma Decimal / string → 2-dp string for storage. */
export const toDbAmount = (v: MoneyInput) => round2(v).toFixed(2);
