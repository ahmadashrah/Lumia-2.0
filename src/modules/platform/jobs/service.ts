import type { IntegrationJob, Prisma } from "@prisma/client";
import { db, type DbOrTx, type Tx } from "@/lib/db";
import { AppError, isAppError, notFound, rule } from "@/lib/errors";
import { automationActor, type Actor } from "../context";
import { recordAudit } from "../audit/service";
import { checkAutomationGate } from "../switches/service";
import { requirePermission } from "../permissions/check";
import { automationVersion } from "../automations/register";

/**
 * Persistent integration jobs (transactional outbox).
 * - `enqueueJob` is called inside the business transaction; the idempotency key makes duplicate events harmless.
 * - Automated jobs re-check their automation gate before every run; a closed gate SUSPENDS the job. Suspended jobs are
 *   never replayed automatically — an authorized user resumes them (spec §8).
 * - Handlers (registered by the integration layer) call module interfaces whose receivers are idempotent.
 */

export interface JobContext {
  id: string;
  kind: string;
  payload: Prisma.JsonValue;
  correlationId: string;
  automationKey: string | null;
  requestedById: string | null;
  attempts: number;
}
export interface JobResult {
  ref?: string;
  label?: string;
  data?: Prisma.InputJsonValue;
}
export type JobOutcome = { status: "SUCCEEDED"; result: JobResult } | { status: "FAILED" | "SUSPENDED" | "CANCELLED" | "RETRYING"; error: string };
export interface JobHandler {
  run(job: JobContext, actor: Actor): Promise<JobResult>;
  /** Called after every state change so the owning module can mirror the status (e.g. a handover operation). */
  onOutcome?(job: JobContext, outcome: JobOutcome, actor: Actor): Promise<void>;
}

const HANDLERS = new Map<string, JobHandler>();
/** Handlers live in the integration layer; load them on first use in any process (web request, worker, tests). */
async function bootstrapHandlers() {
  const m = await import("@/modules/integration/handlers");
  m.registerIntegrationHandlers();
}
export function registerJobHandler(kind: string, handler: JobHandler) {
  HANDLERS.set(kind, handler);
}

/** Thrown by a handler when a prerequisite is not ready yet (e.g. the OPS project for a document transfer). Retried with backoff. */
export class RetryLater extends Error {}
/** Thrown by a handler for a permanent failure that retrying cannot fix. */
export class PermanentFailure extends Error {}

export interface EnqueueInput {
  kind: string;
  idempotencyKey: string;
  correlationId: string;
  /** automation switch key, or null for a manual execution requested by `requestedById` */
  automationKey: string | null;
  requestedById?: string | null;
  payload: Prisma.InputJsonValue;
  source: { module: string; type: string; id: string };
  maxAttempts?: number;
}

export async function enqueueJob(tx: Tx, input: EnqueueInput): Promise<{ job: IntegrationJob; created: boolean }> {
  const existing = await tx.integrationJob.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) return { job: existing, created: false };
  const job = await tx.integrationJob.create({
    data: {
      kind: input.kind,
      idempotencyKey: input.idempotencyKey,
      correlationId: input.correlationId,
      automationKey: input.automationKey,
      automationVersion: input.automationKey ? automationVersion(input.automationKey) : null,
      requestedById: input.requestedById ?? null,
      payload: input.payload,
      maxAttempts: input.maxAttempts ?? (input.automationKey ? 5 : 1),
      sourceModule: input.source.module,
      sourceType: input.source.type,
      sourceId: input.source.id,
      events: { create: { event: "CREATED", message: input.automationKey ? `Automation ${input.automationKey}` : "Manual execution", actorUserId: input.requestedById ?? null } },
    },
  });
  return { job, created: true };
}

function ctxOf(j: IntegrationJob): JobContext {
  return { id: j.id, kind: j.kind, payload: j.payload, correlationId: j.correlationId, automationKey: j.automationKey, requestedById: j.requestedById, attempts: j.attempts };
}

function actorFor(j: IntegrationJob): Actor {
  if (j.automationKey) return automationActor(j.automationKey, j.automationVersion ?? automationVersion(j.automationKey), j.correlationId);
  return { userId: j.requestedById, name: "integration (manual request)", role: "SYSTEM", type: "SYSTEM", permissions: new Set(), correlationId: j.correlationId };
}

const backoffMs = (attempt: number) => Math.min(60 * 60_000, 60_000 * 2 ** Math.max(0, attempt - 1));

async function notify(j: IntegrationJob, outcome: JobOutcome) {
  const h = HANDLERS.get(j.kind);
  if (!h?.onOutcome) return;
  try {
    await h.onOutcome(ctxOf(j), outcome, actorFor(j));
  } catch (e) {
    // Mirroring must never break the job state machine; the job record remains authoritative.
    await db.integrationJobEvent.create({ data: { jobId: j.id, event: "MIRROR_FAILED", message: String((e as Error).message).slice(0, 500) } });
  }
}

