import { z } from "zod";
import type { TdrStatus } from "@prisma/client";
import { db, type Tx } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { automationActor } from "@/modules/platform/context";
import { checkAutomationGate } from "@/modules/platform/switches/service";
import { queueMessage } from "@/modules/platform/messages/service";
import { automationVersion } from "@/modules/platform/automations/register";
import { formatInZone } from "@/lib/zoned-time";
import { tenderGuard } from "./access";

/**
 * Reminder jobs are derived data: recalculated whenever a deadline, site visit, estimator, status or rule changes.
 * Obsolete SCHEDULED jobs are cancelled (kept, with a reason); SENT/FAILED/UNCERTAIN jobs are history and never touched.
 * Delivery is done by the worker only when `automation.tender.deadline_reminders` is ON (default OFF).
 */
const SUBMISSION_ACTIVE: TdrStatus[] = ["INVITED", "IN_PROGRESS"];

export async function recalculateReminders(tx: Tx, tenderId: string, actor: Actor, now = new Date()) {
  const t = await tx.tdrTender.findUniqueOrThrow({ where: { id: tenderId } });
  const rules = await tx.tdrReminderRule.findMany({ where: { active: true } });
  const extraIds = [...new Set(rules.flatMap((r) => r.extraUserIds))];
  // User status comes from the platform users service (plat_user is not owned by this module).
  const activeUsers = new Set((await getUsersBasic([...new Set([...extraIds, ...(t.estimatorId ? [t.estimatorId] : [])])])).filter((u) => u.status === "ACTIVE").map((u) => u.id));
  const activeExtra = activeUsers;
  const estimatorActive = !!t.estimatorId && activeUsers.has(t.estimatorId);

  type Want = { ruleId: string; kind: string; channel: string; recipientUserId: string; dueAt: Date; basisAt: Date; key: string };
  const want: Want[] = [];
  if (SUBMISSION_ACTIVE.includes(t.status)) {
    for (const r of rules) {
      const basis = r.kind === "SITE_VISIT" ? t.siteVisitAt : t.closingAt;
      if (!basis) continue;
      const dueAt = new Date(basis.getTime() - r.offsetMinutes * 60_000);
      if (dueAt <= now) continue;
      const recipients = new Set<string>([...(r.notifyEstimator && t.estimatorId && estimatorActive ? [t.estimatorId] : []), ...r.extraUserIds.filter((u) => activeExtra.has(u))]);
      for (const u of recipients) {
        want.push({ ruleId: r.id, kind: r.kind, channel: r.channel, recipientUserId: u, dueAt, basisAt: basis, key: `${t.id}:${r.id}:${r.kind}:${r.channel}:${u}:${basis.toISOString()}:${dueAt.toISOString()}` });
      }
    }
  }
  const keys = new Set(want.map((w) => w.key));
  const scheduled = await tx.tdrReminder.findMany({ where: { tenderId, status: "SCHEDULED" } });
  let cancelled = 0;
  for (const s of scheduled) {
    if (keys.has(s.idempotencyKey)) continue;
    const basisNow = s.kind === "SITE_VISIT" ? t.siteVisitAt : t.closingAt;
    const reason = !SUBMISSION_ACTIVE.includes(t.status) ? `Tender ${t.status.toLowerCase().replace("_", " ")}` : !basisNow || basisNow.getTime() !== s.basisAt.getTime() ? (s.kind === "SITE_VISIT" ? "Site visit changed" : "Deadline changed") : "Rule or recipients changed";
    await tx.tdrReminder.update({ where: { id: s.id }, data: { status: "CANCELLED", statusReason: reason } });
    cancelled++;
  }
  let created = 0;
  for (const w of want) {
    const existing = await tx.tdrReminder.findUnique({ where: { idempotencyKey: w.key } });
    if (!existing) {
      await tx.tdrReminder.create({ data: { tenderId, ruleId: w.ruleId, kind: w.kind, channel: w.channel, recipientUserId: w.recipientUserId, dueAt: w.dueAt, basisAt: w.basisAt, idempotencyKey: w.key } });
      created++;
    } else if (existing.status === "CANCELLED") {
      await tx.tdrReminder.update({ where: { id: existing.id }, data: { status: "SCHEDULED", statusReason: null } });
      created++;
    }
  }
  if (cancelled || created) {
    await recordAudit(tx, actor, { module: "tender", action: "reminders.recalculate", entityType: "TdrTender", entityId: tenderId, after: { scheduled: created, cancelled }, result: "SUCCESS" });
  }
  return { created, cancelled };
}

