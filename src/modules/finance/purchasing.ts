import { z } from "zod";
import type { FinPoStatus, Prisma } from "@prisma/client";
import { db, type Tx } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import { add, dec, toDbAmount } from "@/lib/money";
import { normalizeText } from "@/lib/text";
import type { Actor } from "@/modules/platform/context";
import { can, isCeo, requireCeo } from "@/modules/platform/permissions/check";
import { recordAudit } from "@/modules/platform/audit/service";
import { getUsersBasic, usersWithPermission } from "@/modules/platform/users/service";
import { storeFile } from "@/modules/platform/files/service";
import { financeGuard } from "./access";
import { currency, money, nextNumber, optText, reqText, requireReason } from "./common";
import { COST_CATEGORIES } from "./calculations";

// ── Suppliers ──
export function normalizeSupplier(name: string) {
  return normalizeText(name).replace(/\b(ltd|limited|inc|incorporated|corp|corporation|llc|co|company)\b/g, "").replace(/\s+/g, " ").trim();
}

export async function findOrCreateSupplier(tx: Tx, actor: Actor, name: string) {
  const clean = name.trim();
  if (clean.length < 2) throw validation("Supplier name is required.", { supplier: "Enter the supplier name." });
  const normalizedName = normalizeSupplier(clean);
  const existing = await tx.finSupplier.findUnique({ where: { normalizedName } });
  if (existing) return existing;
  const s = await tx.finSupplier.create({ data: { name: clean, normalizedName, createdById: actor.userId! } });
  await recordAudit(tx, actor, { module: "finance", action: "supplier.create", entityType: "FinSupplier", entityId: s.id, after: s, result: "SUCCESS" });
  return s;
}

export async function searchSuppliers(actor: Actor, q: string) {
  await financeGuard(actor, "finance.read", "supplier.search");
  if (q.trim().length < 2) return [];
  return db.finSupplier.findMany({ where: { name: { contains: q.trim(), mode: "insensitive" } }, orderBy: { name: "asc" }, take: 15 });
}

// ── Approval limits (CEO only) ──
export async function listApprovalLimits(actor: Actor) {
  await financeGuard(actor, "finance.read", "approval_limit.list");
  const rows = await db.finApprovalLimit.findMany({ orderBy: [{ currency: "asc" }, { maxAmount: "desc" }] });
  const people = await getUsersBasic(rows.map((r) => r.userId));
  return rows.map((r) => ({ ...r, userName: people.find((p) => p.id === r.userId)?.name ?? "Unknown" }));
}

export async function setApprovalLimit(actor: Actor, input: { userId: string; currency: string; maxAmount: string | null }) {
  await requireCeo(actor, { module: "finance", action: "approval_limit.set" });
  const d = z.object({ userId: z.string().min(1, "Choose a user"), currency }).parse(input);
  const eligible = (await usersWithPermission("finance.po.approve")).some((u) => u.id === d.userId && u.role !== "CEO");
  if (!eligible) throw validation("The user must be active and hold the “Approve internal POs” permission.", { userId: "Not eligible" });
  return db.$transaction(async (tx) => {
    const before = await tx.finApprovalLimit.findUnique({ where: { userId_currency: { userId: d.userId, currency: d.currency } } });
    if (input.maxAmount === null || input.maxAmount === "") {
      if (before) await tx.finApprovalLimit.delete({ where: { id: before.id } });
      await recordAudit(tx, actor, { module: "finance", action: "approval_limit.remove", entityType: "FinApprovalLimit", entityId: `${d.userId}:${d.currency}`, before, result: "SUCCESS" });
      return null;
    }
    const max = money("Limit", { allowZero: false }).parse(input.maxAmount);
    const after = await tx.finApprovalLimit.upsert({ where: { userId_currency: { userId: d.userId, currency: d.currency } }, create: { userId: d.userId, currency: d.currency, maxAmount: toDbAmount(max), setById: actor.userId! }, update: { maxAmount: toDbAmount(max), setById: actor.userId! } });
    await recordAudit(tx, actor, { module: "finance", action: "approval_limit.set", entityType: "FinApprovalLimit", entityId: after.id, before, after, result: "SUCCESS" });
    return after;
  });
}

/** CEO approves anything; others need finance.po.approve and a configured limit ≥ PO total in the PO currency. */
export async function canApprovePo(actor: Actor, po: { total: Prisma.Decimal | string; currency: string; createdById: string }) {
  if (isCeo(actor)) return { ok: true as const };
  if (!can(actor, "finance.po.approve")) return { ok: false as const, reason: "You do not hold the “Approve internal POs” permission." };
  if (po.createdById === actor.userId) return { ok: false as const, reason: "You cannot approve a PO you created." };
  const limit = await db.finApprovalLimit.findUnique({ where: { userId_currency: { userId: actor.userId!, currency: po.currency } } });
  if (!limit) return { ok: false as const, reason: `No ${po.currency} approval limit is configured for you. Until the CEO configures limits, internal POs are approved by the CEO.` };
  if (dec(po.total).greaterThan(dec(limit.maxAmount))) return { ok: false as const, reason: `PO total exceeds your ${po.currency} approval limit.` };
  return { ok: true as const };
}

