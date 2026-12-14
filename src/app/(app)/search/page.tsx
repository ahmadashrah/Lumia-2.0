import Link from "next/link";
import { requireActor } from "@/lib/server/session";
import { opsSearch } from "@/modules/ops/interface";
import { crmSearch } from "@/modules/crm/interface";
import { tenderSearch } from "@/modules/tender/interface";
import { financeSearch } from "@/modules/finance/interface";
import { Card, EmptyState, PageHeader, StatusBadge } from "@/components/ui";

export const metadata = { title: "Search" };

/** Global search: each module answers only with records the signed-in user may see. */
export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const actor = await requireActor();
  const q = ((await searchParams).q ?? "").trim().slice(0, 100);
  const [projects, crm, tenders, fin] = q.length >= 2 ? await Promise.all([opsSearch(actor, q), crmSearch(actor, q), tenderSearch(actor, q), financeSearch(actor, q)]) : [[], { companies: [], contacts: [] }, [], []];
  const total = projects.length + crm.companies.length + crm.contacts.length + tenders.length + fin.length;
  return (
    <>
      <PageHeader title="Search" subtitle={q ? `Results for “${q}”` : "Search projects, tenders, companies and contacts you have access to."} />
      <form className="mb-6 flex max-w-lg gap-2" role="search">
        <input name="q" defaultValue={q} className="input" placeholder="At least 2 characters" aria-label="Search" autoFocus />
      </form>
      {q.length >= 2 && total === 0 && <EmptyState title="Nothing found">Only records you are allowed to see are searched.</EmptyState>}
      <div className="grid gap-6 lg:grid-cols-3">
        {projects.length > 0 && (
          <Card title="Operations projects" padded={false}>
            <ul className="divide-y divide-slate-100 dark:divide-navy-800">
              {projects.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 px-5 py-3 text-sm">
                  <Link href={`/ops/projects/${p.id}`} className="font-medium hover:underline">{p.name}<span className="block text-xs font-normal text-slate-500">{p.companyReference ?? p.code}</span></Link>
                  <StatusBadge status={p.status} />
                </li>
              ))}
            </ul>
          </Card>
        )}
        {tenders.length > 0 && (
          <Card title="Tenders" padded={false}>
            <ul className="divide-y divide-slate-100 dark:divide-navy-800">
              {tenders.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 px-5 py-3 text-sm">
                  <Link href={`/tender/${t.id}`} className="font-medium hover:underline">{t.projectName}<span className="block font-mono text-xs font-normal text-slate-500">{t.code}</span></Link>
                  <StatusBadge status={t.status} />
                </li>
              ))}
            </ul>
          </Card>
        )}
        {fin.length > 0 && (
          <Card title="Financial projects" padded={false}>
            <ul className="divide-y divide-slate-100 dark:divide-navy-800">
              {fin.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 px-5 py-3 text-sm">
                  <Link href={`/finance/projects/${p.id}`} className="font-medium hover:underline">{p.name}<span className="block font-mono text-xs font-normal text-slate-500">{p.jobNumber}{p.companyReference ? ` · ${p.companyReference}` : ""}</span></Link>
                  <StatusBadge status={p.status === "CLOSED_OUT" ? "CLOSED" : p.status === "SETUP" ? "PENDING_SETUP" : "ACTIVE"} />
                </li>
              ))}
            </ul>
          </Card>
        )}
        {crm.companies.length > 0 && (
          <Card title="Companies" padded={false}>
            <ul className="divide-y divide-slate-100 dark:divide-navy-800">
              {crm.companies.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 px-5 py-3 text-sm">
                  <Link href={`/crm/companies/${c.id}`} className="font-medium hover:underline">{c.legalName}</Link>
                  {c.status !== "ACTIVE" && <StatusBadge status={c.status} />}
                </li>
              ))}
            </ul>
          </Card>
        )}
        {crm.contacts.length > 0 && (
          <Card title="Contacts" padded={false}>
            <ul className="divide-y divide-slate-100 dark:divide-navy-800">
              {crm.contacts.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 px-5 py-3 text-sm">
                  <Link href={`/crm/contacts/${c.id}`} className="font-medium hover:underline">{c.firstName} {c.lastName}<span className="block text-xs font-normal text-slate-500">{c.position ?? ""}</span></Link>
                  {c.status !== "ACTIVE" && <StatusBadge status={c.status} />}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
