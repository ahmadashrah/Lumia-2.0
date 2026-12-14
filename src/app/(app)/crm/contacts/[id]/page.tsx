import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getContact } from "@/modules/crm/contacts";
import { mergeHistory } from "@/modules/crm/merge";
import { projectsForContact } from "@/modules/crm/related";
import { can } from "@/modules/platform/permissions/check";
import { Badge, Card, DefinitionList, PageHeader, StatusBadge, Tabs, fmtDate, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { Picker } from "@/components/client/picker";
import { archiveContactAction, changeEmployerAction, crmCompanyLookupAction, updateContactAction } from "../../actions";
import { ContactFields } from "../../contact-form";
import { ROLE_LABEL } from "../../labels";
import { DocumentsCard, HistoryCard, ProjectsCard } from "../../shared";

export default async function ContactPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePagePermission("crm.read", "crm");
  const { id } = await params;
  const { tab = "overview" } = await searchParams;
  const c = await pageData(() => getContact(actor, id));
  if (c.status === "MERGED" && c.mergedIntoId) redirect(`/crm/contacts/${c.mergedIntoId}`);
  const edit = can(actor, "crm.edit") && c.status === "ACTIVE";
  const base = `/crm/contacts/${id}`;
  const [projects, merges] = await Promise.all([tab === "projects" ? pageData(() => projectsForContact(actor, id)) : Promise.resolve(null), pageData(() => mergeHistory(actor, id))]);
  return (
    <>
      <PageHeader
        back={{ href: "/crm/contacts", label: "Contacts" }}
        eyebrow={c.company ? <Link href={`/crm/companies/${c.company.id}`} className="hover:underline">{c.company.legalName}</Link> : "No current employer"}
        tone="crm"
        title={`${c.firstName} ${c.lastName}`}
        subtitle={[c.position, c.department].filter(Boolean).join(" · ") || undefined}
        actions={
          <>
            {c.roles.map((r) => <Badge key={r} tone="teal">{ROLE_LABEL[r]}</Badge>)}
            <StatusBadge status={c.status} />
            {can(actor, "crm.edit") && <ConfirmAction action={archiveContactAction} label={c.status === "ACTIVE" ? "Archive" : "Restore"} confirmText={c.status === "ACTIVE" ? "Archived contacts keep their history but cannot be linked to new projects." : "Make this contact active again."} fields={{ contactId: id, archive: c.status === "ACTIVE" ? "1" : "0" }} requireReason />}
          </>
        }
      />
      <Tabs
        active={tab}
        tabs={[
          { key: "overview", label: "Overview", href: base },
          { key: "employment", label: "Employment history", href: `${base}?tab=employment`, count: c.employments.length },
          { key: "history", label: "Relationship history", href: `${base}?tab=history`, count: c.interactions.length },
          { key: "documents", label: "Documents", href: `${base}?tab=documents`, count: c.documents.length },
          { key: "projects", label: "Projects", href: `${base}?tab=projects` },
        ]}
      />
      {tab === "overview" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
          <Card title="Contact details">
            {edit ? (
              <ActionForm action={updateContactAction}>
                <input type="hidden" name="contactId" value={id} />
                <input type="hidden" name="version" value={c.version} />
                <ContactFields v={c} />
                <p className="text-xs text-slate-500">To record a move to another company, use Employment history — the previous employer is kept.</p>
                <SubmitButton>Save changes</SubmitButton>
              </ActionForm>
            ) : (
              <DefinitionList items={[...c.channels.map((ch) => [ch.kind === "EMAIL" ? "Email" : ch.kind === "MOBILE" ? "Mobile" : "Phone", <span key={ch.id}>{ch.value}{ch.label && <span className="text-xs text-slate-500"> ({ch.label})</span>}</span>] as [string, React.ReactNode]), ["Notes", c.notes ?? "—"]]} />
            )}
          </Card>
          <Card title="Record">
            <DefinitionList items={[["Created", fmtDateTime(c.createdAt)], ["By", c.people.find((p) => p.id === c.createdById)?.name ?? "Unknown"], ["Last change", fmtDateTime(c.updatedAt)]]} />
            {merges.length > 0 && (
              <div className="mt-3 border-t border-slate-100 pt-3 text-xs dark:border-navy-800">
                <p className="font-semibold">Merged records</p>
                {merges.map((m) => <p key={m.id}>{(m.snapshot as { firstName?: string; lastName?: string }).firstName} {(m.snapshot as { lastName?: string }).lastName} — {fmtDate(m.mergedAt)}: {m.reason}</p>)}
              </div>
            )}
          </Card>
        </div>
      )}
      {tab === "employment" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <Card title="Employment history" subtitle="Records are closed, never overwritten, when the contact changes employer." padded={false}>
            <table className="table-base">
              <thead><tr><th>Company</th><th>Position</th><th>From</th><th>To</th><th>Note</th></tr></thead>
              <tbody>
                {c.employments.map((e) => (
                  <tr key={e.id}>
                    <td><Link className="font-medium hover:underline" href={`/crm/companies/${e.company.id}`}>{e.company.legalName}</Link>{e.current && <Badge tone="green" className="ms-2">Current</Badge>}</td>
                    <td>{[e.position, e.department].filter(Boolean).join(" · ") || "—"}</td>
                    <td>{e.startDate ? fmtDate(e.startDate) : "—"}</td>
                    <td>{e.endDate ? fmtDate(e.endDate) : e.current ? "Present" : "—"}</td>
                    <td className="text-xs">{e.note ?? ""}<span className="block text-slate-500">Recorded by {c.people.find((p) => p.id === e.recordedById)?.name ?? "Unknown"}</span></td>
                  </tr>
                ))}
                {c.employments.length === 0 && <tr><td colSpan={5} className="text-slate-500">No employer recorded.</td></tr>}
              </tbody>
            </table>
          </Card>
          {edit && (
            <Card title="Record employer change">
              <ActionForm action={changeEmployerAction}>
                <input type="hidden" name="contactId" value={id} />
                <label className="block"><span className="label">New employer</span><Picker name="companyId" lookup={crmCompanyLookupAction} placeholder="Search companies (empty = no employer)" /></label>
                <label className="block"><span className="label">Position</span><input name="position" className="input" /></label>
                <label className="block"><span className="label">Department</span><input name="department" className="input" /></label>
                <label className="block"><span className="label">Effective date</span><input type="date" name="effectiveDate" className="input" /></label>
                <label className="block"><span className="label">Note</span><input name="note" className="input" /></label>
                <SubmitButton>Record change</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>
      )}
      {tab === "history" && <HistoryCard items={c.interactions} people={c.people} target={{ contactId: id, path: base }} edit={edit} />}
      {tab === "documents" && <DocumentsCard docs={c.documents} target={{ contactId: id, path: base }} edit={edit} />}
      {tab === "projects" && <ProjectsCard projects={projects} />}
    </>
  );
}
