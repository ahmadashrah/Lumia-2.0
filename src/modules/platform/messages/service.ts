import type { OutboundMessage, Prisma } from "@prisma/client";
import { db, type Tx } from "@/lib/db";
import { AppError, notFound, rule } from "@/lib/errors";
import type { Actor } from "../context";
import { recordAudit } from "../audit/service";
import { assertIntegrationEnabled, checkAutomationGate, isSwitchOn } from "../switches/service";
import { requirePermission } from "../permissions/check";
import { sendVia, type OutAttachment } from "../providers/adapters";
import { readFileBytes } from "../files/service";
import { activeProvider, toConfig } from "../providers/service";

/**
 * Outbound internal email/SMS.
 * QUEUED → SENDING → SENT | (REJECTED & retryable → QUEUED with backoff, bounded) | FAILED | UNCERTAIN.
 * UNCERTAIN means the provider may have received the message: it is NEVER resent automatically; an authorized user
 * reconciles it (confirm delivered, or confirm not delivered → requeue). Messages created by an automation re-check its
 * gate before sending; a closed gate SUSPENDS them (no silent replay after reactivation).
 */

export interface QueueInput {
  idempotencyKey: string;
  correlationId: string;
  channel: "EMAIL" | "SMS";
  automationKey: string | null;
  /** Integration switch that must still be ON at every send attempt (manual sends to external parties). */
  integrationKey?: string | null;
  toUserId?: string | null;
  toAddress: string;
  subject?: string | null;
  body: string;
  attachments?: Array<{ fileId: string; filename: string; mimeType: string }>;
  source: { module: string; type: string; id: string };
}

export async function queueMessage(tx: Tx, m: QueueInput): Promise<{ message: OutboundMessage; created: boolean }> {
  const existing = await tx.outboundMessage.findUnique({ where: { idempotencyKey: m.idempotencyKey } });
  if (existing) return { message: existing, created: false };
  const message = await tx.outboundMessage.create({
    data: {
      idempotencyKey: m.idempotencyKey, correlationId: m.correlationId, channel: m.channel, automationKey: m.automationKey, integrationKey: m.integrationKey ?? null, toUserId: m.toUserId ?? null,
      toAddress: m.toAddress, subject: m.subject ?? null, body: m.body.slice(0, 20000), attachments: m.attachments?.length ? m.attachments : undefined, sourceModule: m.source.module, sourceType: m.source.type, sourceId: m.source.id,
    },
  });
  return { message, created: true };
}

export type MessageChange = Pick<OutboundMessage, "id" | "status" | "sourceType" | "sourceId" | "lastError" | "providerMessageId">;
const change = (m: OutboundMessage): MessageChange => ({ id: m.id, status: m.status, sourceType: m.sourceType, sourceId: m.sourceId, lastError: m.lastError, providerMessageId: m.providerMessageId });

const backoffMs = (n: number) => Math.min(30 * 60_000, 2 * 60_000 * 2 ** Math.max(0, n - 1));

/** Sends one QUEUED message (atomic claim). Returns null when another worker claimed it. */
export async function sendMessage(id: string, now = new Date()): Promise<MessageChange | null> {
  const claimed = await db.outboundMessage.updateMany({ where: { id, status: "QUEUED" }, data: { status: "SENDING", lockedAt: now, attempts: { increment: 1 } } });
  if (claimed.count === 0) return null;
  const m = await db.outboundMessage.findUniqueOrThrow({ where: { id } });
  const upd = async (data: Prisma.OutboundMessageUpdateInput) => change(await db.outboundMessage.update({ where: { id }, data: { ...data, lockedAt: null } }));

  if (m.automationKey) {
    const gate = await checkAutomationGate(m.automationKey);
    if (!gate.allowed) return upd({ status: "SUSPENDED", lastError: gate.reason ?? "Automation gate closed", attempts: { decrement: 1 } });
  }
  if (m.integrationKey) {
    try {
      await assertIntegrationEnabled(m.integrationKey);
    } catch (e) {
      return upd({ status: "SUSPENDED", lastError: (e as Error).message, attempts: { decrement: 1 } });
    }
    if (await isSwitchOn("global.automation_shutdown")) {
      // Manual external sends are not automations, but a queued retry is: honour the emergency stop.
      if (m.attempts > 1) return upd({ status: "SUSPENDED", lastError: "Global emergency automation shutdown is active.", attempts: { decrement: 1 } });
    }
  }
  const provider = await activeProvider(m.channel as "EMAIL" | "SMS");
  if (!provider) return upd({ status: "FAILED", lastError: `No active ${m.channel.toLowerCase()} provider is configured.` });

  let attachments: OutAttachment[] | undefined;
  try {
    const list = (m.attachments ?? []) as Array<{ fileId: string; filename: string; mimeType: string }>;
    attachments = await Promise.all(list.map(async (a) => ({ filename: a.filename, contentType: a.mimeType, content: (await readFileBytes(a.fileId)).bytes })));
  } catch (e) {
    return upd({ status: "FAILED", lastError: `An attachment could not be read: ${(e as Error).message}`.slice(0, 300) });
  }
  const r = await sendVia(toConfig(provider), { channel: m.channel as "EMAIL" | "SMS", to: m.toAddress, subject: m.subject, body: m.body, idempotencyKey: m.idempotencyKey, attachments });
  const base = { providerId: provider.id, providerKind: r.effectiveKind };
  if (r.outcome === "SENT") return upd({ ...base, status: "SENT", sentAt: new Date(), providerMessageId: r.providerMessageId, lastError: null });
  if (r.outcome === "UNCERTAIN") return upd({ ...base, status: "UNCERTAIN", lastError: r.error });
  if (r.retryable && m.attempts < m.maxAttempts) return upd({ ...base, status: "QUEUED", lastError: r.error, nextAttemptAt: new Date(Date.now() + backoffMs(m.attempts)) });
  return upd({ ...base, status: "FAILED", lastError: r.error });
}

