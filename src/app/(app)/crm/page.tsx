import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listCompanies } from "@/modules/crm/companies";
import { listContacts } from "@/modules/crm/contacts";
import { listDuplicateCandidates } from "@/modules/crm/merge";
import { can } from "@/modules/platform/permissions/check";
import { Card, LinkButton, PageHeader, Stat, fmtDate } from "@/components/ui";

export const metadata = { title: "CRM" };

export default async function CrmHome() {
  const actor = await requirePagePermission("crm.read", "crm");
  const [companies, contacts, dupCo, dupCt] = await pageData(() => Promise.all([listCompanies(actor), listContacts(actor), listDuplicateCandidates(actor, "COMPANY"), listDuplicateCandidates(actor, "CONTACT")]));
  const recent = [...companies].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, 8);
  const edit = can(actor, "crm.edit");
  return (
    <>
      <PageHeader
        eyebrow="System B"
        tone="crm"
        title="CRM"
        subtitle="Client companies, contacts and relationship history. CRM never creates estimates, invoices or payments."
        actions={edit && <><LinkButton href="/crm/companies/new" variant="secondary">New company</LinkButton><LinkButton href="/crm/contacts/new">New contact</LinkButton></>}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat tone="crm" label="Active companies" value={companies.length} href="/crm/companies" />
        <Stat tone="crm" label="Active contacts" value={contacts.length} href="/crm/contacts" />
        <Stat tone="crm" label="Possible duplicates" value={dupCo.length + dupCt.length} hint="Reviewed and merged manually" href="/crm/duplicates" />
      </div>
      <Card title="Recently updated companies" className="mt-6" padded={false}>
        {recent.length === 0 ? (
          <p className="p-5 text-sm text-slate-500">No companies yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-navy-800">
            {recent.map((c) => (
              <li key={c.id} className="flex items-center justify-between px-5 py-3 text-sm">
                <Link href={`/crm/companies/${c.id}`} className="font-medium hover:underline">{c.legalName}</Link>
                <span className="text-xs text-slate-500">{fmtDate(c.updatedAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
