import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listCompanies, COMPANY_TYPES } from "@/modules/crm/companies";
import { can } from "@/modules/platform/permissions/check";
import { EmptyState, LinkButton, PageHeader, StatusBadge, buttonClass } from "@/components/ui";
import { COMPANY_TYPE_LABEL } from "../labels";
import type { CrmCompanyType } from "@prisma/client";

export const metadata = { title: "Companies" };

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<{ q?: string; type?: string; status?: string }> }) {
  const actor = await requirePagePermission("crm.read", "crm");
  const sp = await searchParams;
  const type = (COMPANY_TYPES as readonly string[]).includes(sp.type ?? "") ? (sp.type as CrmCompanyType) : undefined;
  const status = sp.status === "ARCHIVED" || sp.status === "ALL" ? sp.status : "ACTIVE";
  const rows = await pageData(() => listCompanies(actor, { q: sp.q, type, status }));
  return (
    <>
      <PageHeader back={{ href: "/crm", label: "CRM" }} eyebrow="CRM" tone="crm" title="Companies" actions={can(actor, "crm.edit") && <LinkButton href="/crm/companies/new">New company</LinkButton>} />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <input name="q" defaultValue={sp.q} placeholder="Name, email or phone" className="input max-w-xs" aria-label="Search companies" />
        <select name="type" defaultValue={type ?? ""} className="input max-w-52" aria-label="Type">
          <option value="">All types</option>
          {COMPANY_TYPES.map((t) => <option key={t} value={t}>{COMPANY_TYPE_LABEL[t]}</option>)}
        </select>
        <select name="status" defaultValue={status} className="input max-w-40" aria-label="Status">
          <option value="ACTIVE">Active</option>
          <option value="ARCHIVED">Archived</option>
          <option value="ALL">All</option>
        </select>
        <button className={buttonClass("secondary")}>Filter</button>
      </form>
      {rows.length === 0 ? (
        <EmptyState title="No companies found">{sp.q ? "Try a different search." : "Add the first client company."}</EmptyState>
      ) : (
        <div className="card overflow-x-auto">
          <table className="table-base">
            <thead><tr><th>Company</th><th>Type</th><th>Phone</th><th>City</th><th className="text-end">Current contacts</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td><Link href={`/crm/companies/${c.id}`} className="font-medium hover:underline">{c.legalName}</Link>{c.operatingName && <span className="block text-xs text-slate-500">{c.operatingName}</span>}</td>
                  <td>{COMPANY_TYPE_LABEL[c.type]}</td>
                  <td>{c.phone ?? "—"}</td>
                  <td>{c.addresses[0]?.city ?? "—"}</td>
                  <td className="text-end tabular-nums">{c.currentContacts}</td>
                  <td><StatusBadge status={c.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === 500 && <p className="mt-2 text-xs text-slate-500">Showing the first 500 results. Refine the search to see more.</p>}
    </>
  );
}