const suspendCodes = new Set(["SWITCH_DISABLED", "MODULE_DISABLED"]);

/** Runs one job if it is PENDING (atomic claim). Safe to call concurrently: only one caller wins the claim. */
export async function runJob(jobId: string, now = new Date()): Promise<IntegrationJob | null> {
  const claimed = await db.integrationJob.updateMany({ where: { id: jobId, status: "PENDING" }, data: { status: "RUNNING", lockedAt: now, attempts: { increment: 1 } } });
  if (claimed.count === 0) return null;
  let job = await db.integrationJob.findUniqueOrThrow({ where: { id: jobId } });
  const actor = actorFor(job);
  if (!HANDLERS.has(job.kind)) await bootstrapHandlers();
  const handler = HANDLERS.get(job.kind);

  const finish = async (data: Prisma.IntegrationJobUpdateInput, event: string, message: string | null, outcome: JobOutcome) => {
    job = await db.integrationJob.update({ where: { id: jobId }, data: { ...data, lockedAt: null, events: { create: { event, message: message?.slice(0, 2000) ?? null } } } });
    await notify(job, outcome);
    return job;
  };

  if (job.automationKey) {
    const gate = await checkAutomationGate(job.automationKey);
    if (!gate.allowed) return finish({ status: "SUSPENDED", suspendedReason: gate.reason, attempts: { decrement: 1 } }, "SUSPENDED", gate.reason ?? null, { status: "SUSPENDED", error: gate.reason ?? "Suspended" });
  }
  if (!handler) return finish({ status: "FAILED", lastError: `No handler registered for ${job.kind}`, finishedAt: now }, "FAILED", `No handler for ${job.kind}`, { status: "FAILED", error: "No handler" });

  await db.integrationJobEvent.create({ data: { jobId, event: "STARTED", message: `Attempt ${job.attempts} of ${job.maxAttempts}` } });
  try {
    const result = await handler.run(ctxOf(job), actor);
    const r = await finish({ status: "SUCCEEDED", result: (result as Prisma.InputJsonValue) ?? undefined, lastError: null, suspendedReason: null, finishedAt: new Date() }, "SUCCEEDED", result.label ?? null, { status: "SUCCEEDED", result });
    await recordAudit(db, actor, { module: "platform", action: "job.succeeded", entityType: "IntegrationJob", entityId: jobId, after: { kind: job.kind, result }, result: "SUCCESS" });
    return r;
  } catch (e) {
    const msg = isAppError(e) || e instanceof RetryLater || e instanceof PermanentFailure ? (e as Error).message : "Unexpected error while executing the job.";
    if (!isAppError(e) && !(e instanceof RetryLater) && !(e instanceof PermanentFailure)) console.error(`[job ${jobId}]`, (e as Error).message);
    if (isAppError(e) && suspendCodes.has(e.code)) {
      return finish({ status: "SUSPENDED", suspendedReason: msg, attempts: { decrement: 1 } }, "SUSPENDED", msg, { status: "SUSPENDED", error: msg });
    }
    const permanent = e instanceof PermanentFailure || (isAppError(e) && ["VALIDATION", "BUSINESS_RULE", "CONFLICT", "NOT_FOUND", "FORBIDDEN"].includes(e.code));
    if (!permanent && job.attempts < job.maxAttempts) {
      const next = new Date(Date.now() + backoffMs(job.attempts));
      return finish({ status: "PENDING", lastError: msg, nextRunAt: next }, "RETRY_SCHEDULED", `${msg} — retry at ${next.toISOString()}`, { status: "RETRYING", error: msg });
    }
    const r = await finish({ status: "FAILED", lastError: msg, finishedAt: new Date() }, "FAILED", msg, { status: "FAILED", error: msg });
    await recordAudit(db, actor, { module: "platform", action: "job.failed", entityType: "IntegrationJob", entityId: jobId, after: { kind: job.kind, error: msg }, result: "FAILURE" });
    return r;
  }
}

/** Worker step: recover jobs interrupted mid-run (receivers are idempotent, so re-running is safe), then run due jobs. */
export async function runDueJobs(limit = 25, now = new Date()) {
  const stale = await db.integrationJob.findMany({ where: { status: "RUNNING", lockedAt: { lt: new Date(now.getTime() - 10 * 60_000) } }, select: { id: true } });
  for (const s of stale) {
    await db.integrationJob.update({ where: { id: s.id }, data: { status: "PENDING", lockedAt: null, events: { create: { event: "RECOVERED", message: "Interrupted while running (worker restart); re-queued. The receiver is idempotent." } } } });
  }
  const due = await db.integrationJob.findMany({ where: { status: "PENDING", nextRunAt: { lte: now } }, orderBy: { nextRunAt: "asc" }, take: limit, select: { id: true } });
  const out: IntegrationJob[] = [];
  for (const d of due) {
    const r = await runJob(d.id, now);
    if (r) out.push(r);
  }
  return out;
}

