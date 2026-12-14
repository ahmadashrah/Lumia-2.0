import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "@/lib/db";
import { createTender, addClientContactFromTender } from "@/modules/tender/tenders";
import { createCompany } from "@/modules/crm/companies";
import { makeUser, resetSwitches, setSwitchRaw, uid, ceo } from "./helpers";

const utcLocal = (d: Date) => d.toISOString().slice(0, 16);

describe("Phase 8 — Tender → CRM: create the client estimator from the tender screen", () => {
  const tag = uid();
  let both: Awaited<ReturnType<typeof makeUser>>;
  let tenderOnly: Awaited<ReturnType<typeof makeUser>>;
  let tenderId: string;

  beforeAll(async () => {
    await resetSwitches();
    both = await makeUser("ESTIMATOR", ["tender.read", "tender.edit", "crm.read", "crm.edit"]);
    tenderOnly = await makeUser("ESTIMATOR", ["tender.read", "tender.edit", "crm.read"]);
    const company = await createCompany((await ceo()).actor, { legalName: `Contact GC ${tag}` });
    const t = await createTender(both.actor, { closingLocal: utcLocal(new Date(Date.now() + 9 * 86_400_000)), closingTimezone: "UTC", estimatorId: both.user.id, clientCompanyId: company.id, opportunity: { projectName: `Contact Tower ${tag}` } });
    tenderId = t.id;
  });
  afterAll(async () => {
    await resetSwitches();
  });

  const v = async () => (await db.tdrTender.findUniqueOrThrow({ where: { id: tenderId } })).version;

  it("requires the user's own CRM edit permission and the integration switch; creates and links the contact once", async () => {
    await expect(addClientContactFromTender(tenderOnly.actor, tenderId, await v(), { firstName: "Est", lastName: `Imator${tag}`, email: `est.${tag}@gc.example` })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await setSwitchRaw("integration.b_c.contact_create", false);
    await expect(addClientContactFromTender(both.actor, tenderId, await v(), { firstName: "Est", lastName: `Imator${tag}`, email: `est.${tag}@gc.example` })).rejects.toMatchObject({ code: "SWITCH_DISABLED" });
    await setSwitchRaw("integration.b_c.contact_create", true);
    await expect(addClientContactFromTender(both.actor, tenderId, await v(), { firstName: "Est", lastName: `Imator${tag}` })).rejects.toMatchObject({ code: "VALIDATION" });

    const c = await addClientContactFromTender(both.actor, tenderId, await v(), { firstName: "Est", lastName: `Imator${tag}`, position: "Senior estimator", email: `est.${tag}@gc.example` });
    const t = await db.tdrTender.findUniqueOrThrow({ where: { id: tenderId } });
    expect(t.clientContactId).toBe(c.id);
    const contact = await db.crmContact.findUniqueOrThrow({ where: { id: c.id } });
    expect(contact.currentCompanyId).toBe(t.clientCompanyId);
    expect(contact.roles).toContain("ESTIMATOR");
    expect(await db.auditLog.count({ where: { action: "contact.create_from_tender", entityId: c.id } })).toBe(1);

    // The same person again is a possible duplicate: refused without a reason.
    await expect(addClientContactFromTender(both.actor, tenderId, await v(), { firstName: "Est", lastName: `Imator${tag}`, email: `est.${tag}@gc.example` })).rejects.toMatchObject({ code: "CONFLICT" });
    // A stale tender version is refused before anything is created.
    const before = await db.crmContact.count();
    await expect(addClientContactFromTender(both.actor, tenderId, 0, { firstName: "Other", lastName: `Person${tag}`, phone: "+1 604 555 0199" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.crmContact.count()).toBe(before);
  });
});
