import { db } from "@/lib/db";

/** Read-only CRM summary for the CEO Command Centre. */
export async function crmDashboardSummary(now: Date) {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const [companies, contacts, newCompanies, interactions, awards] = await Promise.all([
    db.crmCompany.count({ where: { status: "ACTIVE" } }),
    db.crmContact.count({ where: { status: "ACTIVE" } }),
    db.crmCompany.count({ where: { status: "ACTIVE", createdAt: { gte: since } } }),
    db.crmInteraction.count({ where: { occurredAt: { gte: since } } }),
    db.crmAwardRegistration.count({ where: { registeredAt: { gte: since } } }),
  ]);
  return { companies, contacts, newCompanies30d: newCompanies, interactions30d: interactions, awardsRegistered30d: awards };
}
