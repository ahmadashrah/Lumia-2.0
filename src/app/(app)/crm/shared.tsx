import Link from "next/link";
import { Badge, Card, EmptyState, StatusBadge, Unavailable, fmtDate, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { FileLink } from "@/components/file-link";
import { Picker } from "@/components/client/picker";
import { INTERACTION_KINDS, DOC_CATEGORIES } from "@/modules/crm/records";
import type { OpsProjectRef } from "@/modules/ops/interface";
import type { TenderRef } from "@/modules/tender/interface";
import { dec, formatMoney } from "@/lib/money";
import { addInteractionAction, crmDocumentLookupAction, linkDocumentAction, unlinkDocumentAction, uploadDocumentAction } from "./actions";
import { INTERACTION_LABEL } from "./labels";

type Target = { companyId?: string; contactId?: string; path: string };

export function HistoryCard({ items, people, target, edit }: {
  items: Array<{ id: string; kind: string; occurredAt: Date; summary: string; createdById: string; createdAt: Date; contact?: { id: string; firstName: string; lastName: string } | null; company?: { id: string; legalName: string } | null }>;
  people: Array<{ id: string; name: string }>;
  target: Target;
  edit: boolean;
}) {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <Card title="Relationship history" subtitle="Entries are permanent. Add a new entry to correct or update information." padded={false}>
        {items.length === 0 ? (
          <div className="p-5"><EmptyState title="No history yet" /></div>
        ) : (
          <ol className="divide-y divide-slate-100 dark:divide-navy-800">
            {items.map((i) => (
              <li key={i.id} className="px-5 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="teal">{INTERACTION_LABEL[i.kind] ?? i.kind}</Badge>
                  <span className="font-medium">{fmtDateTime(i.occurredAt)}</span>
                  {i.contact && <Link className="text-crm hover:underline" href={`/crm/contacts/${i.contact.id}`}>{i.contact.firstName} {i.contact.lastName}</Link>}
                  {i.company && <Link className="text-crm hover:underline" href={`/crm/companies/${i.company.id}`}>{i.company.legalName}</Link>}
                </div>
                <p className="mt-1 whitespace-pre-line" dir="auto">{i.summary}</p>
                <p className="mt-1 text-xs text-slate-500">Recorded by {people.find((p) => p.id === i.createdById)?.name ?? "Unknown"} · {fmtDateTime(i.createdAt)}</p>
              </li>
            ))}
          </ol>
        )}
      </Card>
      {edit && (
        <Card title="Add to history">
          <ActionForm action={addInteractionAction} resetOnSuccess>
            {target.companyId && <input type="hidden" name="companyId" value={target.companyId} />}
            {target.contactId && <input type="hidden" name="contactId" value={target.contactId} />}
            <input type="hidden" name="path" value={target.path} />
            <div className="grid grid-cols-2 gap-2">
              <label className="block"><span className="label">Type</span><select name="kind" className="input">{INTERACTION_KINDS.map((k) => <option key={k} value={k}>{INTERACTION_LABEL[k]}</option>)}</select></label>
              <label className="block"><span className="label">When</span><input type="datetime-local" name="occurredAt" defaultValue={local} max={local} required className="input" /></label>
            </div>
            <label className="block"><span className="label">What happened</span><textarea name="summary" required minLength={2} rows={4} className="input" /></label>
            <SubmitButton>Add entry</SubmitButton>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}

export function DocumentsCard({ docs, target, edit }: {
  docs: Array<{ linkId: string; id: string; title: string; category: string; documentDate: Date | null; notes: string | null; uploadedAt: Date; file: { id: string; originalName: string; mimeType: string; sizeBytes: number; scanStatus: string } | null; linkedTo?: number }>;
  target: Target;
  edit: boolean;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <Card title="Documents" subtitle="Historical uploads — reference only, not authoritative. Authoritative estimates, awards and invoices live in Tender and Finance." padded={false}>
        {docs.length === 0 ? (
          <div className="p-5"><EmptyState title="No documents linked" /></div>
        ) : (
          <table className="table-base">
            <thead><tr><th>Title</th><th>Category</th><th>Dated</th><th>File</th><th /></tr></thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.linkId}>
                  <td><span className="font-medium">{d.title}</span> <Badge tone="amber">Historical</Badge>{d.linkedTo && d.linkedTo > 1 ? <span className="block text-xs text-slate-500">Linked to {d.linkedTo} profiles (stored once)</span> : null}{d.notes && <span className="block text-xs text-slate-500">{d.notes}</span>}</td>
                  <td>{d.category}</td>
                  <td>{d.documentDate ? fmtDate(d.documentDate) : "—"}</td>
                  <td>{d.file ? <FileLink file={d.file} compact /> : <Unavailable reason="File record missing" />}</td>
                  <td className="text-end">{edit && <ConfirmAction action={unlinkDocumentAction} label="Unlink" confirmText="Removes the document from this profile only. The document stays stored and linked elsewhere." fields={{ linkId: d.linkId, path: target.path }} requireReason />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {edit && (
        <div className="space-y-6">
          <Card title="Upload document">
            <ActionForm action={uploadDocumentAction} resetOnSuccess>
              {target.companyId && <input type="hidden" name="companyId" value={target.companyId} />}
              {target.contactId && <input type="hidden" name="contactId" value={target.contactId} />}
              <input type="hidden" name="path" value={target.path} />
              <label className="block"><span className="label">Title *</span><input name="title" required className="input" /></label>
              <label className="block"><span className="label">Category</span><select name="category" className="input">{DOC_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label className="block"><span className="label">Document date</span><input type="date" name="documentDate" className="input" /></label>
              <label className="block"><span className="label">Notes</span><input name="notes" className="input" /></label>
              <input type="file" name="file" required className="block text-sm" />
              <p className="text-xs text-slate-500">If the same file is already stored in CRM, it is linked instead of stored twice.</p>
              <SubmitButton>Upload</SubmitButton>
            </ActionForm>
          </Card>
          <Card title="Link an existing document">
            <ActionForm action={linkDocumentAction} resetOnSuccess>
              {target.companyId && <input type="hidden" name="companyId" value={target.companyId} />}
              {target.contactId && <input type="hidden" name="contactId" value={target.contactId} />}
              <input type="hidden" name="path" value={target.path} />
              <Picker name="documentId" lookup={crmDocumentLookupAction} placeholder="Search document titles" required />
              <SubmitButton variant="secondary">Link</SubmitButton>
            </ActionForm>
          </Card>
        </div>
      )}
    </div>
  );
}

export function ProjectsCard({ projects, title = "Operations projects" }: { projects: OpsProjectRef[] | null; title?: string }) {
  return (
    <Card title={title} subtitle="Read-only, from System A through the authorized A ↔ B interface." padded={false}>
      {projects === null ? (
        <div className="p-5"><Unavailable reason="Operations or the A ↔ B integration is switched off." /></div>
      ) : projects.length === 0 ? (
        <div className="p-5"><EmptyState title="No linked projects" /></div>
      ) : (
        <table className="table-base">
          <thead><tr><th>Project</th><th>Reference</th><th>Role</th><th>Status</th></tr></thead>
          <tbody>
            {projects.map((p, i) => (
              <tr key={`${p.id}-${i}`} className={p.removed ? "opacity-60" : ""}>
                <td><Link className="font-medium hover:underline" href={`/ops/projects/${p.id}`}>{p.name}</Link><span className="block text-xs text-slate-500">{p.code}</span></td>
                <td className="font-mono text-xs">{p.reference ?? "—"}</td>
                <td>{p.role ? (p.role === "PROJECT_MANAGER" ? "Project manager" : "Superintendent") : "Client"}{p.removed && <span className="block text-xs">(no longer linked)</span>}</td>
                <td><StatusBadge status={p.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export function TendersCard({ tenders }: { tenders: TenderRef[] | null }) {
  return (
    <Card title="Tenders" subtitle="Read-only, from System C through the authorized C → B interface." padded={false}>
      {tenders === null ? (
        <div className="p-5"><Unavailable reason="Tender & Estimating or the C → B integration is switched off." /></div>
      ) : tenders.length === 0 ? (
        <div className="p-5"><EmptyState title="No tenders from this company" /></div>
      ) : (
        <table className="table-base">
          <thead><tr><th>Tender</th><th>Closing</th><th>Submitted</th><th>Awarded</th><th>Status</th></tr></thead>
          <tbody>
            {tenders.map((t) => (
              <tr key={t.id}>
                <td><Link className="font-medium hover:underline" href={`/tender/${t.id}`}>{t.projectName}</Link><span className="block font-mono text-xs text-slate-500">{t.code}</span></td>
                <td className="text-sm">{fmtDate(t.closingAt)}</td>
                <td className="text-sm">{t.submittedPrice && t.submittedCurrency ? formatMoney(t.submittedPrice, t.submittedCurrency) : "—"}</td>
                <td className="text-sm">{t.awardedValue && t.awardedCurrency ? formatMoney(t.awardedValue, t.awardedCurrency) : "—"}</td>
                <td><StatusBadge status={t.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

type InvoiceRefRow = { id: string; invoiceNumber: string; issueDate: Date; dueDate: Date | null; currency: string; total: string; status: string; balance: string; projectId: string; projectName: string; projectReference: string | null };
export function InvoicesCard({ invoices, linkable }: { invoices: InvoiceRefRow[] | null; linkable: boolean }) {
  return (
    <Card title="Client invoices" subtitle="Read-only financial references from System D through the authorized D → B interface." padded={false}>
      {invoices === null ? (
        <div className="p-5"><Unavailable reason="Finance or the D → B integration is switched off." /></div>
      ) : invoices.length === 0 ? (
        <div className="p-5"><EmptyState title="No invoices recorded for this company" /></div>
      ) : (
        <table className="table-base">
          <thead><tr><th>Invoice</th><th>Project</th><th>Issued</th><th className="text-end">Total</th><th className="text-end">Balance</th><th>Status</th></tr></thead>
          <tbody>
            {invoices.map((v) => (
              <tr key={v.id}>
                <td className="font-mono text-sm">{v.invoiceNumber}</td>
                <td>{linkable ? <Link className="hover:underline" href={`/finance/projects/${v.projectId}?tab=invoices`}>{v.projectName}</Link> : v.projectName}{v.projectReference && <span className="block font-mono text-xs text-slate-500">{v.projectReference}</span>}</td>
                <td className="text-sm">{fmtDate(v.issueDate)}{v.dueDate && <span className="block text-xs text-slate-500">due {fmtDate(v.dueDate)}</span>}</td>
                <td className="text-end tabular-nums">{formatMoney(v.total, v.currency)}</td>
                <td className="text-end tabular-nums">{formatMoney(v.balance, v.currency)}</td>
                <td><StatusBadge status={v.status === "VOID" ? "VOID" : dec(v.balance).isZero() ? "PAID" : "OPEN"} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
