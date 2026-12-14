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