async function guard(actor: Actor, action: string, id?: string) {
  await requirePermission(actor, "platform.jobs.manage", { module: "platform", action, entityType: "IntegrationJob", entityId: id });
}

async function transition(actor: Actor, jobId: string, from: string[], data: Prisma.IntegrationJobUpdateInput, event: string, reason: string | null, action: string) {
  return db.$transaction(async (tx) => {
    const j = await tx.integrationJob.findUnique({ where: { id: jobId } });
    if (!j) throw notFound("Job");
    if (!from.includes(j.status)) throw rule(`This job is ${j.status.toLowerCase()}; it cannot be ${event.toLowerCase()}.`);
    const u = await tx.integrationJob.update({ where: { id: jobId }, data: { ...data, events: { create: { event, message: reason, actorUserId: actor.userId } } } });
    await recordAudit(tx, actor, { module: "platform", action, entityType: "IntegrationJob", entityId: jobId, before: { status: j.status }, after: { status: u.status }, reason, result: "SUCCESS" });
    return u;
  });
}

/** Resume a SUSPENDED job (explicit human decision; the gate is re-checked at run time) and run it now. */
export async function resumeJob(actor: Actor, jobId: string, reason?: string) {
  await guard(actor, "job.resume", jobId);
  await transition(actor, jobId, ["SUSPENDED"], { status: "PENDING", nextRunAt: new Date(), suspendedReason: null }, "RESUMED", reason?.trim() || null, "job.resume");
  return runJob(jobId);
}

/** Retry a FAILED job once more (bounded: one additional attempt per request) and run it now. */
export async function retryJob(actor: Actor, jobId: string, reason?: string) {
  await guard(actor, "job.retry", jobId);
  const j = await db.integrationJob.findUnique({ where: { id: jobId } });
  if (!j) throw notFound("Job");
  await transition(actor, jobId, ["FAILED"], { status: "PENDING", nextRunAt: new Date(), maxAttempts: j.attempts + 1, finishedAt: null }, "RETRY_REQUESTED", reason?.trim() || null, "job.retry");
  return runJob(jobId);
}

export async function cancelJob(actor: Actor, jobId: string, reason: string) {
  await guard(actor, "job.cancel", jobId);
  if (!reason?.trim() || reason.trim().length < 3) throw new AppError("VALIDATION", "A reason is required.", { reason: "A reason is required." });
  const j = await transition(actor, jobId, ["PENDING", "FAILED", "SUSPENDED"], { status: "CANCELLED", finishedAt: new Date() }, "CANCELLED", reason.trim(), "job.cancel");
  await notify(j, { status: "CANCELLED", error: reason.trim() });
  return j;
}

/** Cancel jobs belonging to a business record inside the caller's transaction (e.g. a cancelled award). */
export async function cancelJobsForSource(tx: Tx, sourceType: string, sourceId: string, reason: string, actorUserId: string | null) {
  const jobs = await tx.integrationJob.findMany({ where: { sourceType, sourceId, status: { in: ["PENDING", "FAILED", "SUSPENDED"] } } });
  for (const j of jobs) await tx.integrationJob.update({ where: { id: j.id }, data: { status: "CANCELLED", finishedAt: new Date(), events: { create: { event: "CANCELLED", message: reason, actorUserId } } } });
  return jobs.length;
}

export async function listJobs(actor: Actor, filter: { status?: string; kind?: string; automationKey?: string } = {}) {
  await guard(actor, "job.list");
  return db.integrationJob.findMany({
    where: { ...(filter.status && filter.status !== "ALL" ? { status: filter.status as IntegrationJob["status"] } : {}), ...(filter.kind ? { kind: filter.kind } : {}), ...(filter.automationKey ? { automationKey: filter.automationKey } : {}) },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
}

export async function getJob(actor: Actor, jobId: string) {
  await guard(actor, "job.view", jobId);
  const j = await db.integrationJob.findUnique({ where: { id: jobId }, include: { events: { orderBy: { at: "asc" } } } });
  if (!j) throw notFound("Job");
  return j;
}

export async function jobStatusCounts(client: DbOrTx = db) {
  const rows = await client.integrationJob.groupBy({ by: ["status"], _count: { _all: true } });
  return Object.fromEntries(rows.map((r) => [r.status, r._count._all])) as Partial<Record<IntegrationJob["status"], number>>;
}

/** Execution history per automation key (register page). */
export async function automationHistory(automationKey: string, take = 20) {
  return db.integrationJob.findMany({ where: { automationKey }, orderBy: { createdAt: "desc" }, take, select: { id: true, kind: true, status: true, createdAt: true, finishedAt: true, lastError: true, sourceType: true, sourceId: true } });
}
