import { z } from "zod";
import { db } from "@/lib/db";
import { notFound } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { assertIntegrationEnabled } from "@/modules/platform/switches/service";
import { crmGuard } from "./access";
import { aliasIds } from "./interface";

const registrationInput = z.object({
  sourceKey: z.string().min(1),
  companyId: z.string().min(1),
  tenderId: z.string().min(1),
  tenderCode: z.string().min(1).max(40),
  projectName: z.string().min(1).max(200),
  companyReference: z.string().max(40).nullable(),
  awardedValue: z.string().regex(/^\d+(\.\d{1,2})?$/),
  currency: z.string().length(3),
  awardedAt: z.coerce.date(),
});

/** C → B: register approved award information on the client company (read-only in CRM). Idempotent by source key. */
export async function registerAward(actor: Actor, input: z.input<typeof registrationInput>) {
  await assertIntegrationEnabled("integration.c_b.award_registration");
  const d = registrationInput.parse(input);
  return db.$transaction(async (tx) => {
    const existing = await tx.crmAwardRegistration.findUnique({ where: { sourceKey: d.sourceKey } });
    if (existing) return { id: existing.id, companyId: existing.companyId, created: false };
    // Follow merges so the registration lands on the surviving company.
    let company = await tx.crmCompany.findUnique({ where: { id: d.companyId } });
    for (let i = 0; company?.mergedIntoId && i < 10; i++) company = await tx.crmCompany.findUnique({ where: { id: company.mergedIntoId } });
    if (!company) throw notFound("CRM company");
    const row = await tx.crmAwardRegistration.create({ data: { ...d, companyId: company.id } });
    await recordAudit(tx, actor, { module: "crm", action: "award.register", entityType: "CrmAwardRegistration", entityId: row.id, after: { companyId: company.id, tenderCode: d.tenderCode, companyReference: d.companyReference, awardedValue: d.awardedValue, currency: d.currency }, result: "SUCCESS" });
    return { id: row.id, companyId: company.id, created: true };
  });
}

export async function awardRegistrationsForCompany(actor: Actor, companyId: string) {
  await crmGuard(actor, "crm.read", "company.awards", { type: "CrmCompany", id: companyId });
  return db.crmAwardRegistration.findMany({ where: { companyId: { in: await aliasIds("COMPANY", companyId) } }, orderBy: { awardedAt: "desc" } });
}
