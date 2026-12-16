/**
 * System B — CRM: authorized integration surface. Other modules may import ONLY this file.
 * Each function checks the CRM module and the specific integration switch, and returns only permitted fields.
 * References held by other modules stay valid after merges: ids are resolved to the surviving record.
 */
import { db } from "@/lib/db";
import { AppError, notFound, rule } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { can, canAny } from "@/modules/platform/permissions/check";
import { assertIntegrationEnabled, isModuleEnabled, isSwitchOn } from "@/modules/platform/switches/service";
import { normalizePhone } from "./normalize";
import { createContact, ROLE_LABEL } from "./contacts";

export type CrmIntegration = "integration.a_b.project_contacts" | "integration.b_c.client_lookup" | "integration.safety.crm_contacts";

export interface ContactBasic {
  id: string;
  /** The id that was asked for (may be a merged record). */
  requestedId: string;
  name: string;
  companyId: string | null;
  companyName: string | null;
  position: string | null;
  email: string | null;
  phone: string | null;
  roles: string[];
  status: "ACTIVE" | "ARCHIVED";
  mergedFrom: boolean;
}

export interface CompanyBasic {
  id: string;
  requestedId: string;
  name: string;
  type: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  status: "ACTIVE" | "ARCHIVED";
  mergedFrom: boolean;
}

export { ROLE_LABEL as CRM_ROLE_LABEL };

async function resolve<T extends { id: string; status: string; mergedIntoId: string | null }>(ids: string[], load: (ids: string[]) => Promise<T[]>): Promise<Map<string, T>> {
  const out = new Map<string, T>();
  const first = await load([...new Set(ids)]);
  const pending = new Map<string, string>(); // requested → target
  for (const r of first) {
    if (r.status === "MERGED" && r.mergedIntoId) pending.set(r.id, r.mergedIntoId);
    else out.set(r.id, r);
  }
  if (pending.size) {
    const targets = await load([...new Set(pending.values())]);
    for (const [req, target] of pending) {
      const t = targets.find((x) => x.id === target);
      if (t) out.set(req, t);
    }
  }
  return out;
}

const loadContacts = (ids: string[]) => db.crmContact.findMany({ where: { id: { in: ids } }, include: { channels: true } });
const loadCompanies = (ids: string[]) => db.crmCompany.findMany({ where: { id: { in: ids } }, include: { addresses: { where: { kind: "OFFICE" } } } });

/** Display fields for contacts referenced by another module. */
export async function getContactsBasic(ids: string[], integration: CrmIntegration): Promise<Map<string, ContactBasic>> {
  await assertIntegrationEnabled(integration);
  if (!ids.length) return new Map();
  const map = await resolve(ids, loadContacts);
  const companies = await db.crmCompany.findMany({ where: { id: { in: [...new Set([...map.values()].map((c) => c.currentCompanyId).filter((x): x is string => !!x))] } }, select: { id: true, legalName: true } });
  const out = new Map<string, ContactBasic>();
  for (const [req, c] of map) {
    const email = c.channels.find((x) => x.kind === "EMAIL" && x.isPrimary) ?? c.channels.find((x) => x.kind === "EMAIL");
    const phone = c.channels.find((x) => x.kind !== "EMAIL" && x.isPrimary) ?? c.channels.find((x) => x.kind !== "EMAIL");
    out.set(req, {
      id: c.id, requestedId: req, name: `${c.firstName} ${c.lastName}`, companyId: c.currentCompanyId, companyName: companies.find((x) => x.id === c.currentCompanyId)?.legalName ?? null,
      position: c.position, email: email?.value ?? null, phone: phone?.value ?? null, roles: c.roles, status: c.status === "ARCHIVED" ? "ARCHIVED" : "ACTIVE", mergedFrom: req !== c.id,
    });
  }
  return out;
}

export async function getCompaniesBasic(ids: string[], integration: CrmIntegration): Promise<Map<string, CompanyBasic>> {
  await assertIntegrationEnabled(integration);
  if (!ids.length) return new Map();
  const map = await resolve(ids, loadCompanies);
  const out = new Map<string, CompanyBasic>();
  for (const [req, c] of map) {
    const a = c.addresses[0];
    out.set(req, {
      id: c.id, requestedId: req, name: c.legalName, type: c.type, phone: c.phone, email: c.email,
      address: a ? [a.line1, a.line2, a.city, a.region, a.postalCode].filter(Boolean).join(", ") : null,
      status: c.status === "ARCHIVED" ? "ARCHIVED" : "ACTIVE", mergedFrom: req !== c.id,
    });
  }
  return out;
}

/** All ids that refer to the same real record (the survivor plus records merged into it). */
export async function aliasIds(kind: "COMPANY" | "CONTACT", id: string): Promise<string[]> {
  const merged = kind === "COMPANY" ? await db.crmCompany.findMany({ where: { mergedIntoId: id }, select: { id: true } }) : await db.crmContact.findMany({ where: { mergedIntoId: id }, select: { id: true } });
  return [id, ...merged.map((m) => m.id)];
}

/** Lookup for authorized modules (OPS contact picker, Tender client lookup). Active records only. */
export async function searchCompanies(q: string, integration: CrmIntegration, limit = 20): Promise<CompanyBasic[]> {
  await assertIntegrationEnabled(integration);
  const term = q.trim();
  if (term.length < 2) return [];
  const rows = await db.crmCompany.findMany({ where: { status: "ACTIVE", OR: [{ legalName: { contains: term, mode: "insensitive" } }, { operatingName: { contains: term, mode: "insensitive" } }] }, select: { id: true }, orderBy: { legalName: "asc" }, take: limit });
  return [...(await getCompaniesBasic(rows.map((r) => r.id), integration)).values()];
}

