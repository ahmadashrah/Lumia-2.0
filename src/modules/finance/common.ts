import { z } from "zod";
import { CURRENCIES, parseAmount, type Money } from "@/lib/money";
import { parseDateOnly } from "@/lib/dates";
import type { Tx } from "@/lib/db";
import { validation } from "@/lib/errors";

export const currency = z.enum(CURRENCIES, { message: "Choose a currency" });
export const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((s) => s || null);
export const reqText = (min: number, max: number, msg: string) => z.string().trim().min(min, msg).max(max);
export const dateOnly = (label: string) =>
  z.string().trim().min(1, `${label} is required`).transform((s, ctx) => {
    try {
      return parseDateOnly(s);
    } catch {
      ctx.addIssue({ code: "custom", message: `${label}: invalid date` });
      return z.NEVER;
    }
  });
export const optDateOnly = z.string().trim().optional().nullable().transform((s) => (s ? parseDateOnly(s) : null));

/** Money field: up to 2 decimals. `allowNegative` for signed amounts (e.g. deductions). */
export const money = (label: string, opts: { allowNegative?: boolean; allowZero?: boolean } = {}) =>
  z.union([z.string(), z.number()]).transform((raw, ctx): Money => {
    const v = parseAmount(String(raw), 2);
    if (!v) {
      ctx.addIssue({ code: "custom", message: `${label}: enter an amount with at most 2 decimals` });
      return z.NEVER;
    }
    if (!opts.allowNegative && v.isNegative()) {
      ctx.addIssue({ code: "custom", message: `${label} cannot be negative` });
      return z.NEVER;
    }
    if (opts.allowZero === false && v.isZero()) {
      ctx.addIssue({ code: "custom", message: `${label} cannot be zero` });
      return z.NEVER;
    }
    return v;
  });

/** Sequential numbers: PO-YYYY-NNNN etc. Atomic within the caller's transaction. */
export async function nextNumber(tx: Tx, prefix: string, year = new Date().getUTCFullYear()) {
  const key = `${prefix}-${year}`;
  const rows = await tx.$queryRaw<{ last: number }[]>`
    INSERT INTO fin_counter (key, last) VALUES (${key}, 1)
    ON CONFLICT (key) DO UPDATE SET last = fin_counter.last + 1 RETURNING last`;
  return `${key}-${String(Number(rows[0].last)).padStart(4, "0")}`;
}

export function normalizeDocNumber(s: string) {
  // "INV-00123", "inv 123" and "INV123" are the same document number.
  return s.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/\d+/g, (m) => m.replace(/^0+(?=\d)/, ""));
}

/** Mandatory reason/notes for sensitive actions: a clear field error instead of a type error. */
export function requireReason(reason: string | null | undefined, min = 3, message = "A reason is required.", field = "reason"): string {
  const r = (reason ?? "").trim();
  if (r.length < min) throw validation(message, { [field]: `At least ${min} characters.` });
  return r;
}
