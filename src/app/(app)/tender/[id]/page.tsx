import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getTender, estimatorOptions, allowedTransitions, EDITABLE_STATUSES, STATUS_LABEL } from "@/modules/tender/tenders";
import { listTenderDocuments, FOLDERS, FOLDER_LABEL } from "@/modules/tender/documents";
import { listReminders } from "@/modules/tender/reminders";
import { countdown } from "@/modules/tender/calendar";
import { can } from "@/modules/platform/permissions/check";
import { isSwitchOn } from "@/modules/platform/switches/service";
import { CURRENCIES, formatMoney } from "@/lib/money";
import { formatInZone } from "@/lib/zoned-time";
import { Badge, Card, DefinitionList, EmptyState, Notice, PageHeader, StatusBadge, Tabs, Unavailable, fmtDate, fmtDateTime } from "@/components/ui";
import { FileLink } from "@/components/file-link";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { archiveDocumentAction, createRevisionAction, setStatusAction, updateTenderAction, uploadDocumentsAction } from "../actions";
import { TenderFields, dateInput } from "../tender-form";
import { activeAwardForTender } from "@/modules/tender/awards";
import { startAwardAction } from "../award-actions";
import { AWARD_STATUS_LABEL } from "../handover-labels";
import { contactCreationFromTenderAvailable } from "@/modules/crm/interface";
import { addClientContactAction } from "../actions";

