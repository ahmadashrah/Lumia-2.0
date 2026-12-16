import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { getHazard, possibleRecurrences, STATUS_LABEL } from "@/modules/safety/hazards";
import { listActiveUsersBasic } from "@/modules/platform/users/service";
import { Badge, Card, DefinitionList, Notice, PageHeader, fmtDate, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { correctiveActionAction, hazardEvidenceAction, hazardNoteAction, hazardStatusAction, linkHazardAction } from "../../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../../tabs";
import { HAZARD_TONE, fileUrl, human } from "../../status";

export const metadata = { title: "Hazard" };

export default async function HazardDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const h = await pageData(() => getHazard(actor, id));
  const manage = isCeo(actor) || can(actor, "safety.hazards.manage");
  const [similar, users] = await Promise.all([manage ? tryData(() => possibleRecurrences(actor, id)) : Promise.resolve(null), manage ? listActiveUsersBasic() : Promise.resolve([])]);
  const name = (u: string | null) => (u ? (h.users[u] ?? "—") : "—");
  const isResponsible = h.responsibleUserId === actor.userId;
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" back={{ href: "/safety/hazards", label: "Hazard Register" }} title={<span>{h.code} <Badge tone={HAZARD_TONE[h.status]}>{STATUS_LABEL[h.status]}</Badge></span>} subtitle={`${h.project ? `${h.project.code} ${h.project.name} · ` : h.siteLabel ? `${h.siteLabel} · ` : ""}${h.location}`} />
      <SafetyTabs active="hazards" />
      {h.immediateAttention && h.status !== "RESOLVED" && <Notice tone="error" title="Immediate attention requested">Follow stop-work procedures where needed. LUMIA does not decide whether work may continue.</Notice>}
      <div className="mt-4 grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-6">
          <Card title="Hazard">
            <DefinitionList items={[
              ["Description", <span key="d" className="whitespace-pre-wrap">{h.description}</span>], ["Activity", h.activity ?? "—"], ["Existing controls", h.existingControls ?? "—"],
              ["Reported", `${name(h.reportedById)} · ${fmtDateTime(h.reportedAt)}`], ["Responsible person", name(h.responsibleUserId)], ["Corrective action", h.correctiveAction ?? "—"],
              ["Target date", h.targetDate ? fmtDate(h.targetDate) : "—"], ["Verification", h.verifiedAt ? `${name(h.verifiedById)} · ${fmtDateTime(h.verifiedAt)} — ${h.resolutionNote ?? ""}` : "Not verified"],
            ]} />
          </Card>
          <Card title="History" subtitle="Append-only: every status change, action, photo and note." padded={false}>
            <ul className="divide-y divide-slate-100 dark:divide-navy-800">
              {h.events.map((e) => (
                <li key={e.id} className="px-4 py-2 text-sm">
                  <span className="font-medium">{human(e.kind)}</span>{e.toStatus && <> → <Badge tone={HAZARD_TONE[e.toStatus]}>{STATUS_LABEL[e.toStatus]}</Badge></>} · {name(e.actorId)} · <span className="text-xs text-slate-500">{fmtDateTime(e.createdAt)}</span>
                  {e.note && <p className="whitespace-pre-wrap text-slate-700 dark:text-slate-300">{e.note}</p>}
                  {e.fileId && <a className="text-xs underline" href={fileUrl(e.fileId, true)} target="_blank" rel="noopener">View file</a>}
                </li>
              ))}
            </ul>
          </Card>
          {(h.related.length > 0 || h.links.length > 0) && (
            <Card title="Linked records">
              <ul className="text-sm">{h.related.map((r) => <li key={r.id}><Link className="underline" href={`/safety/hazards/${r.id}`}>{r.code}</Link> · {r.location} · {STATUS_LABEL[r.status]} · {fmtDate(r.reportedAt)}</li>)}</ul>
              <ul className="mt-2 text-sm">{h.links.filter((l) => l.kind !== "HAZARD").map((l) => <li key={l.id}>{human(l.kind)}: {l.kind === "DOCUMENT" ? <Link className="underline" href={`/safety/manuals/${l.refId}`}>open</Link> : <Link className="underline" href={`/safety/forms/records/${l.refId}`}>open</Link>} {l.note && `· ${l.note}`}</li>)}</ul>
            </Card>
          )}
        </div>
        <div className="space-y-6">
          {h.next.length > 0 && (
            <Card title="Change status" subtitle="Resolving requires a verification note and must be done by someone other than the responsible person.">
              <ActionForm action={hazardStatusAction}>
                <input type="hidden" name="id" value={h.id} />
                <input type="hidden" name="expectedVersion" value={h.version} />
                <label className="block"><span className="label">New status</span><select name="to" className="input">{h.next.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></label>
                {h.next.includes("CORRECTIVE_ACTION_REQUIRED") && (
                  <>
                    <label className="mt-3 block"><span className="label">Responsible person (for corrective action)</span><select name="responsibleUserId" className="input" defaultValue={h.responsibleUserId ?? ""}><option value="">—</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
                    <label className="mt-3 block"><span className="label">Corrective action</span><textarea name="correctiveAction" rows={2} className="input" defaultValue={h.correctiveAction ?? ""} /></label>
                    <label className="mt-3 block"><span className="label">Target date</span><input name="targetDate" type="date" className="input" /></label>
                  </>
                )}
                <label className="mt-3 block"><span className="label">Note / verification</span><textarea name="note" rows={2} className="input" /></label>
                <SubmitButton>Change status</SubmitButton>
              </ActionForm>
            </Card>
          )}
          {h.status === "CORRECTIVE_ACTION_REQUIRED" && (isResponsible || manage) && (
            <Card title="Record the corrective action">
              <ActionForm action={correctiveActionAction}>
                <input type="hidden" name="id" value={h.id} />
                <input type="hidden" name="expectedVersion" value={h.version} />
                <label className="block"><span className="label">What was done</span><textarea name="note" rows={3} className="input" required /></label>
                <label className="mt-3 block"><span className="label">Evidence (photos or documents)</span><input type="file" name="evidence" multiple className="input" /></label>
                <SubmitButton>Submit for verification</SubmitButton>
              </ActionForm>
            </Card>
          )}
          <Card title="Add evidence or a note">
            <ActionForm action={hazardEvidenceAction} resetOnSuccess>
              <input type="hidden" name="id" value={h.id} />
              <input type="file" name="file" required className="input" />
              <input name="note" placeholder="Note (optional)" className="input mt-2" />
              <SubmitButton size="sm">Add file</SubmitButton>
            </ActionForm>
            <ActionForm action={hazardNoteAction} resetOnSuccess>
              <input type="hidden" name="id" value={h.id} />
              <textarea name="note" rows={2} className="input mt-3" required placeholder="Note" />
              <SubmitButton size="sm" variant="secondary">Add note</SubmitButton>
            </ActionForm>
          </Card>
          {manage && (
            <Card title="Link to earlier hazards, incidents or procedures">
              {similar?.ok && similar.data.length > 0 && (
                <div className="mb-3 text-sm"><p className="font-medium">Possibly the same hazard (same location or similar words):</p>
                  <ul>{similar.data.map((x) => <li key={x.id}><Link className="underline" href={`/safety/hazards/${x.id}`}>{x.code}</Link> · {x.location} · {fmtDate(x.reportedAt)} {x.sameLocation && <Badge>Same location</Badge>}</li>)}</ul>
                </div>
              )}
              <ActionForm action={linkHazardAction} resetOnSuccess>
                <input type="hidden" name="id" value={h.id} />
                <label className="block"><span className="label">Link type</span><select name="kind" className="input"><option value="HAZARD">Earlier hazard (recurrence)</option><option value="FORM">Incident / form record</option><option value="DOCUMENT">Procedure</option></select></label>
                <label className="mt-3 block"><span className="label">Record id (hazard, form record or document)</span><input name="refId" className="input" required list="similar" /></label>
                <datalist id="similar">{similar?.ok && similar.data.map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}</datalist>
                <label className="mt-3 block"><span className="label">Note</span><input name="note" className="input" /></label>
                <SubmitButton size="sm">Link</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
