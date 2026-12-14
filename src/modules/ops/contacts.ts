import { db } from "@/lib/db";
import { conflict, notFound, rule } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { isSwitchOn } from "@/modules/platform/switches/service";
import { getCompaniesBasic, getContactsBasic, searchCompanies, searchContacts, validateProjectContact, type CompanyBasic, type ContactBasic } from "@/modules/crm/interface";
import { opsGuard } from "./access";

const A_B = "integration.a_b.project_contacts" as const;

/**
 * Client company + client PMs/superintendents of an OPS project, resolved through the CRM interface.
 * When CRM or the A↔B integration is OFF, ids are kept and the UI shows the data as unavailable (never as empty).
 */
export async function projectClientInfo(actor: Actor, projectId: string) {
  await opsGuard(actor, ["ops.projects.manage", "ops.projects.read_all", "ops.plans.manage", "ops.reports.read", "ops.client_reports.prepare", "ops.field.use"], "project.contacts", projectId);
  const p = await db.opsProject.findUniqueOrThrow({ where: { id: projectId }, include: { contacts: { where: { removedAt: null }, orderBy: { addedAt: "asc" } } } });
  const available = (await isSwitchOn("module.crm")) && (await isSwitchOn(A_B));
  if (!available) return { available: false as const, clientCompanyId: p.clientCompanyId, links: p.contacts.map((l) => ({ ...l, contact: null as ContactBasic | null })), client: null as CompanyBasic | null };
  const [contacts, companies] = await Promise.all([getContactsBasic(p.contacts.map((c) => c.crmContactId), A_B), getCompaniesBasic(p.clientCompanyId ? [p.clientCompanyId] : [], A_B)]);
  return {
    available: true as const,
    clientCompanyId: p.clientCompanyId,
    client: p.clientCompanyId ? companies.get(p.clientCompanyId) ?? null : null,
    links: p.contacts.map((l) => ({ ...l, contact: contacts.get(l.crmContactId) ?? null })),
  };
}

export async function setProjectClient(actor: Actor, projectId: string, companyId: string | null) {
  await opsGuard(actor, "ops.projects.manage", "project.client", projectId);
  const before = await db.opsProject.findUniqueOrThrow({ where: { id: projectId } });
  if (companyId) {
    const c = (await getCompaniesBasic([companyId], A_B)).get(companyId);
    if (!c) throw notFound("Company");
    if (c.status !== "ACTIVE") throw rule(`${c.name} is archived in CRM.`);
    companyId = c.id; // store the surviving record
  }
  return db.$transaction(async (tx) => {
    const after = await tx.opsProject.update({ where: { id: projectId }, data: { clientCompanyId: companyId, version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "ops", action: "project.client", entityType: "OpsProject", entityId: projectId, before: { clientCompanyId: before.clientCompanyId }, after: { clientCompanyId: companyId }, result: "SUCCESS" });
    return after;
  });
}

export async function addProjectContact(actor: Actor, projectId: string, input: { crmContactId: string; role: "PROJECT_MANAGER" | "SUPERINTENDENT"; overrideReason?: string | null }) {
  await opsGuard(actor, "ops.projects.manage", "project.contact.add", projectId);
  if (!["PROJECT_MANAGER", "SUPERINTENDENT"].includes(input.role)) throw rule("Choose Project manager or Superintendent.");
  const project = await db.opsProject.findUniqueOrThrow({ where: { id: projectId } });
  const contact = await validateProjectContact(input.crmContactId, project.clientCompanyId, input.overrideReason);
  const dup = await db.opsProjectContact.findFirst({ where: { projectId, crmContactId: contact.id, role: input.role, removedAt: null } });
  if (dup) throw conflict(`${contact.name} is already linked as ${input.role === "PROJECT_MANAGER" ? "project manager" : "superintendent"}.`);
  return db.$transaction(async (tx) => {
    const link = await tx.opsProjectContact.create({ data: { projectId, crmContactId: contact.id, role: input.role, addedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "project.contact.add", entityType: "OpsProject", entityId: projectId, after: { ...link, contactName: contact.name, company: contact.companyName }, reason: input.overrideReason || undefined, result: "SUCCESS" });
    return link;
  });
}

/** Unlinking keeps the row (removedAt) so the project's contact history is preserved. */
export async function removeProjectContact(actor: Actor, projectId: string, linkId: string) {
  await opsGuard(actor, "ops.projects.manage", "project.contact.remove", projectId);
  const link = await db.opsProjectContact.findFirst({ where: { id: linkId, projectId, removedAt: null } });
  if (!link) throw notFound("Contact link");
  return db.$transaction(async (tx) => {
    const after = await tx.opsProjectContact.update({ where: { id: linkId }, data: { removedAt: new Date() } });
    await recordAudit(tx, actor, { module: "ops", action: "project.contact.remove", entityType: "OpsProject", entityId: projectId, before: link, after, result: "SUCCESS" });
  });
}

/** CRM lookups for the OPS pickers (managers only). */
export async function lookupCrmCompanies(actor: Actor, q: string) {
  await opsGuard(actor, "ops.projects.manage", "crm.lookup");
  return searchCompanies(q, A_B);
}
export async function lookupCrmContacts(actor: Actor, q: string, companyId?: string) {
  await opsGuard(actor, "ops.projects.manage", "crm.lookup");
  return searchContacts(q, A_B, { companyId });
}
