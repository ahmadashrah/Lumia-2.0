import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { activeAwardForTender, getAward, AWARD_DOC_KINDS, HANDOVER_META } from "@/modules/tender/awards";
import { FOLDER_LABEL } from "@/modules/tender/documents";
import { can } from "@/modules/platform/permissions/check";
import { CURRENCIES, formatMoney } from "@/lib/money";
import { toDateOnlyString } from "@/lib/dates";
import { Unavailable, Badge, Card, DefinitionList, EmptyState, Notice, PageHeader, StatusBadge, fmtDate, fmtDateTime } from "@/components/ui";
import { FileLink } from "@/components/file-link";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { Picker } from "@/components/client/picker";
import * as A from "../../award-actions";
import { AWARD_STATUS_LABEL, DEPARTMENT_LABEL, OP_STATUS_LABEL } from "../../handover-labels";

function Step({ n, title, done, children, subtitle }: { n: number; title: string; done: boolean; subtitle?: string; children: React.ReactNode }) {
  return (
    <Card
      title={<span className="flex items-center gap-2"><span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${done ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-700 dark:bg-navy-700 dark:text-slate-200"}`}>{done ? "✓" : n}</span>{title}</span>}
      subtitle={subtitle}
    >
      {children}
    </Card>
  );
}

export default async function AwardPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("tender.read", "tender");
  const { id: tenderId } = await params;
  const { active, latest } = await pageData(() => activeAwardForTender(actor, tenderId));
  const award = active ?? latest;
  if (!award) redirect(`/tender/${tenderId}`);
  return <AwardView actor={actor} awardId={award.id} tenderId={tenderId} />;
}

async function AwardView({ actor, awardId, tenderId }: { actor: Awaited<ReturnType<typeof requirePagePermission>>; awardId: string; tenderId: string }) {
  const a = await pageData(() => getAward(actor, awardId));
  const t = a.tender;
  const canAward = can(actor, "tender.award");
  const draft = a.status === "DRAFT" && canAward;
  const who = (u: string | null) => (u ? (a.people.find((p) => p.id === u)?.name ?? "Unknown") : "—");
  const hidden = { awardId: a.id, tenderId };
  const ready = Object.keys(a.readiness).length === 0;
  const dup = a.duplicate;
  const hasDup = !!dup && ((dup.opsProjects?.length ?? 0) > 0 || dup.overlappingAwards.length > 0);
  const step2done = !!(a.awardedValue && a.currency && a.scope && a.clientName && a.addressLine1 && a.city);
  return (
    <>
      <PageHeader
        tone="tender"
        back={{ href: `/tender/${tenderId}`, label: t.code }}
        eyebrow="Award & handover"
        title={t.opportunity.projectName}
        subtitle={a.companyReference ? `Permanent reference ${a.companyReference}` : "The permanent company reference is assigned when the handover is confirmed."}
        actions={
          <>
            <StatusBadge status={a.status} label={AWARD_STATUS_LABEL[a.status]} />
            {canAward && a.status !== "CANCELLED" && <ConfirmAction action={A.cancelAwardAction} variant="danger" label="Cancel award" confirmText={a.status === "CONFIRMED" ? "Cancel this confirmed award? Pending handover operations are cancelled; records already delivered to Operations, Finance and CRM are kept and must be handled by those departments. The reference is never reused." : "Discard this award preparation? It stays in the history."} requireReason fields={hidden} />}
          </>
        }
      />
      {a.status === "CANCELLED" && <Notice tone="warn" title="Award cancelled">{fmtDateTime(a.cancelledAt)} by {who(a.cancelledById)}: {a.cancelReason}. All information below is kept as history.</Notice>}
      {a.otherAwards.length > 0 && (
        <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">Other awards for this tender: {a.otherAwards.map((o) => <span key={o.id} className="me-2"><Badge>{AWARD_STATUS_LABEL[o.status]}{o.companyReference ? ` ${o.companyReference}` : ""}</Badge></span>)}</p>
      )}

      {a.status === "CONFIRMED" || a.status === "CANCELLED" ? (
        a.operations.length > 0 && (
          <Card title="Handover operations" subtitle="Each operation is tracked separately. Receivers are idempotent: running an operation again never creates duplicates." padded={false} className="mb-6">
            <table className="table-base">
              <thead><tr><th>Operation</th><th>Receiving department</th><th>Status</th><th>Result</th><th>Receipt</th><th /></tr></thead>
              <tbody>
                {a.operations.map((o) => (
                  <tr key={o.id}>
                    <td className="font-medium">{HANDOVER_META[o.kind].label}</td>
                    <td className="text-sm">{DEPARTMENT_LABEL[o.department]}</td>
                    <td><StatusBadge status={o.status} label={OP_STATUS_LABEL[o.status]} />{o.statusReason && <span className="block max-w-xs text-xs text-slate-500">{o.statusReason}</span>}</td>
                    <td className="text-sm">{o.resultLabel ?? "—"}{o.completedAt && <span className="block text-xs text-slate-500">{fmtDateTime(o.completedAt)}</span>}</td>
                    <td className="text-sm">{!o.receiptRequired ? "—" : o.receivedAt ? <><Badge tone="green">Acknowledged</Badge><span className="block text-xs text-slate-500">{who(o.receivedById)} · {fmtDateTime(o.receivedAt)}</span></> : o.status === "SUCCEEDED" ? <Badge tone="amber">Awaiting {DEPARTMENT_LABEL[o.department]}</Badge> : "—"}</td>
                    <td className="text-end">
                      {canAward && a.status === "CONFIRMED" && ["WAITING_MANUAL", "FAILED", "SUSPENDED"].includes(o.status) && (
                        <ConfirmAction action={A.runOperationAction} variant="primary" label={o.status === "WAITING_MANUAL" ? "Run now" : "Run again"} confirmText={`Run “${HANDOVER_META[o.kind].label}” now? It is executed on your authority (the automation is not used).`} fields={{ ...hidden, opId: o.id }} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Step n={1} title="Client PO or award documentation" done={a.documents.length > 0} subtitle="Required before the handover can be confirmed.">
            {a.documents.length === 0 ? <p className="text-sm text-slate-500">No award documents yet.</p> : (
              <ul className="mb-3 space-y-1 text-sm">
                {a.documents.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2">
                    <Badge>{AWARD_DOC_KINDS[d.kind as keyof typeof AWARD_DOC_KINDS] ?? d.kind}</Badge>
                    <span>{d.title}</span>
                    {a.fileMap.get(d.fileId) ? <FileLink file={a.fileMap.get(d.fileId)!} compact /> : <Unavailable reason="File unavailable" />}
                    {draft && <ConfirmAction action={A.removeAwardDocAction} label="Remove" confirmText="Remove this document from the award?" fields={{ ...hidden, documentId: d.id }} />}
                  </li>
                ))}
              </ul>
            )}
            {draft && (
              <ActionForm action={A.uploadAwardDocsAction} resetOnSuccess className="grid gap-3 sm:grid-cols-[200px_1fr_auto] sm:items-end">
                <input type="hidden" name="awardId" value={a.id} /><input type="hidden" name="tenderId" value={tenderId} />
                <label className="block"><span className="label">Type</span><select name="kind" className="input">{Object.entries(AWARD_DOC_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                <label className="block"><span className="label">Files</span><input type="file" name="files" multiple className="input" /></label>
                <SubmitButton variant="secondary">Upload</SubmitButton>
              </ActionForm>
            )}
          </Step>

          <Step n={2} title="Confirm awarded pricing, scope, client and address" done={step2done}>
            {draft ? (
              <ActionForm action={A.saveAwardDetailsAction} className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="awardId" value={a.id} /><input type="hidden" name="tenderId" value={tenderId} /><input type="hidden" name="version" value={a.version} />
                <label className="block"><span className="label">Awarded value *</span><input name="awardedValue" required inputMode="decimal" defaultValue={a.awardedValue?.toFixed(2) ?? ""} className="input" /></label>
                <label className="block"><span className="label">Currency *</span><select name="currency" required defaultValue={a.currency ?? ""} className="input"><option value="" disabled>Choose…</option>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
                {t.submittedPrice && t.submittedCurrency && <p className="text-xs text-slate-500 sm:col-span-2">Submitted price: {formatMoney(t.submittedPrice, t.submittedCurrency)}. Enter the value actually awarded.</p>}
                <label className="block sm:col-span-2"><span className="label">Awarded scope *</span><textarea name="scope" rows={3} defaultValue={a.scope ?? ""} className="input" /></label>
                <label className="block"><span className="label">Client *</span><input name="clientName" defaultValue={a.clientName ?? ""} className="input" /></label>
                <label className="block"><span className="label">Project / site name</span><input name="siteName" defaultValue={a.siteName ?? ""} className="input" /></label>
                <label className="block"><span className="label">Address *</span><input name="addressLine1" defaultValue={a.addressLine1 ?? ""} className="input" /></label>
                <label className="block"><span className="label">Address line 2</span><input name="addressLine2" defaultValue={a.addressLine2 ?? ""} className="input" /></label>
                <label className="block"><span className="label">City *</span><input name="city" defaultValue={a.city ?? ""} className="input" /></label>
                <div className="grid grid-cols-2 gap-3"><label className="block"><span className="label">Province</span><input name="region" defaultValue={a.region ?? ""} className="input" /></label><label className="block"><span className="label">Postal code</span><input name="postalCode" defaultValue={a.postalCode ?? ""} className="input" /></label></div>
                <label className="block"><span className="label">Client PO number</span><input name="clientPoNumber" defaultValue={a.clientPoNumber ?? ""} className="input" /></label>
                <label className="block"><span className="label">Client PO date</span><input type="date" name="clientPoDate" defaultValue={toDateOnlyString(a.clientPoDate) ?? ""} className="input" /></label>
                <div className="sm:col-span-2"><SubmitButton variant="secondary">Confirm details</SubmitButton></div>
              </ActionForm>
            ) : (
              <DefinitionList items={[
                ["Awarded value", a.awardedValue && a.currency ? formatMoney(a.awardedValue, a.currency) : "—"], ["Client", a.clientName ?? "—"], ["Scope", a.scope ?? "—"],
                ["Address", [a.siteName, a.addressLine1, a.addressLine2, a.city, a.region, a.postalCode].filter(Boolean).join(", ") || "—"], ["Client PO", a.clientPoNumber ? `${a.clientPoNumber}${a.clientPoDate ? ` · ${fmtDate(a.clientPoDate)}` : ""}` : "—"],
              ]} />
            )}
          </Step>

          <Step n={3} title="Select approved drawings, specifications and addendums" done={a.selectedVersionIds.length > 0} subtitle="Only selected documents are transferred to Operations. Optionally associate an existing Operations project instead of creating one.">
            {a.transferable.length === 0 ? <EmptyState title="No drawings, specifications or addendums in this tender" /> : draft ? (
              <ActionForm action={A.saveSelectionAction} className="space-y-3">
                <input type="hidden" name="awardId" value={a.id} /><input type="hidden" name="tenderId" value={tenderId} /><input type="hidden" name="version" value={a.version} />
                <ul className="space-y-1 text-sm">
                  {a.transferable.map((d) => d.versions[0] && (
                    <li key={d.id}><label className="flex items-center gap-2"><input type="checkbox" name="versionIds" value={d.versions[0].id} defaultChecked={a.selectedVersionIds.includes(d.versions[0].id)} /><Badge>{FOLDER_LABEL[d.folder]}</Badge>{d.title}<span className="text-xs text-slate-500">v{d.versions[0].version} (latest)</span></label></li>
                  ))}
                </ul>
                <div className="max-w-md"><span className="label">Associate existing Operations project (optional)</span><Picker name="associateOpsProjectId" lookup={A.opsLookupAction} placeholder="Search Operations projects…" initial={a.associateOpsProjectId ? { id: a.associateOpsProjectId, label: "Selected Operations project" } : null} /></div>
                <SubmitButton variant="secondary">Save selection</SubmitButton>
              </ActionForm>
            ) : (
              <ul className="space-y-1 text-sm">{a.transferable.flatMap((d) => d.versions.filter((v) => a.selectedVersionIds.includes(v.id)).map((v) => <li key={v.id}><Badge>{FOLDER_LABEL[d.folder]}</Badge> {d.title} v{v.version}</li>))}{a.selectedVersionIds.length === 0 && <li className="text-slate-500">None selected.</li>}</ul>
            )}
          </Step>

          <Step n={4} title="Check for duplicate projects and overlapping awards" done={!!a.duplicateCheckedAt}>
            {dup ? (
              <div className="space-y-2 text-sm">
                <p className="text-xs text-slate-500">Checked {fmtDateTime(new Date(dup.checkedAt))}{!a.duplicateCheckedAt && a.status === "DRAFT" ? " — details changed since; run it again." : ""}</p>
                {dup.opsProjects === null ? <Notice tone="warn" title="Operations check unavailable">{dup.opsUnavailableReason}</Notice> : dup.opsProjects.length === 0 ? <p>No similar Operations projects.</p> : (
                  <div><p className="font-semibold">Similar Operations projects</p><ul className="list-disc ps-5">{dup.opsProjects.map((p) => <li key={p.id}>{p.code} — {p.name} ({p.status.replace("_", " ").toLowerCase()}){p.reference ? ` · ${p.reference}` : ""}</li>)}</ul></div>
                )}
                {dup.overlappingAwards.length === 0 ? <p>No overlapping awards.</p> : (
                  <div><p className="font-semibold">Overlapping awards</p><ul className="list-disc ps-5">{dup.overlappingAwards.map((o) => <li key={o.awardId}><Link className="hover:underline" href={`/tender/${o.tenderId}/award`}>{o.tenderCode}</Link> · {o.reference} · {o.clientName}</li>)}</ul></div>
                )}
              </div>
            ) : <p className="text-sm text-slate-500">Not run yet.</p>}
            {draft && <ActionForm action={A.duplicateCheckAction} className="mt-3"><input type="hidden" name="awardId" value={a.id} /><input type="hidden" name="tenderId" value={tenderId} /><SubmitButton variant="secondary">{dup ? "Run check again" : "Run check"}</SubmitButton></ActionForm>}
          </Step>
        </div>

        <div className="space-y-6">
          <Step n={5} title="Confirm the handover" done={a.status === "CONFIRMED"} subtitle="Steps 6–7 follow automatically: the permanent company reference is assigned, then the enabled handover automations run. Disabled ones wait for a manual run.">
            {a.status === "CONFIRMED" ? (
              <DefinitionList items={[["Reference", <span key="r" className="font-mono font-semibold">{a.companyReference}</span>], ["Confirmed", `${fmtDateTime(a.confirmedAt)} · ${who(a.confirmedById)}`], ["Duplicate review", a.duplicateOverrideReason ?? "No matches"]]} />
            ) : draft ? (
              <ActionForm action={A.confirmAwardAction} className="space-y-3">
                <input type="hidden" name="awardId" value={a.id} /><input type="hidden" name="tenderId" value={tenderId} /><input type="hidden" name="version" value={a.version} />
                {!ready && <Notice tone="warn" title="Not ready"><ul className="list-disc ps-4">{Object.values(a.readiness).map((m) => <li key={m}>{m}</li>)}</ul></Notice>}
                {hasDup && <label className="block"><span className="label">Why is this a separate project? *</span><textarea name="duplicateOverrideReason" rows={2} className="input" /></label>}
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" className="mt-1" /> I confirm the award details and authorize the handover to Operations, Finance and CRM.</label>
                <SubmitButton>Confirm handover</SubmitButton>
              </ActionForm>
            ) : <p className="text-sm text-slate-500">{canAward ? "—" : "Only users with “Record awards” can confirm."}</p>}
          </Step>
          <Card title="Record">
            <DefinitionList items={[["Started", `${fmtDateTime(a.createdAt)} · ${who(a.createdById)}`], ["Tender", <Link key="t" className="hover:underline" href={`/tender/${tenderId}`}>{t.code}</Link>], ["Correlation ID", <span key="c" className="font-mono text-xs">{a.correlationId}</span>]]} />
          </Card>
        </div>
      </div>
    </>
  );
}
