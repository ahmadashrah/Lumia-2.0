import { isSwitchOn } from "@/modules/platform/switches/service";
import type { Actor } from "@/modules/platform/context";
import { listProjectsForCompanies, listProjectsForContacts, type OpsProjectRef } from "@/modules/ops/interface";
import { listTendersForCompanies, type TenderRef } from "@/modules/tender/interface";
import { listInvoiceRefsForCompanies, type InvoiceRef } from "@/modules/finance/interface";
import { crmGuard } from "./access";
import { aliasIds } from "./interface";

/**
 * Projects shown on CRM profiles come from OPS through the A ↔ B interface.
 * Returns `null` (shown as unavailable, never as "no projects") when OPS or the integration is OFF.
 */
export async function projectsForContact(actor: Actor, contactId: string): Promise<OpsProjectRef[] | null> {
  await crmGuard(actor, "crm.read", "contact.projects", { type: "CrmContact", id: contactId });
  if (!(await isSwitchOn("module.ops")) || !(await isSwitchOn("integration.a_b.project_contacts"))) return null;
  return listProjectsForContacts(await aliasIds("CONTACT", contactId));
}

export async function projectsForCompany(actor: Actor, companyId: string): Promise<OpsProjectRef[] | null> {
  await crmGuard(actor, "crm.read", "company.projects", { type: "CrmCompany", id: companyId });
  if (!(await isSwitchOn("module.ops")) || !(await isSwitchOn("integration.a_b.project_contacts"))) return null;
  return listProjectsForCompanies(await aliasIds("COMPANY", companyId));
}

/** Tenders for a company come from System C (read-only). `null` when Tender or the C → B integration is OFF. */
export async function tendersForCompany(actor: Actor, companyId: string): Promise<TenderRef[] | null> {
  await crmGuard(actor, "crm.read", "company.tenders", { type: "CrmCompany", id: companyId });
  if (!(await isSwitchOn("module.tender")) || !(await isSwitchOn("integration.b_c.award_info"))) return null;
  return listTendersForCompanies(await aliasIds("COMPANY", companyId));
}

/** Invoice references come from System D (read-only). `null` when Finance or the D → B integration is OFF. */
export async function invoicesForCompany(actor: Actor, companyId: string): Promise<InvoiceRef[] | null> {
  await crmGuard(actor, "crm.read", "company.invoices", { type: "CrmCompany", id: companyId });
  if (!(await isSwitchOn("module.finance")) || !(await isSwitchOn("integration.d_b.financial_refs"))) return null;
  return listInvoiceRefsForCompanies(await aliasIds("COMPANY", companyId));
}
