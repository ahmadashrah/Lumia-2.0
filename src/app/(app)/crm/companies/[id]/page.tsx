import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getCompany } from "@/modules/crm/companies";
import { mergeHistory } from "@/modules/crm/merge";
import { awardRegistrationsForCompany } from "@/modules/crm/awards";
import { formatMoney } from "@/lib/money";
import { HandoverReceiptsCard } from "../../../handover-receipts";
import { invoicesForCompany, projectsForCompany, tendersForCompany } from "@/modules/crm/related";
import { can } from "@/modules/platform/permissions/check";
import { Badge, Card, DefinitionList, EmptyState, LinkButton, PageHeader, StatusBadge, Tabs, fmtDate, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { archiveCompanyAction, removeAddressAction, updateCompanyAction, upsertAddressAction } from "../../actions";
import { AddressFields, CompanyFields } from "../../company-form";
import { COMPANY_TYPE_LABEL, ROLE_LABEL } from "../../labels";
import { DocumentsCard, HistoryCard, InvoicesCard, ProjectsCard, TendersCard } from "../../shared";

const KIND_LABEL = { OFFICE: "Office", MAILING: "Mailing", BILLING: "Billing" } as const;

export default async function CompanyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePagePermission("crm.read", "crm");
  const { id } = await params;
  const { tab = "overview" } = await searchParams;
  const c = await pageData(() => getCompany(actor, id));
  if (c.status === "MERGED" && c.mergedIntoId) redirect(`/crm/companies/${c.mergedIntoId}`);
  const edit = can(actor, "crm.edit") && c.status === "ACTIVE";
  const base = `/crm/companies/${id}`;
  const current = c.employments.filter((e) => e.current && e.contact.status !== "MERGED");
  const former = c.employments.filter((e) => !e.current && e.contact.status !== "MERGED");
  const [projects, tenders, invoices, awards, merges] = await Promise.all([
    tab === "projects" ? pageData(() => projectsForCompany(actor, id)) : Promise.resolve(null),
    tab === "tenders" ? pageData(() => tendersForCompany(actor, id)) : Promise.resolve(null),
    tab === "invoices" ? pageData(() => invoicesForCompany(actor, id)) : Promise.resolve(null),
    tab === "awards" ? pageData(() => awardRegistrationsForCompany(actor, id)) : Promise.resolve(null),
    pageData(() => mergeHistory(actor, id)),
  ]);
  return (
    <>
      <PageHeader
        back={{ href: "/crm/companies", label: "Companies" }}
        eyebrow={COMPANY_TYPE_LABEL[c.type]}
        tone="crm"
        title={c.legalName}
        subtitle={c.operatingName ? `Operating as ${c.operatingName}` : undefined}
        actions={
          <>
            <StatusBadge status={c.status} />
            {can(actor, "crm.edit") && c.status === "ACTIVE" && <LinkButton href={`/crm/contacts/new?companyId=${id}`} variant="secondary">Add contact</LinkButton>}
            {can(actor, "crm.edit") && (
              <ConfirmAction action={archiveCompanyAction} label={c.status === "ACTIVE" ? "Archive" : "Restore"} confirmText={c.status === "ACTIVE" ? "Archived companies stay searchable and keep all history, but cannot receive new contacts or projects." : "Make this company active again."} fields={{ companyId: id, archive: c.status === "ACTIVE" ? "1" : "0" }} requireReason />
            )}
          </>
        }
      />
      <Tabs
        active={tab}
        tabs={[
          { key: "overview", label: "Overview", href: base },
          { key: "contacts", label: "Contacts", href: `${base}?tab=contacts`, count: current.length },
          { key: "history", label: "Relationship history", href: `${base}?tab=history`, count: c.interactions.length },
          { key: "documents", label: "Documents", href: `${base}?tab=documents`, count: c.documents.length },
          { key: "projects", label: "Projects", href: `${base}?tab=projects` },
          { key: "tenders", label: "Tenders", href: `${base}?tab=tenders` },
          { key: "invoices", label: "Invoices", href: `${base}?tab=invoices` },
          { key: "awards", label: "Awards", href: `${base}?tab=awards` },
        ]}
      />
      {tab === "overview" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <Card title="Company details">
            {edit ? (
              <ActionForm action={updateCompanyAction}>
                <input type="hidden" name="companyId" value={id} />
                <input type="hidden" name="version" value={c.version} />
                <CompanyFields v={c} />
                <SubmitButton>Save changes</SubmitButton>
              </ActionForm>
            ) : (
              <DefinitionList
                items={[
                  ["Phone", c.phone ?? "—"],
                  ["Email", c.email ?? "—"],
                  ["Website", c.website ?? "—"],
                  ["Background", c.background ? <span className="whitespace-pre-line">{c.background}</span> : "—"],
                  ["Notes", c.notes ? <span className="whitespace-pre-line">{c.notes}</span> : "—"],
                  ...c.customFields.map((f) => [f.label, f.value] as [string, string]),
                ]}
              />
            )}
          </Card>
          <div className="space-y-6">
            {(["OFFICE", "MAILING", "BILLING"] as const).map((kind) => {
              const a = c.addresses.find((x) => x.kind === kind);
              return (
                <Card key={kind} title={`${KIND_LABEL[kind]} address`} actions={edit && a && <ConfirmAction action={removeAddressAction} label="Remove" confirmText={`Remove the ${KIND_LABEL[kind].toLowerCase()} address?`} fields={{ companyId: id, kind }} />}>
                  {edit ? (
                    <ActionForm action={upsertAddressAction}>
                      <input type="hidden" name="companyId" value={id} />
                      <input type="hidden" name="kind" value={kind} />
                      <AddressFields v={a} />
                      <SubmitButton variant="secondary" size="sm">Save address</SubmitButton>
                    </ActionForm>
                  ) : a ? (
                    <p className="text-sm">{[a.line1, a.line2, a.city, a.region, a.postalCode, a.country].filter(Boolean).join(", ")}</p>
                  ) : (
                    <p className="text-sm text-slate-500">Not recorded.</p>
                  )}
                </Card>
              );
            })}
            <Card title="Record">
              <DefinitionList items={[["Created", fmtDateTime(c.createdAt)], ["By", c.people.find((p) => p.id === c.createdById)?.name ?? "Unknown"], ["Last change", fmtDateTime(c.updatedAt)]]} />
              {merges.length > 0 && (
                <div className="mt-3 border-t border-slate-100 pt-3 text-xs dark:border-navy-800">
                  <p className="font-semibold">Merged records</p>
                  {merges.map((m) => <p key={m.id}>{(m.snapshot as { legalName?: string }).legalName ?? m.mergedId} — {fmtDate(m.mergedAt)}: {m.reason}</p>)}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
      {tab === "contacts" && (
        <div className="space-y-6">
          <Card title="Current contacts" padded={false}>
            {current.length === 0 ? <div className="p-5"><EmptyState title="No current contacts" /></div> : <ContactTable rows={current} />}
          </Card>
          <Card title="Former contacts" subtitle="Employment history is preserved when people change employer." padded={false}>
            {former.length === 0 ? <p className="p-5 text-sm text-slate-500">None.</p> : <ContactTable rows={former} former />}
          </Card>
        </div>
      )}
      {tab === "history" && <HistoryCard items={c.interactions} people={c.people} target={{ companyId: id, path: base }} edit={edit} />}
      {tab === "documents" && <DocumentsCard docs={c.documents} target={{ companyId: id, path: base }} edit={edit} />}
      {tab === "projects" && <ProjectsCard projects={projects} />}
      {tab === "tenders" && <TendersCard tenders={tenders} />}
      {tab === "invoices" && <InvoicesCard invoices={invoices} linkable={can(actor, "finance.read")} />}
      {tab === "awards" && (
        <div className="space-y-6">
          <Card title="Awarded projects" subtitle="Registered by the Tender award handover." padded={false}>
            {!awards || awards.length === 0 ? <div className="p-5"><EmptyState title="No awards registered" /></div> : (
              <table className="table-base">
                <thead><tr><th>Project</th><th>Reference</th><th className="text-end">Awarded value</th><th>Awarded</th></tr></thead>
                <tbody>
                  {awards.map((a) => (
                    <tr key={a.id}>
                      <td>{a.projectName}<span className="block font-mono text-xs text-slate-500">{a.tenderCode}</span></td>
                      <td className="font-mono text-xs">{a.companyReference ?? "—"}</td>
                      <td className="text-end">{formatMoney(a.awardedValue, a.currency)}</td>
                      <td className="text-sm">{fmtDate(a.awardedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <HandoverReceiptsCard actor={actor} department="CRM" clientCompanyId={id} path={`${base}?tab=awards`} />
        </div>
      )}
    </>
  );
}

function ContactTable({ rows, former }: { rows: Array<{ id: string; position: string | null; startDate: Date | null; endDate: Date | null; contact: { id: string; firstName: string; lastName: string; roles: string[]; status: string; channels: Array<{ kind: string; value: string; isPrimary: boolean }> } }>; former?: boolean }) {
  return (
    <table className="table-base">
      <thead><tr><th>Name</th><th>Position</th><th>Roles</th><th>Email</th><th>Phone</th>{former && <th>Period</th>}</tr></thead>
      <tbody>
        {rows.map((e) => {
          const email = e.contact.channels.find((x) => x.kind === "EMAIL" && x.isPrimary) ?? e.contact.channels.find((x) => x.kind === "EMAIL");
          const phone = e.contact.channels.find((x) => x.kind !== "EMAIL" && x.isPrimary) ?? e.contact.channels.find((x) => x.kind !== "EMAIL");
          return (
            <tr key={e.id}>
              <td><Link href={`/crm/contacts/${e.contact.id}`} className="font-medium hover:underline">{e.contact.firstName} {e.contact.lastName}</Link>{e.contact.status === "ARCHIVED" && <Badge className="ms-2">Archived</Badge>}</td>
              <td>{e.position ?? "—"}</td>
              <td className="space-x-1">{e.contact.roles.map((r) => <Badge key={r} tone="teal">{ROLE_LABEL[r as keyof typeof ROLE_LABEL]}</Badge>)}</td>
              <td>{email ? <a className="hover:underline" href={`mailto:${email.value}`}>{email.value}</a> : "—"}</td>
              <td>{phone ? <a className="hover:underline" href={`tel:${phone.value}`}>{phone.value}</a> : "—"}</td>
              {former && <td className="text-xs">{e.startDate ? fmtDate(e.startDate) : "?"} → {e.endDate ? fmtDate(e.endDate) : "?"}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
