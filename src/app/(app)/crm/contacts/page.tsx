import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listContacts, CONTACT_ROLES } from "@/modules/crm/contacts";
import { can } from "@/modules/platform/permissions/check";
import { Badge, EmptyState, LinkButton, PageHeader, StatusBadge, buttonClass } from "@/components/ui";
import { ROLE_LABEL } from "../labels";
import type { CrmContactRole } from "@prisma/client";

export const metadata = { title: "Contacts" };

export default async function ContactsPage({ searchParams }: { searchParams: Promise<{ q?: string; role?: string; status?: string }> }) {
  const actor = await requirePagePermission("crm.read", "crm");
  const sp = await searchParams;
  const role = (CONTACT_ROLES as readonly string[]).includes(sp.role ?? "") ? (sp.role as CrmContactRole) : undefined;
  const status = sp.status === "ARCHIVED" || sp.status === "ALL" ? sp.status : "ACTIVE";
  const rows = await pageData(() => listContacts(actor, { q: sp.q, role, status }));
  return (
    <>
      <PageHeader back={{ href: "/crm", label: "CRM" }} eyebrow="CRM" tone="crm" title="Contacts" actions={can(actor, "crm.edit") && <LinkButton href="/crm/contacts/new">New contact</LinkButton>} />
      <form className="mb-4 flex flex-wrap gap-2" role="search">
        <input name="q" defaultValue={sp.q} placeholder="Name, email or phone" className="input max-w-xs" aria-label="Search contacts" />
        <select name="role" defaultValue={role ?? ""} className="input max-w-52" aria-label="Role">
          <option value="">All roles</option>
          {CONTACT_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
        <select name="status" defaultValue={status} className="input max-w-40" aria-label="Status">
          <option value="ACTIVE">Active</option>
          <option value="ARCHIVED">Archived</option>
          <option value="ALL">All</option>
        </select>
        <button className={buttonClass("secondary")}>Filter</button>
      </form>
      {rows.length === 0 ? (
        <EmptyState title="No contacts found" />
      ) : (
        <div className="card overflow-x-auto">
          <table className="table-base">
            <thead><tr><th>Name</th><th>Company</th><th>Position</th><th>Roles</th><th>Email</th><th>Phone</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((c) => {
                const email = c.channels.find((x) => x.kind === "EMAIL" && x.isPrimary);
                const phone = c.channels.find((x) => x.kind !== "EMAIL" && x.isPrimary);
                return (
                  <tr key={c.id}>
                    <td><Link href={`/crm/contacts/${c.id}`} className="font-medium hover:underline">{c.firstName} {c.lastName}</Link></td>
                    <td>{c.currentCompanyId ? <Link href={`/crm/companies/${c.currentCompanyId}`} className="hover:underline">{c.companyName}</Link> : "—"}</td>
                    <td>{c.position ?? "—"}</td>
                    <td className="space-x-1">{c.roles.map((r) => <Badge key={r} tone="teal">{ROLE_LABEL[r]}</Badge>)}</td>
                    <td>{email?.value ?? "—"}</td>
                    <td>{phone?.value ?? "—"}</td>
                    <td><StatusBadge status={c.status} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
