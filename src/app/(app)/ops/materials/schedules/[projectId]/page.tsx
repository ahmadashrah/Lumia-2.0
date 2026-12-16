import Link from "next/link";
import type { OpsScheduleItem } from "@prisma/client";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { getSchedule, listAvailableSources, sourcePreview, approvalBlockers, listItemChanges, FLAG_LABEL, BLOCKING_FLAGS, SOURCE_DOC_TYPES, SOURCE_DOC_TYPE_LABEL } from "@/modules/ops/paint-schedules";
import { isSwitchOn } from "@/modules/platform/switches/service";
import { Badge, Card, EmptyState, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import {
  addItemAction, approveScheduleAction, drawdownSelectionAction, recheckScheduleAction, removeSourceAction, requestExtractionAction, reviewItemAction, selectSourceAction, updateItemAction,
} from "../../actions";
import { MsTabs } from "../../tabs";

export const metadata = { title: "Paint schedule review" };

const FIELDS: [keyof OpsScheduleItem, string][] = [
  ["reference", "Paint reference"], ["manufacturer", "Manufacturer"], ["product", "Product"], ["colourName", "Colour name"], ["colourCode", "Colour code"], ["finish", "Finish / sheen"],
  ["surfaceType", "Surface"], ["location", "Room / location"], ["sheetOrPage", "Sheet / page"], ["specSection", "Spec section"], ["documentRevision", "Document revision"],
];

function itemState(i: OpsScheduleItem) {
  if (i.status === "REJECTED") return { label: "Rejected", tone: "gray" as const };
  if (i.flags.includes("CONFLICT")) return { label: "Conflict", tone: "red" as const };
  if (i.flags.some((f) => f.startsWith("MISSING_"))) return { label: "Missing information", tone: "amber" as const };
  if (i.flags.some((f) => BLOCKING_FLAGS.includes(f)) && !i.resolutionNote) return { label: "Needs clarification", tone: "amber" as const };
  if (i.status === "ACCEPTED") return { label: "Verified", tone: "green" as const };
  return { label: "To review", tone: "blue" as const };
}

export default async function ScheduleReview({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ doc?: string }> }) {
  const { projectId } = await params;
  const { doc } = await searchParams;
  const actor = await requirePagePermission(["ops.paint_schedules.manage", "ops.drawdowns.manage", "ops.ai.paint_extraction"], "ops");
  const data = await pageData(() => getSchedule(actor, projectId));
  const manage = isCeo(actor) || can(actor, "ops.paint_schedules.manage");
  const mayExtract = isCeo(actor) || can(actor, "ops.ai.paint_extraction");
  const [available, aiOn, changes] = await Promise.all([manage ? tryData(() => listAvailableSources(actor, projectId)) : Promise.resolve(null), isSwitchOn("ai.ops.colour_extraction"), pageData(() => listItemChanges(actor, projectId))]);
  const live = data.sources.filter((s) => !s.removedAt);
  const current = live.find((s) => s.id === doc) ?? live[0] ?? null;
  const preview = current ? await tryData(() => sourcePreview(actor, current.id)) : null;
  const items = data.schedule?.items ?? [];
  const blockers = approvalBlockers(items);
  const srcTitle = (id: string | null) => data.sources.find((s) => s.id === id);
  const selectedRefs = new Set(live.map((s) => s.versionRef));

  return (
    <>
      <PageHeader
        eyebrow="Materials & Submittals · Project Paint Schedule"
        tone="ops"
        title={`${data.project.code} · ${data.project.name}`}
        subtitle={data.project.companyReference ? `Company project ${data.project.companyReference}` : "No company project identifier (tender documents unavailable)"}
        back={{ href: "/ops/materials/schedules", label: "Project Paint Schedules" }}
        actions={data.activeApproval ? <Badge tone="green">Approved {fmtDateTime(data.activeApproval.approvedAt)}</Badge> : <Badge tone="blue">Draft — not approved</Badge>}
      />
      <MsTabs active="schedules" />

      {/* Step 2: documents */}
      <Card title="1 · Selected drawings and specifications" subtitle="Only documents selected here are used for this project's schedule. A newer version elsewhere marks the selection as outdated." actions={manage ? <ActionForm action={recheckScheduleAction}><input type="hidden" name="projectId" value={projectId} /><SubmitButton size="sm" variant="secondary">Re-check versions</SubmitButton></ActionForm> : undefined}>
        {live.length === 0 ? <p className="text-sm text-slate-500">No documents selected yet.</p> : (
          <ul className="divide-y divide-slate-200 text-sm dark:divide-navy-700">
            {live.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <Link href={`?doc=${s.id}#review`} className="font-medium text-ops hover:underline">{s.title}</Link> <span className="text-slate-500">v{s.version} · {SOURCE_DOC_TYPE_LABEL[s.docType]} · {s.origin === "TENDER" ? "Tender" : "Project documents"}</span>{" "}
                  {s.outdated === true ? <Badge tone="red">Outdated — newer version v{s.latestVersion || "removed"}</Badge> : s.outdated === null ? <Badge tone="amber">Version check unavailable</Badge> : <Badge tone="green">Latest</Badge>}
                </span>
                {manage && <ConfirmAction action={removeSourceAction} fields={{ id: s.id, projectId }} label="Remove" confirmText="Remove this document from the selection? Entries citing it will be flagged." requireReason />}
              </li>
            ))}
          </ul>
        )}
        {manage && available && (
          <details className="mt-4 rounded-lg border border-slate-200 p-3 dark:border-navy-700">
            <summary className="cursor-pointer text-sm font-semibold">Select more documents</summary>
            {!available.ok ? <Notice tone="error">{available.error}</Notice> : (
              <div className="mt-3 space-y-4">
                <div>
                  <p className="mb-1 text-sm font-medium">Project documents (OPS)</p>
                  {available.data.opsDocs.length === 0 && <p className="text-sm text-slate-500">No drawings or specifications uploaded to this project.</p>}
                  {available.data.opsDocs.map((d) => d.revisions.slice(0, 3).map((r, i) => (
                    <SourceRow key={r.id} projectId={projectId} origin="OPS" versionRef={r.id} label={`${d.title} · rev ${r.revision}${r.label ? ` (${r.label})` : ""}${i === 0 ? " · latest" : ""}`} selected={selectedRefs.has(r.id)} />
                  )))}
                </div>
                <div>
                  <p className="mb-1 text-sm font-medium">Tender drawings, specifications and addendums</p>
                  {available.data.tender.state !== "on" ? <Notice tone="warn">{available.data.tender.reason}</Notice> : available.data.tender.docs.length === 0 ? <p className="text-sm text-slate-500">The linked tender has no drawings, specifications or addendums.</p> : available.data.tender.docs.map((d) => d.versions.slice(0, 3).map((v) => (
                    <SourceRow key={v.versionId} projectId={projectId} origin="TENDER" versionRef={v.versionId} label={`${d.title} (${d.folder.toLowerCase()}) · v${v.version}${v.isLatest ? " · latest" : ""}`} selected={selectedRefs.has(v.versionId)} />
                  )))}
                  <p className="mt-1 text-xs text-slate-500">Estimates, takeoffs, pricing, labour and margins are never shown here.</p>
                </div>
              </div>
            )}
          </details>
        )}
      </Card>

      {/* Step 3: AI extraction */}
      <div className="mt-6">
        <Card title="2 · Extract with AI (optional)">
          {!aiOn ? <Notice tone="info" title="AI colour extraction is switched off">Enter the schedule manually below. The CEO controls this switch.</Notice> : !mayExtract ? <p className="text-sm text-slate-500">You do not have permission to request AI extraction.</p> : live.length === 0 ? <p className="text-sm text-slate-500">Select documents first.</p> : (
            <ActionForm action={requestExtractionAction}>
              <input type="hidden" name="projectId" value={projectId} />
              <p className="text-sm">Choose the documents to read. Results are proposals: each must be reviewed. Nothing is approved, ordered or sent automatically.</p>
              <div className="space-y-1">{live.map((s) => <label key={s.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="sourceIds" value={s.id} defaultChecked={s.outdated !== true} /> {s.title} v{s.version}{s.outdated ? " (outdated)" : ""}</label>)}</div>
              <SubmitButton pendingLabel="Reading documents…">Request extraction</SubmitButton>
            </ActionForm>
          )}
          {(data.schedule?.runs.length ?? 0) > 0 && (
            <details className="mt-3 text-sm"><summary className="cursor-pointer">Extraction runs ({data.schedule!.runs.length})</summary>
              <ul className="mt-2 space-y-2">{data.schedule!.runs.map((r) => {
                const out = r.output as { notes?: string[]; conflicts?: { reference: string | null; description: string }[] } | null;
                return (
                  <li key={r.id} className="rounded border border-slate-200 p-2 dark:border-navy-700">
                    <span className="font-medium">{fmtDateTime(r.createdAt)}</span> · {r.status} · {r.itemCount} entries · {r.provider} {r.model} · prompt {r.promptVersion}
                    {r.error && <p className="text-red-700">{r.error}</p>}
                    {out?.conflicts?.length ? <ul className="mt-1 list-disc ps-5 text-red-800 dark:text-red-300">{out.conflicts.map((c, i) => <li key={i}>{c.reference ? `${c.reference}: ` : ""}{c.description}</li>)}</ul> : null}
                    {out?.notes?.length ? <ul className="mt-1 list-disc ps-5 text-slate-600 dark:text-slate-300">{out.notes.map((n, i) => <li key={i}>{n}</li>)}</ul> : null}
                  </li>
                );
              })}</ul>
            </details>
          )}
        </Card>
      </div>

      {/* Step 4: side-by-side review */}
      <div id="review" className="mt-6 grid gap-6 2xl:grid-cols-2">
        <Card title={current ? `Source: ${current.title} v${current.version}` : "Source document"} subtitle="Choose a document in the list above or from an entry's “View source”.">
          {!current ? <EmptyState title="No document selected" /> : preview && preview.ok && preview.data.text !== null ? (
            <pre className="max-h-[75vh] overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-3 text-xs dark:bg-navy-950" dir="auto">{preview.data.text}</pre>
          ) : current.mimeType === "application/pdf" || current.mimeType.startsWith("image/") ? (
            current.mimeType === "application/pdf" ? <iframe title={`Preview of ${current.title}`} src={`/api/files/${current.fileId}?inline=1`} className="h-[75vh] w-full rounded border border-slate-200 dark:border-navy-700" /> : (
              // eslint-disable-next-line @next/next/no-img-element -- authenticated private file route
              <img alt={current.title} src={`/api/files/${current.fileId}?inline=1`} className="max-h-[75vh] w-full object-contain" />
            )
          ) : <p className="text-sm">No preview for this file type. <a className="text-ops hover:underline" href={`/api/files/${current.fileId}`}>Download</a></p>}
        </Card>
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">3 · Review entries ({items.length})</h2>
          {items.length === 0 && <Card><EmptyState title="No entries yet">Add entries manually or request an AI extraction.</EmptyState></Card>}
          {items.map((i) => {
            const st = itemState(i);
            const src = srcTitle(i.sourceDocumentId);
            const ai = i.aiOriginal as Record<string, unknown> | null;
            return (
              <Card key={i.id} title={<span className="flex flex-wrap items-center gap-2">{i.reference ?? "No reference"} · {i.colourName ?? i.colourCode ?? i.product ?? "—"} <Badge tone={st.tone}>{st.label}</Badge> <Badge>{i.origin === "AI" ? "AI proposal" : "Manual"}</Badge>{i.isSubstitution && <Badge tone="amber">Substitution</Badge>}{i.requiresDrawdown && <Badge tone="blue">Drawdown ×{i.sampleQuantity ?? "?"}</Badge>}</span>}>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                  {FIELDS.map(([k, label]) => <div key={k}><dt className="text-xs text-slate-500">{label}</dt><dd className={i[k] ? "" : "text-amber-700 dark:text-amber-300"}>{(i[k] as string | null) ?? "Not stated"}</dd></div>)}
                </dl>
                {src && <p className="mt-2 text-xs">Source: <Link className="text-ops hover:underline" href={`?doc=${src.id}#review`}>{src.title} v{src.version}</Link>{src.removedAt ? " (removed)" : ""}</p>}
                {i.sourceExcerpt && <blockquote className="mt-2 border-s-4 border-slate-300 ps-3 text-xs italic text-slate-600 dark:text-slate-300" dir="auto">{i.sourceExcerpt}</blockquote>}
                {i.flags.length > 0 && <ul className="mt-2 space-y-0.5 text-xs">{i.flags.map((f) => <li key={f} className={BLOCKING_FLAGS.includes(f) || f === "CONFLICT" ? "text-red-700 dark:text-red-300" : "text-amber-700 dark:text-amber-300"}>⚠ {FLAG_LABEL[f] ?? f}</li>)}</ul>}
                {i.resolutionNote && <p className="mt-2 text-xs text-emerald-800 dark:text-emerald-300">Clarified: {i.resolutionNote}</p>}
                {ai && <details className="mt-2 text-xs"><summary className="cursor-pointer text-slate-500">Original AI output (kept unchanged)</summary><pre className="mt-1 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 dark:bg-navy-950">{JSON.stringify(ai, null, 2)}</pre></details>}
                {manage && (
                  <div className="mt-3 flex flex-wrap items-start gap-2">
                    {i.status !== "ACCEPTED" && <ActionForm action={reviewItemAction}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="projectId" value={projectId} /><input type="hidden" name="version" value={i.version} /><input type="hidden" name="decision" value="ACCEPT" /><SubmitButton size="sm" variant="success">Accept</SubmitButton></ActionForm>}
                    {i.status !== "REJECTED" && <ConfirmAction action={reviewItemAction} fields={{ id: i.id, projectId, version: String(i.version), decision: "REJECT" }} label="Reject" confirmText="Reject this entry? It stays in the record." requireReason reasonLabel="Why is it rejected?" />}
                    {i.status !== "PENDING_REVIEW" && <ActionForm action={reviewItemAction}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="projectId" value={projectId} /><input type="hidden" name="version" value={i.version} /><input type="hidden" name="decision" value="REOPEN" /><SubmitButton size="sm" variant="ghost">Back to review</SubmitButton></ActionForm>}
                    {i.flags.some((f) => BLOCKING_FLAGS.includes(f)) && <ConfirmAction action={reviewItemAction} fields={{ id: i.id, projectId, version: String(i.version), decision: "RESOLVE" }} label="Record clarification" confirmText="Describe how this was clarified (e.g. architect RFI answer)." requireReason reasonLabel="Clarification" />}
                  </div>
                )}
                {manage && (
                  <details className="mt-3"><summary className="cursor-pointer text-sm font-medium">Correct this entry</summary>
                    <ActionForm action={updateItemAction}>
                      <input type="hidden" name="id" value={i.id} /><input type="hidden" name="projectId" value={projectId} /><input type="hidden" name="version" value={i.version} />
                      <ItemFields item={i} sources={live} />
                      <label className="block"><span className="label">Reason for the correction</span><input name="note" className="input" maxLength={500} /></label>
                      <SubmitButton size="sm">Save correction</SubmitButton>
                    </ActionForm>
                  </details>
                )}
                {manage && i.status === "ACCEPTED" && (
                  <ActionForm action={drawdownSelectionAction} className="mt-3 flex flex-wrap items-end gap-3 space-y-0 rounded-lg bg-slate-50 p-3 dark:bg-navy-950">
                    <input type="hidden" name="id" value={i.id} /><input type="hidden" name="projectId" value={projectId} /><input type="hidden" name="version" value={i.version} />
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="requiresDrawdown" defaultChecked={i.requiresDrawdown} /> Needs a drawdown</label>
                    <label className="block"><span className="label">Samples</span><input type="number" name="sampleQuantity" min={1} max={100} defaultValue={i.sampleQuantity ?? ""} className="input w-24" /></label>
                    <SubmitButton size="sm" variant="secondary">Save</SubmitButton>
                  </ActionForm>
                )}
              </Card>
            );
          })}
          {manage && (
            <Card title="Add an entry manually">
              <ActionForm action={addItemAction} resetOnSuccess>
                <input type="hidden" name="projectId" value={projectId} />
                <ItemFields sources={live} />
                <SubmitButton size="sm">Add entry</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>

      {/* Step 5: approval */}
      <div className="mt-6">
        <Card title="4 · Approve the schedule" subtitle="Approval covers exactly the accepted entries and the exact document versions they cite. Any later change cancels the approval.">
          {data.activeApproval && <Notice tone="success" title={`Approved ${fmtDateTime(data.activeApproval.approvedAt)}`}>Fingerprint <code className="text-xs">{data.activeApproval.hash.slice(0, 16)}…</code></Notice>}
          {data.schedule?.approvals.filter((a) => a.supersededAt).slice(0, 5).map((a) => <p key={a.id} className="mt-2 text-xs text-slate-500">Earlier approval {fmtDateTime(a.approvedAt)} superseded {fmtDateTime(a.supersededAt)}: {a.supersededReason}</p>)}
          {blockers.length > 0 && <ul className="mt-3 list-disc space-y-1 ps-5 text-sm text-amber-800 dark:text-amber-300">{blockers.map((b, n) => <li key={n}>{b}</li>)}</ul>}
          {manage && data.schedule && !data.activeApproval && blockers.length === 0 && (
            <ActionForm action={approveScheduleAction} className="mt-3">
              <input type="hidden" name="projectId" value={projectId} /><input type="hidden" name="version" value={data.schedule.version} />
              <label className="block"><span className="label">Approval note (optional)</span><input name="note" className="input" maxLength={500} /></label>
              <SubmitButton variant="success">Approve paint schedule</SubmitButton>
            </ActionForm>
          )}
          {data.activeApproval && <p className="mt-3 text-sm"><Link className="text-ops hover:underline" href={`/ops/materials/drawdowns/new?project=${projectId}`}>Create a drawdown request from this approval →</Link></p>}
        </Card>
      </div>

      <details className="mt-6">
        <summary className="cursor-pointer text-sm font-semibold">Change history ({changes.length})</summary>
        <ul className="mt-2 space-y-1 text-xs">{changes.map((c) => <li key={c.id}><span className="font-mono">{fmtDateTime(c.createdAt)}</span> · {c.action} · item {c.itemId.slice(-6)}{c.note ? ` · ${c.note}` : ""}{c.action === "CORRECT" && c.after ? ` · ${Object.keys(c.after as object).join(", ")}` : ""}</li>)}</ul>
      </details>
    </>
  );
}

function SourceRow({ projectId, origin, versionRef, label, selected }: { projectId: string; origin: "OPS" | "TENDER"; versionRef: string; label: string; selected: boolean }) {
  return (
    <ActionForm action={selectSourceAction} className="flex flex-wrap items-end gap-2 space-y-0 py-1">
      <input type="hidden" name="projectId" value={projectId} /><input type="hidden" name="origin" value={origin} /><input type="hidden" name="versionRef" value={versionRef} />
      <span className="min-w-60 flex-1 text-sm">{label}</span>
      {selected ? <Badge tone="green">Selected</Badge> : (
        <>
          <select name="docType" className="input w-56" aria-label="Document type">{SOURCE_DOC_TYPES.map((t) => <option key={t} value={t}>{SOURCE_DOC_TYPE_LABEL[t]}</option>)}</select>
          <SubmitButton size="sm" variant="secondary">Select</SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

function ItemFields({ item, sources }: { item?: OpsScheduleItem; sources: { id: string; title: string; version: number }[] }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        {FIELDS.map(([k, label]) => <label key={k} className="block"><span className="label">{label}</span><input name={k} defaultValue={(item?.[k] as string | null) ?? ""} className="input" /></label>)}
        <label className="block"><span className="label">Source document</span><select name="sourceDocumentId" defaultValue={item?.sourceDocumentId ?? ""} className="input"><option value="">None</option>{sources.map((s) => <option key={s.id} value={s.id}>{s.title} v{s.version}</option>)}</select></label>
      </div>
      <label className="block"><span className="label">Source excerpt</span><textarea name="sourceExcerpt" defaultValue={item?.sourceExcerpt ?? ""} rows={2} className="input" /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isSubstitution" defaultChecked={item?.isSubstitution} /> This is a substitution (not the specified product)</label>
    </>
  );
}