// ── Internal POs ──
export const internalPoInput = z.object({
  supplier: reqText(2, 200, "Supplier is required"),
  description: reqText(2, 2000, "Description is required"),
  category: z.enum(COST_CATEGORIES as [string, ...string[]]),
  subtotal: money("Subtotal", { allowZero: false }),
  tax: money("Tax"),
  responsibleUserId: optText(40),
});

export async function createInternalPo(actor: Actor, projectId: string, input: z.input<typeof internalPoInput>, file?: { bytes: Buffer; filename: string } | null) {
  await financeGuard(actor, "finance.edit", "po.create", { type: "FinProject", id: projectId });
  const p = await db.finProject.findUnique({ where: { id: projectId } });
  if (!p) throw notFound("Financial project");
  if (p.status === "CLOSED_OUT") throw rule("This project has been financially closed out.");
  const d = internalPoInput.parse(input);
  if (d.responsibleUserId && !(await getUsersBasic([d.responsibleUserId])).some((u) => u.status === "ACTIVE")) throw validation("Responsible employee must be an active user.", { responsibleUserId: "Not active" });
  const stored = file ? await storeFile(actor, { bytes: file.bytes, filename: file.filename, ownerModule: "finance" }) : null;
  return db.$transaction(async (tx) => {
    const supplier = await findOrCreateSupplier(tx, actor, d.supplier);
    const number = await nextNumber(tx, "PO");
    const po = await tx.finInternalPo.create({
      data: { number, projectId, supplierId: supplier.id, description: d.description, category: d.category as "MATERIALS", currency: p.currency, subtotal: toDbAmount(d.subtotal), tax: toDbAmount(d.tax), total: toDbAmount(add(d.subtotal, d.tax)), responsibleUserId: d.responsibleUserId, fileId: stored?.id ?? null, createdById: actor.userId! },
    });
    await recordAudit(tx, actor, { module: "finance", action: "po.create", entityType: "FinInternalPo", entityId: po.id, after: po, result: "SUCCESS" });
    return po;
  });
}

const PO_TRANSITIONS: Record<FinPoStatus, FinPoStatus[]> = {
  DRAFT: ["PENDING_APPROVAL", "CANCELLED"],
  PENDING_APPROVAL: ["APPROVED", "REJECTED", "DRAFT"],
  APPROVED: ["CLOSED", "CANCELLED"],
  REJECTED: ["DRAFT"],
  CANCELLED: [],
  CLOSED: [],
};

/** Status changes: submit, approve, reject, return to draft, close, cancel. */
export async function setPoStatus(actor: Actor, poId: string, to: FinPoStatus, reason?: string) {
  const po = await db.finInternalPo.findUnique({ where: { id: poId } });
  if (!po) throw notFound("Internal PO");
  await financeGuard(actor, to === "APPROVED" || to === "REJECTED" ? ["finance.po.approve"] : ["finance.edit"], `po.${to.toLowerCase()}`, { type: "FinInternalPo", id: poId });
  if (!PO_TRANSITIONS[po.status].includes(to)) throw rule(`A ${po.status.replace("_", " ").toLowerCase()} PO cannot be moved to ${to.replace("_", " ").toLowerCase()}.`);
  if (["REJECTED", "CANCELLED"].includes(to) || (to === "DRAFT" && po.status === "PENDING_APPROVAL")) requireReason(reason);
  if (to === "APPROVED") {
    const ok = await canApprovePo(actor, po);
    if (!ok.ok) throw rule(ok.reason);
  }
  if (to === "CANCELLED" && po.status === "APPROVED" && (await db.finExpenseEntry.count({ where: { internalPoId: poId } }))) throw rule("Expenses are already recorded against this PO. Close it instead of cancelling.");
  return db.$transaction(async (tx) => {
    const r = await tx.finInternalPo.updateMany({
      where: { id: poId, status: po.status },
      data: { status: to, statusReason: reason?.trim() || null, ...(to === "PENDING_APPROVAL" ? { submittedAt: new Date() } : {}), ...(["APPROVED", "REJECTED"].includes(to) ? { decidedById: actor.userId!, decidedAt: new Date() } : {}), version: { increment: 1 } },
    });
    if (!r.count) throw conflict("The PO changed meanwhile. Reload and try again.");
    await recordAudit(tx, actor, { module: "finance", action: `po.${to.toLowerCase()}`, entityType: "FinInternalPo", entityId: poId, before: { status: po.status }, after: { status: to, number: po.number, total: po.total.toString(), currency: po.currency }, reason, result: "SUCCESS" });
  });
}

export async function listInternalPos(actor: Actor, filter: { status?: string; projectId?: string } = {}) {
  await financeGuard(actor, "finance.read", "po.list");
  const rows = await db.finInternalPo.findMany({
    where: { ...(filter.status && filter.status !== "ALL" ? { status: filter.status as FinPoStatus } : {}), ...(filter.projectId ? { projectId: filter.projectId } : {}) },
    include: { project: { select: { id: true, name: true, jobNumber: true, companyReference: true } } },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  const [suppliers, spent] = await Promise.all([
    db.finSupplier.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.supplierId))] } } }),
    db.finExpenseEntry.groupBy({ by: ["internalPoId"], where: { internalPoId: { in: rows.map((r) => r.id) } }, _sum: { amount: true } }),
  ]);
  return rows.map((r) => ({ ...r, supplierName: suppliers.find((s) => s.id === r.supplierId)?.name ?? "Unknown", spent: spent.find((s) => s.internalPoId === r.id)?._sum.amount ?? null }));
}