export async function listReminders(actor: Actor, tenderId: string) {
  await tenderGuard(actor, "tender.read", "reminders.list", { type: "TdrTender", id: tenderId });
  const rows = await db.tdrReminder.findMany({ where: { tenderId }, orderBy: [{ dueAt: "asc" }] });
  const users = await getUsersBasic([...new Set(rows.map((r) => r.recipientUserId))]);
  const rules = await db.tdrReminderRule.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.ruleId))] } } });
  return rows.map((r) => ({ ...r, recipientName: users.find((u) => u.id === r.recipientUserId)?.name ?? "Unknown", ruleName: rules.find((x) => x.id === r.ruleId)?.name ?? "Deleted rule" }));
}

export const ruleInput = z.object({
  name: z.string().trim().min(2).max(100),
  kind: z.enum(["SUBMISSION", "SITE_VISIT"]),
  offsetMinutes: z.coerce.number().int().min(5, "At least 5 minutes before").max(60 * 24 * 60, "At most 60 days before"),
  channel: z.enum(["EMAIL", "SMS"]),
  notifyEstimator: z.boolean().default(true),
  extraUserIds: z.array(z.string()).max(20).default([]),
  active: z.boolean().default(true),
});

export async function listRules(actor: Actor) {
  await tenderGuard(actor, ["tender.read", "tender.reminders.manage"], "reminders.rules");
  const rules = await db.tdrReminderRule.findMany({ orderBy: [{ active: "desc" }, { offsetMinutes: "desc" }] });
  const users = await getUsersBasic([...new Set(rules.flatMap((r) => r.extraUserIds))]);
  return rules.map((r) => ({ ...r, extraUsers: r.extraUserIds.map((id) => users.find((u) => u.id === id)?.name ?? "Unknown") }));
}

/** Creating/changing a rule recalculates the reminders of every open tender. */
export async function upsertRule(actor: Actor, ruleId: string | null, input: z.input<typeof ruleInput>) {
  await tenderGuard(actor, "tender.reminders.manage", ruleId ? "reminders.rule.update" : "reminders.rule.create");
  const data = ruleInput.parse(input);
  if (!data.notifyEstimator && data.extraUserIds.length === 0) throw validation("Choose at least one recipient.", { extraUserIds: "Notify the estimator or add recipients." });
  const active = (await getUsersBasic(data.extraUserIds)).filter((u) => u.status === "ACTIVE").length;
  if (active !== new Set(data.extraUserIds).size) throw validation("Recipients must be active users.");
  return db.$transaction(
    async (tx) => {
      const before = ruleId ? await tx.tdrReminderRule.findUnique({ where: { id: ruleId } }) : null;
      if (ruleId && !before) throw notFound("Rule");
      const rule = ruleId ? await tx.tdrReminderRule.update({ where: { id: ruleId }, data }) : await tx.tdrReminderRule.create({ data: { ...data, createdById: actor.userId! } });
      await recordAudit(tx, actor, { module: "tender", action: ruleId ? "reminders.rule.update" : "reminders.rule.create", entityType: "TdrReminderRule", entityId: rule.id, before, after: rule, result: "SUCCESS" });
      const open = await tx.tdrTender.findMany({ where: { status: { in: SUBMISSION_ACTIVE } }, select: { id: true } });
      for (const t of open) await recalculateReminders(tx, t.id, actor);
      return rule;
    },
    { timeout: 60_000 },
  );
}

// ─────────────── Delivery (worker) ───────────────

const REMINDER_AUTOMATION = "automation.tender.deadline_reminders";
/** A reminder that is more than this late (worker down, switch off at due time) is skipped, never sent late in bulk. */
export const STALE_REMINDER_MS = 6 * 60 * 60_000;

