import type { AuditResult, Prisma } from "@prisma/client";
import { db, type DbOrTx, type Tx } from "@/lib/db";
import { redactSecrets, sha256Hex, stableStringify } from "@/lib/crypto";
import type { Actor } from "../context";

export interface AuditEntry {
  module: string;
  action: string;
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  approval?: unknown;
  result: AuditResult;
}

const GENESIS = "0".repeat(64);
const AUDIT_LOCK_KEY = 7_311_947; // arbitrary constant for pg_advisory_xact_lock

function toJson(v: unknown): Prisma.InputJsonValue | undefined {
  if (v === undefined || v === null) return undefined;
  // Normalize Decimal/Date/BigInt into JSON-safe values and strip secrets.
  return redactSecrets(JSON.parse(JSON.stringify(v, (_k, val) => (typeof val === "bigint" ? val.toString() : val)))) as Prisma.InputJsonValue;
}

function hashPayload(row: {
  occurredAt: Date;
  actorUserId: string | null;
  actorRole: string | null;
  actorType: string;
  module: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  approval: unknown;
  result: string;
  correlationId: string;
  automationKey: string | null;
  automationVersion: string | null;
}) {
  return stableStringify({ ...row, occurredAt: row.occurredAt.toISOString(), before: row.before ?? null, after: row.after ?? null, approval: row.approval ?? null });
}

async function insert(tx: Tx, actor: Actor, e: AuditEntry) {
  // Serialize writers so the hash chain is linear.
  await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${AUDIT_LOCK_KEY})`);
  const last = await tx.auditLog.findFirst({ orderBy: { id: "desc" }, select: { hash: true } });
  const prevHash = last?.hash ?? GENESIS;
  const occurredAt = new Date();
  const base = {
    occurredAt,
    actorUserId: actor.userId,
    actorRole: String(actor.role),
    actorType: actor.type,
    module: e.module,
    action: e.action,
    entityType: e.entityType ?? null,
    entityId: e.entityId ?? null,
    before: toJson(e.before) ?? null,
    after: toJson(e.after) ?? null,
    reason: e.reason ?? null,
    approval: toJson(e.approval) ?? null,
    result: e.result,
    correlationId: actor.correlationId,
    automationKey: actor.automationKey ?? null,
    automationVersion: actor.automationVersion ?? null,
  };
  const hash = sha256Hex(prevHash + hashPayload(base));
  return tx.auditLog.create({
    data: {
      ...base,
      before: base.before ?? undefined,
      after: base.after ?? undefined,
      approval: base.approval ?? undefined,
      actorName: actor.name,
      ip: actor.ip ?? null,
      prevHash,
      hash,
    },
  });
}

/**
 * Record an audit entry. Pass the transaction (`tx`) of the business change so the audit row
 * commits atomically with it. Passing the root client writes in its own transaction (used for DENIED/FAILURE).
 */
export async function recordAudit(client: DbOrTx, actor: Actor, entry: AuditEntry) {
  if ("$transaction" in client) {
    return (client as typeof db).$transaction((tx) => insert(tx, actor, entry));
  }
  return insert(client as Tx, actor, entry);
}

/** Verify the full hash chain. Returns the first broken row id, if any. */
export async function verifyAuditChain(client: DbOrTx = db): Promise<{ ok: boolean; checked: number; brokenAt?: string }> {
  let prev = GENESIS;
  let cursor: bigint | undefined;
  let checked = 0;
  for (;;) {
    const rows = await client.auditLog.findMany({ orderBy: { id: "asc" }, take: 1000, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    if (rows.length === 0) break;
    for (const r of rows) {
      const expected = sha256Hex(
        prev +
          hashPayload({
            occurredAt: r.occurredAt,
            actorUserId: r.actorUserId,
            actorRole: r.actorRole,
            actorType: r.actorType,
            module: r.module,
            action: r.action,
            entityType: r.entityType,
            entityId: r.entityId,
            before: r.before,
            after: r.after,
            reason: r.reason,
            approval: r.approval,
            result: r.result,
            correlationId: r.correlationId,
            automationKey: r.automationKey,
            automationVersion: r.automationVersion,
          }),
      );
      if (r.prevHash !== prev || r.hash !== expected) return { ok: false, checked, brokenAt: r.id.toString() };
      prev = r.hash;
      checked++;
    }
    cursor = rows[rows.length - 1].id;
  }
  return { ok: true, checked };
}

export interface AuditQuery {
  q?: string;
  module?: string;
  action?: string;
  actorUserId?: string;
  entityId?: string;
  correlationId?: string;
  result?: AuditResult;
  from?: Date;
  to?: Date;
  take?: number;
  skip?: number;
}

export function buildAuditWhere(q: AuditQuery): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {};
  if (q.module) where.module = q.module;
  if (q.action) where.action = { contains: q.action, mode: "insensitive" };
  if (q.actorUserId) where.actorUserId = q.actorUserId;
  if (q.entityId) where.entityId = q.entityId;
  if (q.correlationId) where.correlationId = q.correlationId;
  if (q.result) where.result = q.result;
  if (q.from || q.to) where.occurredAt = { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) };
  if (q.q) {
    where.OR = [
      { action: { contains: q.q, mode: "insensitive" } },
      { actorName: { contains: q.q, mode: "insensitive" } },
      { entityType: { contains: q.q, mode: "insensitive" } },
      { entityId: { contains: q.q, mode: "insensitive" } },
      { reason: { contains: q.q, mode: "insensitive" } },
      { correlationId: { contains: q.q } },
    ];
  }
  return where;
}

export async function searchAudit(q: AuditQuery, client: DbOrTx = db) {
  const where = buildAuditWhere(q);
  const [rows, total] = await Promise.all([
    client.auditLog.findMany({ where, orderBy: { id: "desc" }, take: Math.min(q.take ?? 50, 500), skip: q.skip ?? 0 }),
    client.auditLog.count({ where }),
  ]);
  return { rows, total };
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = typeof v === "string" ? v : JSON.stringify(v);
  // Neutralize spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export async function exportAuditCsv(q: AuditQuery, client: DbOrTx = db): Promise<string> {
  const rows = await client.auditLog.findMany({ where: buildAuditWhere(q), orderBy: { id: "asc" }, take: 50_000 });
  const header = ["id", "occurredAt", "actorName", "actorRole", "actorType", "module", "action", "entityType", "entityId", "result", "reason", "before", "after", "approval", "correlationId", "automationKey", "automationVersion", "hash"];
  const lines = rows.map((r) =>
    [r.id.toString(), r.occurredAt.toISOString(), r.actorName, r.actorRole, r.actorType, r.module, r.action, r.entityType, r.entityId, r.result, r.reason, r.before, r.after, r.approval, r.correlationId, r.automationKey, r.automationVersion, r.hash]
      .map(csvCell)
      .join(","),
  );
  return [header.join(","), ...lines].join("\n");
}
