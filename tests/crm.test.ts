import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "@/lib/db";
import { createCompany, updateCompany, getCompany, listCompanies, setCompanyArchived, upsertAddress } from "@/modules/crm/companies";
import { createContact, changeEmployer, getContact, updateContact, listContacts } from "@/modules/crm/contacts";
import { addInteraction, uploadCrmDocument, linkDocument, unlinkDocument } from "@/modules/crm/records";
import { listDuplicateCandidates, mergeCompanies, mergeContacts, dismissDuplicate } from "@/modules/crm/merge";
import { getContactsBasic, crmSearch, createContactFromTender } from "@/modules/crm/interface";
import { projectsForContact } from "@/modules/crm/related";
import { createProject } from "@/modules/ops/projects";
import { addProjectContact, setProjectClient, projectClientInfo, removeProjectContact } from "@/modules/ops/contacts";
import { makeUser, resetSwitches, setSwitchRaw, uid } from "./helpers";

const EDIT = ["crm.read", "crm.edit"];
const rnd7 = () => String(Math.floor(1000000 + Math.random() * 8999999));
const P1 = rnd7(), P2 = rnd7(), P3 = rnd7(), P4 = rnd7();
const pdf = (s: string) => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);

describe("CRM — System B", () => {
  let editor: Awaited<ReturnType<typeof makeUser>>;
  let merger: Awaited<ReturnType<typeof makeUser>>;
  let reader: Awaited<ReturnType<typeof makeUser>>;
  let mgr: Awaited<ReturnType<typeof makeUser>>;
  const tag = uid();

  beforeAll(async () => {
    await resetSwitches();
    editor = await makeUser("C_AREA", EDIT);
    merger = await makeUser("MANAGER", [...EDIT, "crm.merge"]);
    reader = await makeUser("FINANCE", ["crm.read"]);
    mgr = await makeUser("MANAGER", ["ops.access", "ops.projects.manage"]);
  });
  afterAll(resetSwitches);

  it("deny by default: reader cannot create, field user cannot read", async () => {
    await expect(createCompany(reader.actor, { legalName: `Nope ${tag}` })).rejects.toThrow(/permission/);
    const field = await makeUser("FIELD", ["ops.field.use"]);
    await expect(listCompanies(field.actor)).rejects.toThrow(/permission/);
    expect(await db.auditLog.count({ where: { actorUserId: field.user.id, result: "DENIED", module: "crm" } })).toBe(1);
  });

  it("duplicate clients: detected by normalized name, phone and domain; creation needs a documented reason", async () => {
    const a = await createCompany(editor.actor, { legalName: `Northwind Builders ${tag} Ltd.`, phone: `+1 (604) ${P1.slice(0, 3)}-${P1.slice(3)}`, email: `pm@nw${tag}.example` });
    // Legal suffix/punctuation/case differences
    await expect(createCompany(editor.actor, { legalName: `NORTHWIND BUILDERS ${tag} INC` })).rejects.toMatchObject({ code: "CONFLICT", fieldErrors: { duplicateOverrideReason: expect.stringContaining("same name") } });
    // Same phone, different formatting
    await expect(createCompany(editor.actor, { legalName: `Other name ${tag}`, phone: `604.${P1.slice(0, 3)}.${P1.slice(3)}` })).rejects.toMatchObject({ code: "CONFLICT", fieldErrors: { duplicateOverrideReason: expect.stringContaining("same phone") } });
    // Same company email domain
    await expect(createCompany(editor.actor, { legalName: `Third ${tag}`, email: `ap@nw${tag}.example` })).rejects.toMatchObject({ code: "CONFLICT" });
    // Free mail domains are not evidence of the same company
    await createCompany(editor.actor, { legalName: `Gmail One ${tag}`, email: `x${tag}@gmail.com` });
    await createCompany(editor.actor, { legalName: `Gmail Two ${tag}`, email: `y${tag}@gmail.com` });
    // Documented override
    const b = await createCompany(editor.actor, { legalName: `Northwind Builders ${tag} Inc`, duplicateOverrideReason: "Separate legal entity in another province" });
    expect(b.id).not.toBe(a.id);
    const log = await db.auditLog.findFirst({ where: { entityId: b.id, action: "company.create" } });
    expect(log?.reason).toMatch(/Duplicate override/);
    const pairs = await listDuplicateCandidates(merger.actor, "COMPANY");
    expect(pairs.some((p) => [p.a.id, p.b.id].sort().join() === [a.id, b.id].sort().join())).toBe(true);
  });

  it("optimistic concurrency on company edits", async () => {
    const c = await createCompany(editor.actor, { legalName: `Concurrency Co ${tag}` });
    await updateCompany(editor.actor, c.id, 0, { legalName: `Concurrency Co ${tag}`, background: "First" });
    await expect(updateCompany(editor.actor, c.id, 0, { legalName: `Concurrency Co ${tag}`, background: "Stale" })).rejects.toThrow(/changed by someone else/);
  });

  it("contacts: duplicate detection by email/phone/name; employer change preserves history", async () => {
    const acme = await createCompany(editor.actor, { legalName: `Acme Construction ${tag}` });
    const beta = await createCompany(editor.actor, { legalName: `Beta GC ${tag}` });
    const jane = await createContact(editor.actor, { firstName: "Jane", lastName: `Doe${tag}`, companyId: acme.id, position: "PM", roles: ["PROJECT_MANAGER"], channels: [{ kind: "EMAIL", value: `Jane.${tag}@Acme.example` }, { kind: "MOBILE", value: `604-${P2}` }] });
    await expect(createContact(editor.actor, { firstName: "J", lastName: "D", channels: [{ kind: "EMAIL", value: `jane.${tag}@acme.example` }] })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(createContact(editor.actor, { firstName: `Doe${tag}`, lastName: "Jane" })).rejects.toMatchObject({ code: "CONFLICT", fieldErrors: { duplicateOverrideReason: expect.stringContaining("same name") } });
    await expect(createContact(editor.actor, { firstName: "Bad", lastName: "Email", channels: [{ kind: "EMAIL", value: "not-an-email" }] })).rejects.toThrow();

    await changeEmployer(editor.actor, jane.id, { companyId: beta.id, position: "Senior PM", effectiveDate: "2026-06-01", note: "Moved to Beta" });
    const view = await getContact(reader.actor, jane.id);
    expect(view.employments).toHaveLength(2);
    expect(view.employments.find((e) => e.current)?.companyId).toBe(beta.id);
    const old = view.employments.find((e) => !e.current)!;
    expect(old.companyId).toBe(acme.id);
    expect(old.position).toBe("PM");
    expect(old.endDate?.toISOString().slice(0, 10)).toBe("2026-06-01");
    // Acme still shows Jane as a former contact
    const acmeView = await getCompany(reader.actor, acme.id);
    expect(acmeView.employments.some((e) => e.contactId === jane.id && !e.current)).toBe(true);
    // Archived companies cannot receive new contacts
    await setCompanyArchived(editor.actor, acme.id, true, "No longer active");
    await expect(changeEmployer(editor.actor, jane.id, { companyId: acme.id })).rejects.toThrow(/archived/);
  });

  it("relationship history is append-only; future events are rejected", async () => {
    const c = await createCompany(editor.actor, { legalName: `History Co ${tag}` });
    await addInteraction(editor.actor, { companyId: c.id, kind: "MEETING", occurredAt: "2026-11-01T10:00", summary: "Prequalification meeting" });
    await expect(addInteraction(editor.actor, { companyId: c.id, kind: "NOTE", occurredAt: "2099-01-01T00:00", summary: "future" })).rejects.toThrow(/future/);
    expect((await getCompany(reader.actor, c.id)).interactions).toHaveLength(1);
  });

  it("documents are stored once and linked to many profiles; unlink keeps the document", async () => {
    const c1 = await createCompany(editor.actor, { legalName: `Doc One ${tag}` });
    const c2 = await createCompany(editor.actor, { legalName: `Doc Two ${tag}` });
    const p = await createContact(editor.actor, { firstName: "Doc", lastName: `Person${tag}`, companyId: c1.id });
    const bytes = pdf(`contract-${tag}`);
    const up1 = await uploadCrmDocument(editor.actor, { title: "2019 contract", category: "Historical contract", companyId: c1.id, file: { bytes, filename: "c.pdf" } });
    expect(up1.reused).toBe(false);
    const up2 = await uploadCrmDocument(editor.actor, { title: "Same file again", category: "Historical contract", companyId: c2.id, file: { bytes, filename: "copy.pdf" } });
    expect(up2.reused).toBe(true);
    expect(up2.document.id).toBe(up1.document.id);
    await linkDocument(editor.actor, up1.document.id, { companyId: null, contactId: p.id });
    await linkDocument(editor.actor, up1.document.id, { companyId: null, contactId: p.id }); // idempotent
    expect(await db.crmDocumentLink.count({ where: { documentId: up1.document.id } })).toBe(3);
    expect(await db.crmDocument.count({ where: { id: up1.document.id } })).toBe(1);
    await unlinkDocument(editor.actor, up2.link.id, "Linked by mistake");
    expect(await db.crmDocumentLink.count({ where: { documentId: up1.document.id } })).toBe(2);
    expect((await getCompany(reader.actor, c1.id)).documents[0].linkedTo).toBe(2);
  });

  it("authorized manual merge: contacts move, references from OPS resolve to the survivor, chain flattened", async () => {
    const co = await createCompany(editor.actor, { legalName: `Merge Target ${tag}` });
    const dupCo = await createCompany(editor.actor, { legalName: `Merge Target ${tag} Limited`, phone: `604${P3}`, duplicateOverrideReason: "entered twice by mistake" });
    const person = await createContact(editor.actor, { firstName: "Sam", lastName: `Merge${tag}`, companyId: dupCo.id, channels: [{ kind: "EMAIL", value: `sam${tag}@merge.example` }] });
    await expect(mergeCompanies(editor.actor, co.id, dupCo.id, "same company")).rejects.toThrow(/permission/);
    await mergeCompanies(merger.actor, co.id, dupCo.id, "Same company entered twice");
    const survivor = await getCompany(reader.actor, co.id);
    expect(survivor.phone).toBe(`604${P3}`);
    expect(survivor.employments.some((e) => e.contactId === person.id && e.current)).toBe(true);
    expect((await db.crmContact.findUniqueOrThrow({ where: { id: person.id } })).currentCompanyId).toBe(co.id);
    const merged = await db.crmCompany.findUniqueOrThrow({ where: { id: dupCo.id } });
    expect(merged.status).toBe("MERGED");
    expect(await db.crmMerge.count({ where: { mergedId: dupCo.id } })).toBe(1);
    await expect(updateCompany(editor.actor, dupCo.id, merged.version, { legalName: "x" })).rejects.toThrow(/merged/);
    await expect(mergeCompanies(merger.actor, co.id, dupCo.id, "again please")).rejects.toThrow(/already merged/);

    // Contact merge with an OPS project referencing the merged contact
    const twin = await createContact(editor.actor, { firstName: "Samuel", lastName: `Merge${tag}`, companyId: co.id, roles: ["SUPERINTENDENT"], channels: [{ kind: "EMAIL", value: `sam${tag}@merge.example` }], duplicateOverrideReason: "checking merge flow" });
    const proj = await createProject(mgr.actor, { name: `Merge project ${tag}` });
    await setProjectClient(mgr.actor, proj.id, dupCo.id); // merged id → stored as survivor
    expect((await db.opsProject.findUniqueOrThrow({ where: { id: proj.id } })).clientCompanyId).toBe(co.id);
    await addProjectContact(mgr.actor, proj.id, { crmContactId: twin.id, role: "SUPERINTENDENT" });
    await mergeContacts(merger.actor, person.id, twin.id, "Same person, nickname");
    const basics = await getContactsBasic([twin.id], "integration.a_b.project_contacts");
    expect(basics.get(twin.id)?.id).toBe(person.id);
    expect(basics.get(twin.id)?.mergedFrom).toBe(true);
    const p = await db.crmContact.findUniqueOrThrow({ where: { id: person.id }, include: { channels: true } });
    expect(p.roles).toContain("SUPERINTENDENT");
    expect(p.channels).toHaveLength(1); // duplicate email collapsed
    // CRM shows the project for the survivor through the A↔B interface (via alias ids)
    expect((await projectsForContact(reader.actor, person.id))?.map((x) => x.id)).toContain(proj.id);
    expect((await listDuplicateCandidates(merger.actor, "CONTACT")).some((x) => [x.a.id, x.b.id].includes(twin.id))).toBe(false);
  });

  it("dismissed duplicate pairs are not proposed again", async () => {
    const x = await createCompany(editor.actor, { legalName: `Twin Name ${tag}` });
    const y = await createCompany(editor.actor, { legalName: `Twin Name ${tag}`, duplicateOverrideReason: "different owners, same trade name" });
    await dismissDuplicate(merger.actor, "COMPANY", y.id, x.id, "Verified: unrelated companies");
    expect((await listDuplicateCandidates(merger.actor, "COMPANY")).some((p) => [p.a.id, p.b.id].includes(x.id) && [p.a.id, p.b.id].includes(y.id))).toBe(false);
  });

  it("A ↔ B: project contacts validated against the client company; integration switch OFF → unavailable", async () => {
    const client = await createCompany(editor.actor, { legalName: `Client GC ${tag}` });
    const consultant = await createCompany(editor.actor, { legalName: `Consultant ${tag}` });
    const pm = await createContact(editor.actor, { firstName: "Pat", lastName: `Client${tag}`, companyId: client.id, roles: ["PROJECT_MANAGER"] });
    const outsider = await createContact(editor.actor, { firstName: "Olly", lastName: `Outside${tag}`, companyId: consultant.id });
    const proj = await createProject(mgr.actor, { name: `AB project ${tag}` });
    await setProjectClient(mgr.actor, proj.id, client.id);
    await addProjectContact(mgr.actor, proj.id, { crmContactId: pm.id, role: "PROJECT_MANAGER" });
    await expect(addProjectContact(mgr.actor, proj.id, { crmContactId: pm.id, role: "PROJECT_MANAGER" })).rejects.toThrow(/already linked/);
    await expect(addProjectContact(mgr.actor, proj.id, { crmContactId: outsider.id, role: "SUPERINTENDENT" })).rejects.toThrow(/not the project client/);
    const link = await addProjectContact(mgr.actor, proj.id, { crmContactId: outsider.id, role: "SUPERINTENDENT", overrideReason: "Consultant acts as owner's superintendent" });
    let info = await projectClientInfo(mgr.actor, proj.id);
    expect(info.available).toBe(true);
    expect(info.client?.name).toBe(`Client GC ${tag}`);
    expect(info.links.map((l) => l.contact?.name).sort()).toEqual([`Olly Outside${tag}`, `Pat Client${tag}`].sort());
    await removeProjectContact(mgr.actor, proj.id, link.id);
    expect(await db.opsProjectContact.count({ where: { id: link.id, removedAt: { not: null } } })).toBe(1);

    await setSwitchRaw("integration.a_b.project_contacts", false);
    info = await projectClientInfo(mgr.actor, proj.id);
    expect(info.available).toBe(false);
    expect(info.links).toHaveLength(1); // links retained, shown as unavailable
    expect(await projectsForContact(reader.actor, pm.id)).toBeNull();
    await expect(addProjectContact(mgr.actor, proj.id, { crmContactId: pm.id, role: "SUPERINTENDENT" })).rejects.toThrow();
    await setSwitchRaw("integration.a_b.project_contacts", true);

    // CRM module OFF: CRM blocked, OPS keeps working and shows contacts as unavailable
    await setSwitchRaw("module.crm", false);
    await expect(listContacts(reader.actor)).rejects.toThrow(/disabled|unavailable|off/i);
    expect((await projectClientInfo(mgr.actor, proj.id)).available).toBe(false);
    expect((await crmSearch(reader.actor, "Client")).companies).toHaveLength(0);
    await setSwitchRaw("module.crm", true);
  });

  it("C → B contact creation requires the switch and the user's own crm.edit permission", async () => {
    const estimator = await makeUser("ESTIMATOR", ["tender.read", "crm.read"]);
    await expect(createContactFromTender(estimator.actor, { firstName: "Tess", lastName: `Tender${tag}` })).rejects.toThrow(/permission/);
    await setSwitchRaw("integration.b_c.contact_create", false);
    await expect(createContactFromTender(editor.actor, { firstName: "Tess", lastName: `Tender${tag}` })).rejects.toThrow();
    await setSwitchRaw("integration.b_c.contact_create", true);
    const c = await createContactFromTender(editor.actor, { firstName: "Tess", lastName: `Tender${tag}` });
    expect(await db.auditLog.count({ where: { entityId: c.id, action: "contact.create_from_tender" } })).toBe(1);
  });

  it("contact edits replace channels, enforce one primary per kind and keep audit before/after", async () => {
    const c = await createContact(editor.actor, { firstName: "Edit", lastName: `Me${tag}`, channels: [{ kind: "EMAIL", value: `a${tag}@e.example`, isPrimary: true }, { kind: "EMAIL", value: `b${tag}@e.example`, isPrimary: true }] });
    expect(c.channels.filter((x) => x.isPrimary)).toHaveLength(1);
    const after = await updateContact(editor.actor, c.id, 0, { firstName: "Edit", lastName: `Me${tag}`, channels: [{ kind: "PHONE", value: `250 ${P4}` }] });
    expect(after.channels.map((x) => x.normalized)).toEqual([`250${P4}`]);
    const log = await db.auditLog.findFirst({ where: { entityId: c.id, action: "contact.update" } });
    expect(JSON.stringify(log?.before)).toContain(`a${tag}@e.example`);
  });

  it("company addresses: one per kind, upserted", async () => {
    const c = await createCompany(editor.actor, { legalName: `Address Co ${tag}` });
    await upsertAddress(editor.actor, c.id, { kind: "OFFICE", line1: "1 Main St", city: "Vancouver" });
    await upsertAddress(editor.actor, c.id, { kind: "OFFICE", line1: "2 Main St", city: "Vancouver" });
    await upsertAddress(editor.actor, c.id, { kind: "BILLING", line1: "PO Box 9" });
    const v = await getCompany(reader.actor, c.id);
    expect(v.addresses.map((a) => `${a.kind}:${a.line1}`).sort()).toEqual(["BILLING:PO Box 9", "OFFICE:2 Main St"]);
  });
});