/** Worker step. Messages left in SENDING by an interrupted worker may or may not have gone out → UNCERTAIN (never resent blindly). */
export async function sendDueMessages(limit = 50, now = new Date()) {
  const out: MessageChange[] = [];
  const stale = await db.outboundMessage.findMany({ where: { status: "SENDING", lockedAt: { lt: new Date(now.getTime() - 10 * 60_000) } } });
  for (const s of stale) out.push(change(await db.outboundMessage.update({ where: { id: s.id }, data: { status: "UNCERTAIN", lockedAt: null, lastError: "Interrupted while sending (worker restart); delivery unknown — reconcile before resending." } })));
  const due = await db.outboundMessage.findMany({ where: { status: "QUEUED", nextAttemptAt: { lte: now } }, orderBy: { nextAttemptAt: "asc" }, take: limit, select: { id: true } });
  for (const d of due) {
    const r = await sendMessage(d.id, now);
    if (r) out.push(r);
  }
  return out;
}

export type Reconciliation = "DELIVERED" | "NOT_DELIVERED" | "RESUME" | "RETRY" | "CANCEL";
const ALLOWED: Record<Reconciliation, OutboundMessage["status"][]> = {
  DELIVERED: ["UNCERTAIN"],
  NOT_DELIVERED: ["UNCERTAIN"],
  RESUME: ["SUSPENDED"],
  RETRY: ["FAILED"],
  CANCEL: ["QUEUED", "UNCERTAIN", "SUSPENDED", "FAILED"],
};

/** Human reconciliation / recovery. Confirming "not delivered" or retrying requeues exactly one more attempt. */
export async function reconcileMessage(actor: Actor, id: string, resolution: Reconciliation, note: string) {
  await requirePermission(actor, "platform.jobs.manage", { module: "platform", action: "message.reconcile", entityType: "OutboundMessage", entityId: id });
  const n = note?.trim() ?? "";
  if (n.length < 3) throw new AppError("VALIDATION", "Record how this was verified (e.g. checked the provider's log).", { reason: "A note is required." });
  return db.$transaction(async (tx) => {
    const m = await tx.outboundMessage.findUnique({ where: { id } });
    if (!m) throw notFound("Message");
    if (!ALLOWED[resolution].includes(m.status)) throw rule(`This message is ${m.status.toLowerCase()}; that action is not available.`);
    const data: Prisma.OutboundMessageUpdateInput =
      resolution === "DELIVERED" ? { status: "SENT", sentAt: m.sentAt ?? new Date() }
      : resolution === "CANCEL" ? { status: "CANCELLED" }
      : { status: "QUEUED", nextAttemptAt: new Date(), maxAttempts: m.attempts + 1 };
    const u = await tx.outboundMessage.update({ where: { id }, data: { ...data, reconciledById: actor.userId, reconciledAt: new Date(), reconcileNote: n } });
    await recordAudit(tx, actor, { module: "platform", action: `message.${resolution.toLowerCase()}`, entityType: "OutboundMessage", entityId: id, before: { status: m.status }, after: { status: u.status }, reason: n, result: "SUCCESS" });
    return change(u);
  });
}

export async function listMessages(actor: Actor, filter: { status?: string } = {}) {
  await requirePermission(actor, "platform.jobs.manage", { module: "platform", action: "message.list" });
  return db.outboundMessage.findMany({ where: filter.status && filter.status !== "ALL" ? { status: filter.status as OutboundMessage["status"] } : {}, orderBy: { createdAt: "desc" }, take: 300 });
}

export async function messageStatusCounts() {
  const rows = await db.outboundMessage.groupBy({ by: ["status"], _count: { _all: true } });
  return Object.fromEntries(rows.map((r) => [r.status, r._count._all])) as Partial<Record<OutboundMessage["status"], number>>;
}

export async function messagesForSource(sourceType: string, sourceId: string) {
  return db.outboundMessage.findMany({ where: { sourceType, sourceId }, orderBy: { createdAt: "asc" } });
}
