import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";

/**
 * Fixed-window rate limiter stored in Postgres so it works across processes.
 * Returns remaining attempts; throws RATE_LIMITED when exceeded.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<number> {
  const now = new Date();
  const windowStart = new Date(Math.floor(now.getTime() / (windowSeconds * 1000)) * windowSeconds * 1000);
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO plat_rate_limit (key, "windowStart", count) VALUES (${key}, ${windowStart}, 1)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN plat_rate_limit."windowStart" = ${windowStart} THEN plat_rate_limit.count + 1 ELSE 1 END,
      "windowStart" = ${windowStart}
    RETURNING count`;
  const count = Number(rows[0]?.count ?? 1);
  if (count > limit) throw new AppError("RATE_LIMITED", "Too many attempts. Please wait and try again.");
  return limit - count;
}

/**
 * Restrictive default limits per signed-in user (DECISIONS D-58). Generous for normal work, they stop runaway scripts,
 * stolen-session abuse and AI cost spikes. The CEO may ask to change them; tests may lower them.
 */
export const LIMITS = {
  /** any server action (save, approve, send, …) */
  action: { limit: 300, windowSeconds: 300 },
  /** photo uploads from the field queue */
  photoUpload: { limit: 120, windowSeconds: 600 },
  /** file downloads / previews */
  fileDownload: { limit: 600, windowSeconds: 600 },
  /** audit CSV exports */
  auditExport: { limit: 10, windowSeconds: 600 },
  /** AI report-writer requests, per user and company-wide */
  aiPerUser: { limit: 20, windowSeconds: 3600 },
  aiCompany: { limit: 100, windowSeconds: 3600 },
};

export async function limitFor(name: keyof typeof LIMITS, subject: string) {
  const l = LIMITS[name];
  return rateLimit(`${name}:${subject}`, l.limit, l.windowSeconds);
}