/**
 * Worker step: turn due reminders into outbound messages (outbox), in one transaction per reminder.
 * The automation gate is checked at due time; reminders that fall due while it is closed are SKIPPED, so turning the
 * switch back on never replays a backlog silently.
 */
export async function dispatchDueReminders(now = new Date()) {
  const due = await db.tdrReminder.findMany({ where: { status: "SCHEDULED", dueAt: { lte: now } }, include: { tender: { include: { opportunity: true } } }, orderBy: { dueAt: "asc" }, take: 200 });
  if (!due.length) return { queued: 0, skipped: 0, failed: 0 };
  const gate = await checkAutomationGate(REMINDER_AUTOMATION);
  const users = await getUsersBasic([...new Set(due.map((r) => r.recipientUserId))]);
  const actor = automationActor(REMINDER_AUTOMATION, automationVersion(REMINDER_AUTOMATION));
  let queued = 0, skipped = 0, failed = 0;
  for (const r of due) {
    const u = users.find((x) => x.id === r.recipientUserId);
    const skip = !gate.allowed ? `Not sent: ${gate.reason}` : now.getTime() - r.dueAt.getTime() > STALE_REMINDER_MS ? "Not sent: more than 6 hours late (worker was not running at the due time)." : !SUBMISSION_ACTIVE.includes(r.tender.status) ? `Tender ${r.tender.status.toLowerCase()}` : null;
    const to = r.channel === "SMS" ? u?.phone : u?.email;
    await db.$transaction(async (tx) => {
      const fresh = await tx.tdrReminder.updateMany({ where: { id: r.id, status: "SCHEDULED" }, data: { lastAttemptAt: now } });
      if (!fresh.count) return;
      if (skip) {
        await tx.tdrReminder.update({ where: { id: r.id }, data: { status: "SKIPPED", statusReason: skip } });
        skipped++;
        return;
      }
      if (!u || u.status !== "ACTIVE" || !to) {
        await tx.tdrReminder.update({ where: { id: r.id }, data: { status: "FAILED", statusReason: !u || u.status !== "ACTIVE" ? "Recipient is no longer active." : `Recipient has no ${r.channel === "SMS" ? "mobile number" : "email address"}.` } });
        failed++;
        return;
      }
      const local = formatInZone(r.tender.closingAt, r.tender.closingTimezone);
      const what = r.kind === "SITE_VISIT" ? `Site visit: ${r.tender.siteVisitAt ? formatInZone(r.tender.siteVisitAt, r.tender.closingTimezone) : "see LUMIA"}` : `Closing: ${local} (${r.tender.closingTimezone})`;
      const { message } = await queueMessage(tx, {
        idempotencyKey: `tdr-reminder:${r.id}`, correlationId: actor.correlationId, channel: r.channel === "SMS" ? "SMS" : "EMAIL", automationKey: REMINDER_AUTOMATION, toUserId: u.id, toAddress: to,
        subject: `Tender reminder: ${r.tender.code} ${r.tender.opportunity.projectName}`,
        body: `Reminder for ${u.name}: ${r.tender.code} — ${r.tender.opportunity.projectName}. ${what}. Open LUMIA for details.`,
        source: { module: "tender", type: "TdrReminder", id: r.id },
      });
      await tx.tdrReminder.update({ where: { id: r.id }, data: { status: "QUEUED", providerRef: message.id, attempts: { increment: 1 } } });
      queued++;
    });
  }
  if (queued || skipped || failed) await recordAudit(db, actor, { module: "tender", action: "reminders.dispatch", entityType: "TdrReminder", after: { queued, skipped, failed }, result: "SUCCESS" });
  return { queued, skipped, failed };
}

/** Mirror of the outbound message state (called by the integration layer after sending / reconciliation). */
export async function recordReminderDelivery(reminderId: string, status: "SENT" | "FAILED" | "UNCERTAIN" | "QUEUED" | "SKIPPED", detail?: string | null) {
  await db.tdrReminder.updateMany({ where: { id: reminderId, status: { in: ["QUEUED", "UNCERTAIN", "FAILED"] } }, data: { status, statusReason: detail?.slice(0, 500) ?? null } });
}
