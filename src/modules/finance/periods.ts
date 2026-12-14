import { db, type Tx } from "@/lib/db";
import { rule, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { financeGuard } from "./access";
import { requireReason } from "./common";

/** "YYYY-MM" of a date-only value (stored at UTC midnight). */
export function periodKeyOf(d: Date): string {
  return d.toISOString().slice(0, 7);
}

export function isPeriodKey(s: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

/** Posting into a CLOSED period is rejected. A period without a row is OPEN. */
export async function assertPeriodOpen(tx: Tx | typeof db, key: string, what = "This entry"): Promise<{ reopened: boolean }> {
  if (!isPeriodKey(key)) throw validation("Invalid period.");
  const p = await tx.finPeriod.findUnique({ where: { key } });
  if (p?.status === "CLOSED") throw rule(`${what} falls in ${key}, which is closed. Ask an authorized user to reopen the period or use an open period.`);
  // A row exists only for periods that were closed at least once: posting there is a historical adjustment (audited as such).
  return { reopened: !!p };
}

export const ADJUSTMENT_NOTE = "Historical adjustment in a reopened period";

export async function listPeriods(actor: Actor) {
  await financeGuard(actor, "finance.read", "period.list");
  const [rows, events] = await Promise.all([db.finPeriod.findMany({ orderBy: { key: "desc" } }), db.finPeriodEvent.findMany({ orderBy: { at: "desc" }, take: 200 })]);
  return { rows, events };
}


export async function setPeriodStatus(actor: Actor, key: string, status: "OPEN" | "CLOSED", reason?: string) {
  await financeGuard(actor, "finance.period.close", status === "CLOSED" ? "period.close" : "period.reopen", { type: "FinPeriod", id: key });
  if (!isPeriodKey(key)) throw validation("Period must be YYYY-MM.", { key: "Use the format YYYY-MM." });
  if (status === "OPEN") requireReason(reason, 3, "A reason is required to reopen a closed period.");
  return db.$transaction(async (tx) => {
    const before = await tx.finPeriod.findUnique({ where: { key } });
    if ((before?.status ?? "OPEN") === status) throw rule(`Period ${key} is already ${status.toLowerCase()}.`);
    const p = await tx.finPeriod.upsert({ where: { key }, create: { key, status, changedById: actor.userId!, reason: reason?.trim() || null }, update: { status, changedById: actor.userId!, changedAt: new Date(), reason: reason?.trim() || null } });
    await tx.finPeriodEvent.create({ data: { periodKey: key, action: status === "CLOSED" ? "CLOSE" : "REOPEN", reason: reason?.trim() || null, actorUserId: actor.userId! } });
    await recordAudit(tx, actor, { module: "finance", action: status === "CLOSED" ? "period.close" : "period.reopen", entityType: "FinPeriod", entityId: key, before: { status: before?.status ?? "OPEN" }, after: { status }, reason, result: "SUCCESS" });
    return p;
  });
}