export async function searchContacts(q: string, integration: CrmIntegration, opts: { companyId?: string; limit?: number } = {}): Promise<ContactBasic[]> {
  await assertIntegrationEnabled(integration);
  const term = q.trim();
  const tokens = term.split(/\s+/).filter(Boolean).slice(0, 4);
  const phone = normalizePhone(term);
  if (!tokens.length && !opts.companyId) return [];
  const rows = await db.crmContact.findMany({
    where: {
      status: "ACTIVE",
      ...(opts.companyId ? { currentCompanyId: { in: await aliasIds("COMPANY", opts.companyId) } } : {}),
      ...(tokens.length
        ? { OR: [{ AND: tokens.map((t) => ({ OR: [{ firstName: { contains: t, mode: "insensitive" as const } }, { lastName: { contains: t, mode: "insensitive" as const } }] })) }, { channels: { some: { normalized: { contains: term.toLowerCase() } } } }, ...(phone ? [{ channels: { some: { normalized: { contains: phone } } } }] : [])] }
        : {}),
    },
    select: { id: true },
    orderBy: [{ lastName: "asc" }],
    take: opts.limit ?? 20,
  });
  return [...(await getContactsBasic(rows.map((r) => r.id), integration)).values()];
}

/**
 * Validates a contact before another module links it to a project. Restrictive default (DECISIONS D-27):
 * the contact must be active and, when the project has a client company, employed there unless an override reason is given.
 */
export async function validateProjectContact(contactId: string, clientCompanyId: string | null, overrideReason?: string | null): Promise<ContactBasic> {
  const c = (await getContactsBasic([contactId], "integration.a_b.project_contacts")).get(contactId);
  if (!c) throw notFound("Contact");
  if (c.status !== "ACTIVE") throw rule(`${c.name} is archived in CRM.`);
  if (clientCompanyId) {
    const client = (await getCompaniesBasic([clientCompanyId], "integration.a_b.project_contacts")).get(clientCompanyId);
    if (client && c.companyId !== client.id && !(overrideReason && overrideReason.trim().length >= 5)) {
      throw new AppError("BUSINESS_RULE", `${c.name} works for ${c.companyName ?? "no company"}, not the project client ${client.name}.`, { overrideReason: "Give a reason to link a contact from another company (for example a consultant acting for the client)." });
    }
  }
  return c;
}

/** C → B: authorized contact creation from Tender. Requires the switch AND the user's own crm.edit permission. */
export async function createContactFromTender(actor: Actor, input: Parameters<typeof createContact>[1]) {
  await assertIntegrationEnabled("integration.b_c.contact_create");
  return createContact(actor, input, { action: "contact.create_from_tender" });
}

/** Whether this user may create a CRM contact from Tender right now (switch, module and own crm.edit permission). */
export async function contactCreationFromTenderAvailable(actor: Actor) {
  if (!can(actor, "crm.edit")) return false;
  return (await isSwitchOn("integration.b_c.contact_create")) && (await isModuleEnabled("crm")) && (await isModuleEnabled("tender"));
}

/** Global search (CRM part). Requires crm.read; returns nothing when the module is OFF. */
export async function crmSearch(actor: Actor, q: string) {
  if (!(await isModuleEnabled("crm")) || !can(actor, "crm.read")) return { companies: [], contacts: [] };
  const term = q.trim();
  if (term.length < 2) return { companies: [], contacts: [] };
  const tokens = term.split(/\s+/).slice(0, 4);
  const [companies, contacts] = await Promise.all([
    db.crmCompany.findMany({ where: { status: { not: "MERGED" }, OR: [{ legalName: { contains: term, mode: "insensitive" } }, { operatingName: { contains: term, mode: "insensitive" } }] }, select: { id: true, legalName: true, type: true, status: true }, take: 15 }),
    db.crmContact.findMany({ where: { status: { not: "MERGED" }, OR: [{ AND: tokens.map((t) => ({ OR: [{ firstName: { contains: t, mode: "insensitive" as const } }, { lastName: { contains: t, mode: "insensitive" as const } }] })) }, { channels: { some: { normalized: { contains: term.toLowerCase() } } } }] }, select: { id: true, firstName: true, lastName: true, position: true, status: true }, take: 15 }),
  ]);
  return { companies, contacts };
}

/** File download authorization for CRM documents. */
export async function canAccessCrmFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const doc = await db.crmDocument.findFirst({ where: { fileId } });
  if (!doc) return null;
  return (await isModuleEnabled("crm")) && canAny(actor, ["crm.read", "crm.edit"]);
}

/** C → B award registration receiver (integration layer only). */
export { registerAward } from "./awards";

// ── Command Centre (read-only; caller authorizes the CEO / platform.dashboard.read) ─────────────────
import { crmDashboardSummary } from "./dashboard";
import { isModuleEnabled as _dashModuleOn, isSwitchOn as _dashSwitchOn } from "@/modules/platform/switches/service";
export async function getDashboardSummary(now: Date) {
  if (!(await _dashModuleOn("crm"))) return { available: false as const, reason: "Module switched off by the CEO." };
  if (!(await _dashSwitchOn("integration.dashboard.summaries"))) return { available: false as const, reason: "Command Centre summaries are switched off." };
  return { available: true as const, data: await crmDashboardSummary(now) };
}