export default async function TenderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePagePermission("tender.read", "tender");
  const { id } = await params;
  const { tab = "overview" } = await searchParams;
  const t = await pageData(() => getTender(actor, id));
  const base = `/tender/${id}`;
  const edit = can(actor, "tender.edit") && EDITABLE_STATUSES.includes(t.status);
  const [estimators, docs, reminders, remindersOn] = await Promise.all([
    pageData(() => estimatorOptions(actor)),
    tab === "documents" ? pageData(() => listTenderDocuments(actor, id)) : Promise.resolve([]),
    tab === "reminders" ? pageData(() => listReminders(actor, id)) : Promise.resolve([]),
    isSwitchOn("automation.tender.deadline_reminders"),
  ]);
  const award = tab === "overview" ? await pageData(() => activeAwardForTender(actor, id)) : null;
  const canCreateContact = tab === "overview" && edit && !!t.clientCompanyId && t.crmAvailable && (await contactCreationFromTenderAvailable(actor));
  const person = (uid: string | null) => (uid ? (t.people.find((p) => p.id === uid)?.name ?? "Unknown") : null);
  const msLeft = t.closingAt.getTime() - new Date().getTime();
  const transitions = can(actor, "tender.edit") ? allowedTransitions(t.status).filter((s) => s !== "WON") : [];
  const finals = t.estimates.filter((e) => e.status === "FINAL");
  const siblings = t.opportunity.tenders.filter((x) => x.id !== t.id);
  return (
    <>
      <PageHeader
        back={{ href: "/tender/list", label: "Tenders" }}
        tone="tender"
        eyebrow={<span className="font-mono">{t.code}</span>}
        title={t.opportunity.projectName}
        subtitle={[t.opportunity.addressLine1, t.opportunity.city].filter(Boolean).join(", ") || undefined}
        actions={<StatusBadge status={t.status} label={STATUS_LABEL[t.status]} />}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <span>Closes <strong>{formatInZone(t.closingAt, t.closingTimezone)}</strong> ({t.closingTimezone})</span>
        {["INVITED", "IN_PROGRESS"].includes(t.status) && <Badge tone={msLeft < 0 ? "red" : msLeft < 2 * 86_400_000 ? "amber" : "gray"}>{countdown(msLeft)}</Badge>}
        {t.submittedPrice && t.submittedCurrency && <Badge tone="blue">Submitted {formatMoney(t.submittedPrice, t.submittedCurrency)}</Badge>}
      </div>
      <Tabs
        active={tab}
        tabs={[
          { key: "overview", label: "Overview", href: base },
          { key: "documents", label: "Documents", href: `${base}?tab=documents` },
          { key: "estimates", label: "Estimates", href: `${base}?tab=estimates`, count: t.estimates.length },
          { key: "reminders", label: "Reminders", href: `${base}?tab=reminders` },
          { key: "history", label: "Status history", href: `${base}?tab=history`, count: t.statusLog.length },
        ]}
      />
      {tab === "overview" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <Card title="Invitation details">
            {edit ? (
              <ActionForm action={updateTenderAction} className="space-y-4">
                <input type="hidden" name="tenderId" value={id} />
                <input type="hidden" name="version" value={t.version} />
                <TenderFields
                  crmAvailable={t.crmAvailable}
                  estimators={estimators}
                  v={{
                    clientCompany: t.company ? { id: t.company.id, label: t.company.name } : t.clientCompanyId ? { id: t.clientCompanyId, label: "(unavailable)" } : null,
                    clientContact: t.contact ? { id: t.contact.id, label: t.contact.name } : t.clientContactId ? { id: t.clientContactId, label: "(unavailable)" } : null,
                    estimatorId: t.estimatorId, invitationDate: dateInput(t.invitationDate), closingLocal: t.closingLocalInput, closingTimezone: t.closingTimezone, closingAmbiguity: t.closingAmbiguityInput, siteVisitLocal: t.siteVisitLocalInput,
                    siteVisitNotes: t.siteVisitNotes, expectedStart: dateInput(t.expectedStart), expectedEnd: dateInput(t.expectedEnd), scope: t.scope, notes: t.notes,
                  }}
                />
                <SubmitButton>Save changes</SubmitButton>
              </ActionForm>
            ) : (
              <DefinitionList
                items={[
                  ["Client", t.clientCompanyId ? (t.crmAvailable ? (t.company?.name ?? "Unknown") : <Unavailable reason="CRM lookup is switched off" />) : "—"],
                  ["Client estimator", t.clientContactId ? (t.crmAvailable ? (t.contact?.name ?? "Unknown") : <Unavailable reason="CRM lookup is switched off" />) : "—"],
                  ["Estimator", person(t.estimatorId) ?? "Unassigned"],
                  ["Invitation date", t.invitationDate ? fmtDate(t.invitationDate) : "—"],
                  ["Site visit", t.siteVisitAt ? `${formatInZone(t.siteVisitAt, t.closingTimezone)}${t.siteVisitNotes ? ` — ${t.siteVisitNotes}` : ""}` : "—"],
                  ["Expected construction", t.expectedStart || t.expectedEnd ? `${t.expectedStart ? fmtDate(t.expectedStart) : "?"} → ${t.expectedEnd ? fmtDate(t.expectedEnd) : "?"}` : "—"],
                  ["Scope", t.scope ? <span className="whitespace-pre-line">{t.scope}</span> : "—"],
                  ["Notes", t.notes ? <span className="whitespace-pre-line">{t.notes}</span> : "—"],
                  ["Awarded value", t.awardedValue && t.awardedCurrency ? formatMoney(t.awardedValue, t.awardedCurrency) : "—"],
                ]}
              />
            )}
          </Card>
          <div className="space-y-6">
            {t.crmAvailable && (t.company || t.contact) && (
              <Card title="Client contact">
                <DefinitionList items={[["Company", t.company ? <Link className="hover:underline" href={`/crm/companies/${t.company.id}`}>{t.company.name}</Link> : "—"], ["Estimator", t.contact ? <Link className="hover:underline" href={`/crm/contacts/${t.contact.id}`}>{t.contact.name}</Link> : "—"], ["Email", t.contact?.email ?? "—"], ["Phone", t.contact?.phone ?? "—"]]} />
              </Card>
            )}
            {canCreateContact && (
              <Card title={t.clientContactId ? "Replace client estimator" : "Client estimator not in CRM?"} subtitle={`Create the contact in CRM under ${t.company?.name ?? "the client company"} and set it on this tender.`}>
                <details>
                  <summary className="cursor-pointer text-sm font-medium text-blue-700 dark:text-blue-300">Add a new CRM contact</summary>
                  <ActionForm action={addClientContactAction} className="mt-3 space-y-3">
                    <input type="hidden" name="tenderId" value={id} />
                    <input type="hidden" name="version" value={t.version} />
                    <div className="grid grid-cols-2 gap-2">
                      <label><span className="label">First name *</span><input name="firstName" className="input" required maxLength={100} /></label>
                      <label><span className="label">Last name *</span><input name="lastName" className="input" required maxLength={100} /></label>
                    </div>
                    <label className="block"><span className="label">Position</span><input name="position" className="input" maxLength={150} /></label>
                    <label className="block"><span className="label">Email</span><input name="email" type="email" className="input" maxLength={200} /></label>
                    <label className="block"><span className="label">Phone</span><input name="phone" type="tel" className="input" maxLength={60} /></label>
                    <label className="block"><span className="label">Reason, only if warned about a possible duplicate</span><input name="duplicateOverrideReason" className="input" maxLength={500} /></label>
                    <SubmitButton size="sm" pendingLabel="Creating…">Create contact in CRM</SubmitButton>
                  </ActionForm>
                </details>
              </Card>
            )}
            {award && (award.latest || (t.status === "SUBMITTED" && can(actor, "tender.award"))) && (
              <Card title="Award & handover">
                {award.latest ? (
                  <div className="space-y-2 text-sm">
                    <p>
                      Latest award: <StatusBadge status={award.latest.status} label={AWARD_STATUS_LABEL[award.latest.status]} />
                      {award.latest.companyReference && <span className="ml-2 font-mono text-xs">{award.latest.companyReference}</span>}
                    </p>
                    {award.count > 1 && <p className="text-xs text-slate-500">{award.count} award records (including cancelled).</p>}
                    <Link className="text-blue-700 hover:underline dark:text-blue-300" href={`${base}/award`}>Open award &amp; handover</Link>
                  </div>
                ) : null}
                {!award.active && t.status === "SUBMITTED" && can(actor, "tender.award") && (
                  <ActionForm action={startAwardAction} className="mt-3 space-y-2">
                    <input type="hidden" name="tenderId" value={id} />
                    <p className="text-sm text-slate-600 dark:text-slate-300">Record that this tender was awarded. Nothing is handed over until you confirm the award.</p>
                    <SubmitButton>Start award</SubmitButton>
                  </ActionForm>
                )}
              </Card>
            )}
            {transitions.length > 0 && (
              <Card title="Change status">
                <ActionForm action={setStatusAction} className="space-y-3">
                  <input type="hidden" name="tenderId" value={id} />
                  <label className="block"><span className="label">New status</span>
                    <select name="status" className="input" required defaultValue="">
                      <option value="" disabled>Choose…</option>
                      {transitions.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                    </select>
                  </label>
                  {transitions.includes("SUBMITTED") && (
                    <label className="block"><span className="label">Submitted revision (required for “Submitted”)</span>
                      <select name="revisionId" className="input" defaultValue="">
                        <option value="">—</option>
                        {finals.map((e) => <option key={e.id} value={e.id}>Rev {e.revision} — {e.bidPrice ? formatMoney(e.bidPrice, e.currency) : "?"}</option>)}
                      </select>
                    </label>
                  )}
                  <label className="block"><span className="label">Reason / note</span><input name="reason" className="input" /></label>
                  <SubmitButton variant="secondary">Update status</SubmitButton>
                  <p className="text-xs text-slate-500">“Won” is recorded only through the award workflow. Declined, cancelled, lost and re-opened need a reason.</p>
                </ActionForm>
              </Card>
            )}
            <Card title="Same project" subtitle="Other contractors' invitations for this project. Documents and pricing stay separate.">
              {siblings.length === 0 ? <p className="text-sm text-slate-500">No other invitations.</p> : (
                <ul className="space-y-1 text-sm">
                  {siblings.map((x) => (
                    <li key={x.id} className="flex items-center justify-between gap-2">
                      <Link href={`/tender/${x.id}`} className="hover:underline"><span className="font-mono text-xs">{x.code}</span> {x.clientCompanyId ? (t.siblingCompanies === null ? "(client unavailable)" : (t.siblingCompanies?.get(x.clientCompanyId)?.name ?? "Unknown")) : "No client"}</Link>
                      <StatusBadge status={x.status} label={STATUS_LABEL[x.status]} />
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3 flex gap-3 text-sm">
                <Link className="text-blue-700 hover:underline dark:text-blue-300" href={`/tender/opportunities/${t.opportunityId}`}>Project details</Link>
                {can(actor, "tender.edit") && <Link className="text-blue-700 hover:underline dark:text-blue-300" href={`/tender/new?opportunityId=${t.opportunityId}`}>Add another contractor&apos;s invitation</Link>}
              </div>
            </Card>
            <Card title="Record">
              <DefinitionList items={[["Created", fmtDateTime(t.createdAt)], ["By", person(t.createdById) ?? "Unknown"], ["Last change", fmtDateTime(t.updatedAt)], ...(t.duplicateOverrideReason ? [["Second invitation reason", t.duplicateOverrideReason] as [string, string]] : [])]} />
            </Card>
          </div>
        </div>
      )}
      {tab === "documents" && (
        <div className="space-y-6">
          {can(actor, "tender.edit") && t.status !== "ARCHIVED" && (
            <Card title="Upload documents" subtitle="Select several files at once. A file with the same name as an existing document in the folder becomes its next version.">
              <ActionForm action={uploadDocumentsAction} resetOnSuccess className="grid gap-3 sm:grid-cols-[200px_1fr]">
                <input type="hidden" name="tenderId" value={id} />
                <label className="block"><span className="label">Folder</span>
                  <select name="folder" className="input" required>{FOLDERS.map((f) => <option key={f} value={f}>{FOLDER_LABEL[f]}</option>)}</select>
                </label>
                <label className="block"><span className="label">Files</span><input type="file" name="files" multiple required className="input" /></label>
                <label className="block sm:col-span-2"><span className="label">Version note (optional)</span><input name="notes" className="input" /></label>
                <div><SubmitButton>Upload</SubmitButton></div>
              </ActionForm>
            </Card>
          )}
          {docs.length === 0 ? <EmptyState title="No documents yet" /> : FOLDERS.filter((f) => docs.some((d) => d.folder === f)).map((f) => (
            <Card key={f} title={FOLDER_LABEL[f]} padded={false}>
              <table className="table-base">
                <thead><tr><th>Document</th><th>Latest version</th><th>Uploaded</th><th /></tr></thead>
                <tbody>
                  {docs.filter((d) => d.folder === f).map((d) => {
                    const latest = d.versions[0];
                    return (
                      <tr key={d.id} className={d.archived ? "opacity-60" : ""}>
                        <td>
                          <span className="font-medium">{d.title}</span>{d.archived && <Badge className="ms-2">Archived</Badge>}
                          {d.versions.length > 1 && (
                            <details className="mt-1 text-xs">
                              <summary className="cursor-pointer text-slate-500">{d.versions.length - 1} earlier version(s)</summary>
                              <ul className="mt-1 space-y-1">{d.versions.slice(1).map((v) => <li key={v.id} className="flex items-center gap-2">v{v.version} · {fmtDateTime(v.uploadedAt)} · {v.uploadedBy}{v.file && <FileLink file={v.file} compact />}</li>)}</ul>
                            </details>
                          )}
                        </td>
                        <td className="text-sm">v{latest.version}{latest.notes && <span className="block text-xs text-slate-500">{latest.notes}</span>}</td>
                        <td className="text-xs">{fmtDateTime(latest.uploadedAt)}<span className="block">{latest.uploadedBy}</span></td>
                        <td className="text-end">
                          <span className="inline-flex items-center gap-2">
                            {latest.file ? <FileLink file={latest.file} compact /> : <Unavailable reason="File missing" />}
                            {can(actor, "tender.edit") && <ConfirmAction action={archiveDocumentAction} label={d.archived ? "Restore" : "Archive"} confirmText={d.archived ? "Restore this document?" : "Archive this document? It stays in history and can be restored."} fields={{ documentId: d.id, tenderId: id, archive: d.archived ? "0" : "1" }} requireReason />}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          ))}
        </div>
      )}
      {tab === "estimates" && (
        <div className="space-y-6">
          {can(actor, "tender.estimate.edit") && ["INVITED", "IN_PROGRESS", "SUBMITTED"].includes(t.status) && (
            <Card title="New estimate revision" subtitle={t.estimates.length ? "Copies the latest revision. Earlier revisions are never changed." : "Choose the currency of the bid. There is no default currency."}>
              <ActionForm action={createRevisionAction} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="tenderId" value={id} />
                {t.estimates.length === 0 && (
                  <label className="block"><span className="label">Currency *</span>
                    <select name="currency" required defaultValue="" className="input"><option value="" disabled>Choose…</option>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
                  </label>
                )}
                <SubmitButton>Create revision {t.estimates.length + 1}</SubmitButton>
              </ActionForm>
            </Card>
          )}
          <Card title="Revisions" padded={false}>
            {t.estimates.length === 0 ? <div className="p-5"><EmptyState title="No estimates yet" /></div> : (
              <table className="table-base">
                <thead><tr><th>Revision</th><th>Status</th><th>Total cost</th><th>Bid price</th><th>Finalized</th></tr></thead>
                <tbody>
                  {t.estimates.map((e) => (
                    <tr key={e.id}>
                      <td><Link href={`/tender/estimates/${e.id}`} className="font-medium hover:underline">Revision {e.revision}</Link>{t.submittedRevisionId === e.id && <Badge tone="blue" className="ms-2">Submitted</Badge>}</td>
                      <td><StatusBadge status={e.status} /></td>
                      <td className="text-sm">{e.totalCost ? formatMoney(e.totalCost, e.currency) : "—"}</td>
                      <td className="text-sm">{e.bidPrice ? formatMoney(e.bidPrice, e.currency) : "—"}</td>
                      <td className="text-xs">{e.finalizedAt ? fmtDateTime(e.finalizedAt) : "Draft"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}
      {tab === "reminders" && (
        <div className="space-y-4">
          {!remindersOn && <Notice tone="info" title="Reminder sending is switched off">Reminders are planned below but are not sent until the CEO enables “Tender deadline reminders”. Changing the deadline, site visit, estimator or status recalculates them.</Notice>}
          <Card title="Planned reminders" padded={false} actions={<Link className="text-sm text-blue-700 hover:underline dark:text-blue-300" href="/tender/reminders">Reminder rules</Link>}>
            {reminders.length === 0 ? <div className="p-5"><EmptyState title="No reminders">No active rule applies, or the deadline is too close or has passed.</EmptyState></div> : (
              <table className="table-base">
                <thead><tr><th>Due</th><th>Rule</th><th>To</th><th>Channel</th><th>Status</th></tr></thead>
                <tbody>
                  {reminders.map((r) => (
                    <tr key={r.id} className={r.status === "CANCELLED" ? "opacity-60" : ""}>
                      <td className="text-sm">{formatInZone(r.dueAt, t.closingTimezone)}</td>
                      <td className="text-sm">{r.ruleName}<span className="block text-xs text-slate-500">{r.kind === "SITE_VISIT" ? "Site visit" : "Submission deadline"}</span></td>
                      <td className="text-sm">{r.recipientName}</td>
                      <td className="text-sm">{r.channel === "SMS" ? "SMS" : "Email"}</td>
                      <td><StatusBadge status={r.status} />{r.statusReason && <span className="block text-xs text-slate-500">{r.statusReason}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}
      {tab === "history" && (
        <Card title="Status history" padded={false}>
          {t.statusLog.length === 0 ? <div className="p-5"><EmptyState title="No status changes yet" /></div> : (
            <table className="table-base">
              <thead><tr><th>When</th><th>Change</th><th>By</th><th>Reason</th></tr></thead>
              <tbody>
                {t.statusLog.map((s) => (
                  <tr key={s.id}>
                    <td className="text-xs">{fmtDateTime(s.changedAt)}</td>
                    <td className="text-sm">{STATUS_LABEL[s.fromStatus]} → {STATUS_LABEL[s.toStatus]}</td>
                    <td className="text-sm">{person(s.changedById)}</td>
                    <td className="text-sm">{s.reason ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}
    </>
  );
}
