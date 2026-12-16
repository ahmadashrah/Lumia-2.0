import { z } from "zod";
import { db } from "@/lib/db";
import { conflict, notFound, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { msGuard } from "./materials-access";

/**
 * Approved supplier representatives (e.g. Sherwin-Williams reps). Only contacts configured here can receive a
 * drawdown request; LUMIA never invents or guesses a supplier address.
 */
const input = z.object({
  supplier: z.string().trim().min(2).max(120),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(200),
  phone: z.string().trim().max(40).optional().transform((s) => s || null),
  branch: z.string().trim().max(120).optional().transform((s) => s || null),
  notes: z.string().trim().max(1000).optional().transform((s) => s || null),
});
export type SupplierInput = z.input<typeof input>;

export async function listSupplierContacts(actor: Actor, opts: { includeArchived?: boolean } = {}) {
  await msGuard(actor, ["ops.suppliers.manage", "ops.drawdowns.manage", "ops.drawdowns.send"], "supplier.list");
  return db.opsSupplierContact.findMany({ where: opts.includeArchived ? {} : { archivedAt: null }, orderBy: [{ supplier: "asc" }, { name: "asc" }] });
}

export async function saveSupplierContact(actor: Actor, id: string | null, raw: SupplierInput) {
  await msGuard(actor, "ops.suppliers.manage", id ? "supplier.update" : "supplier.create");
  const d = input.parse(raw);
  return db.$transaction(async (tx) => {
    const clash = await tx.opsSupplierContact.findUnique({ where: { supplier_email: { supplier: d.supplier, email: d.email } } });
    if (clash && clash.id !== id) throw conflict("This email is already configured for this supplier.");
    if (id) {
      const before = await tx.opsSupplierContact.findUnique({ where: { id } });
      if (!before) throw notFound("Supplier contact");
      const after = await tx.opsSupplierContact.update({ where: { id }, data: d });
      await recordAudit(tx, actor, { module: "ops", action: "supplier.update", entityType: "OpsSupplierContact", entityId: id, before, after, result: "SUCCESS" });
      return after;
    }
    const c = await tx.opsSupplierContact.create({ data: { ...d, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "supplier.create", entityType: "OpsSupplierContact", entityId: c.id, after: c, result: "SUCCESS" });
    return c;
  });
}

export async function setSupplierContactArchived(actor: Actor, id: string, archived: boolean, reason: string) {
  await msGuard(actor, "ops.suppliers.manage", archived ? "supplier.archive" : "supplier.restore");
  if (!reason?.trim()) throw validation("A reason is required.");
  return db.$transaction(async (tx) => {
    const before = await tx.opsSupplierContact.findUnique({ where: { id } });
    if (!before) throw notFound("Supplier contact");
    const after = await tx.opsSupplierContact.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await recordAudit(tx, actor, { module: "ops", action: archived ? "supplier.archive" : "supplier.restore", entityType: "OpsSupplierContact", entityId: id, before, after, reason, result: "SUCCESS" });
    return after;
  });
}
