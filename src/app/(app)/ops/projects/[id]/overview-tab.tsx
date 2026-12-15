import type { Actor } from "@/modules/platform/context";
import type { getProject } from "@/modules/ops/projects";
import { listActiveUsersBasic } from "@/modules/platform/users/service";
import { toDateOnlyString } from "@/lib/dates";
import { Card, DefinitionList, Badge, fmtDate } from "@/components/ui";
import { ActionForm, SubmitButton, ConfirmAction } from "@/components/client/action-form";
import { updateProjectAction, setProjectStatusAction, upsertSiteAction, setSiteActiveAction, addMemberAction, removeMemberAction, acknowledgeScopeChangeAction } from "../../actions";
import { HandoverReceiptsCard } from "../../../handover-receipts";
import { ProjectContactsCard } from "./contacts-card";
import { ProjectTranslationsCard } from "../../translation-cards";
import { PORTAL_LANGUAGES } from "@/i18n/field";

type Project = Awaited<ReturnType<typeof getProject>>;
const NEXT: Record<string, Array<{ status: string; label: string; reason: boolean; tone: "primary" | "secondary" | "danger" | "success" }>> = {
  PENDING_SETUP: [{ status: "ACTIVE", label: "Start project", reason: false, tone: "success" }, { status: "ON_HOLD", label: "Put on hold", reason: true, tone: "secondary" }, { status: "CANCELLED", label: "Cancel project", reason: true, tone: "danger" }],
  ACTIVE: [{ status: "COMPLETED", label: "Mark completed", reason: false, tone: "success" }, { status: "ON_HOLD", label: "Put on hold", reason: true, tone: "secondary" }, { status: "CANCELLED", label: "Cancel project", reason: true, tone: "danger" }],
  ON_HOLD: [{ status: "ACTIVE", label: "Resume", reason: false, tone: "success" }, { status: "CANCELLED", label: "Cancel project", reason: true, tone: "danger" }],
  COMPLETED: [{ status: "ACTIVE", label: "Reopen", reason: true, tone: "secondary" }],
  CANCELLED: [],
};

export async function OverviewTab({ actor, project, manage }: { actor: Actor; project: Project; manage: boolean }) {
  const users = manage ? await listActiveUsersBasic() : [];
  const d = (x: Date | null) => toDateOnlyString(x) ?? "";
  return (
    <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
      <div className="space-y-6">
        <Card title="Project details">
          {manage ? (
            <ActionForm action={updateProjectAction}>
              <input type="hidden" name="projectId" value={project.id} />
              <input type="hidden" name="version" value={project.version} />
              <label className="block"><span className="label">Name</span><input name="name" defaultValue={project.name} required className="input" /></label>
              <label className="block"><span className="label">Internal description (office only)</span><textarea name="description" defaultValue={project.description ?? ""} rows={2} className="input" /></label>
              <label className="block"><span className="label">Scope of work (shown to assigned employees)</span><textarea name="scopeOfWork" defaultValue={project.scopeOfWork ?? ""} rows={4} className="input" /></label>
              <label className="block"><span className="label">Language of scope and site instructions</span><select name="contentLanguage" defaultValue={project.contentLanguage} className="input sm:w-48">{PORTAL_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select></label>
              <div className="grid gap-3 sm:grid-cols-4">
                <label className="block"><span className="label">Planned start</span><input type="date" name="plannedStart" defaultValue={d(project.plannedStart)} className="input" /></label>
                <label className="block"><span className="label">Planned end</span><input type="date" name="plannedEnd" defaultValue={d(project.plannedEnd)} className="input" /></label>
                <label className="block"><span className="label">Actual start</span><input type="date" name="actualStart" defaultValue={d(project.actualStart)} className="input" /></label>
                <label className="block"><span className="label">Actual end</span><input type="date" name="actualEnd" defaultValue={d(project.actualEnd)} className="input" /></label>
              </div>
              <SubmitButton variant="secondary">Save details</SubmitButton>
            </ActionForm>
          ) : (
            <DefinitionList items={[["Description", project.description], ["Planned", `${fmtDate(project.plannedStart, undefined, "UTC")} → ${fmtDate(project.plannedEnd, undefined, "UTC")}`], ["Actual", `${fmtDate(project.actualStart, undefined, "UTC")} → ${fmtDate(project.actualEnd, undefined, "UTC")}`]]} />
          )}
          {project.completionOverrideReason && <p className="mt-3 text-xs text-amber-700">Completed with incomplete phases — authorized override: “{project.completionOverrideReason}”</p>}
          {manage && NEXT[project.status].length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-navy-800">
              {NEXT[project.status].map((n) => (
                <ConfirmAction key={n.status} action={setProjectStatusAction} fields={{ projectId: project.id, status: n.status }} label={n.label} variant={n.tone} requireReason={n.reason || n.status === "COMPLETED"} reasonLabel={n.status === "COMPLETED" ? "Override reason (only required if phases are incomplete)" : "Reason"} confirmText={n.status === "COMPLETED" ? "Completing a project with incomplete phases requires an authorized override reason (Schedule managers only)." : `Change status to ${n.status.replace("_", " ").toLowerCase()}.`} />
              ))}
            </div>
          )}
        </Card>

        {manage && <ProjectTranslationsCard project={project} />}
        <Card title={`Sites (${project.sites.length})`}>
          <div className="space-y-3">
            {project.sites.map((s) => (
              <details key={s.id} className="rounded-lg border border-slate-200 p-3 dark:border-navy-700">
                <summary className="flex cursor-pointer items-center justify-between gap-2">
                  <span><span className="font-medium">{s.name}</span>{s.isPrimary && <Badge tone="blue" className="ms-2">Primary</Badge>}{!s.active && <Badge className="ms-2">Inactive</Badge>}<span className="block text-xs text-slate-500">{[s.addressLine1, s.addressLine2, s.city, s.region, s.postalCode].filter(Boolean).join(", ")}</span></span>
                </summary>
                {s.instructions && <p className="mt-2 rounded bg-amber-50 p-2 text-sm whitespace-pre-line text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{s.instructions}</p>}
                {manage && (
                  <>
                    <SiteForm projectId={project.id} site={s} />
                    <div className="mt-2"><ConfirmAction action={setSiteActiveAction} fields={{ projectId: project.id, siteId: s.id, active: String(!s.active) }} label={s.active ? "Deactivate site" : "Reactivate site"} confirmText="Inactive sites are hidden from field employees." /></div>
                  </>
                )}
              </details>
            ))}
            {project.sites.length === 0 && <p className="text-sm text-slate-500">No sites yet.</p>}
            {manage && (
              <details className="rounded-lg border border-dashed border-slate-300 p-3 dark:border-navy-700">
                <summary className="cursor-pointer text-sm font-medium">+ Add site</summary>
                <SiteForm projectId={project.id} />
              </details>
            )}
          </div>
        </Card>
      </div>

      <div className="space-y-6">
        <Card title="Team">
          <ul className="space-y-2">
            {project.members.map((m) => {
              const u = project.memberUsers.find((x) => x.id === m.userId);
              return (
                <li key={m.id} className="flex items-center justify-between gap-2 text-sm">
                  <span>{u?.name ?? "Unknown user"} <Badge tone={m.role === "MANAGER" ? "blue" : "gray"}>{m.role === "MANAGER" ? "Manager" : "Employee"}</Badge>{u?.status !== "ACTIVE" && <Badge tone="red" className="ms-1">{u?.status}</Badge>}</span>
                  {manage && <ConfirmAction action={removeMemberAction} fields={{ projectId: project.id, memberId: m.id }} label="Remove" confirmText={`Remove ${u?.name ?? "this user"} from the project team? Existing records are kept.`} />}
                </li>
              );
            })}
          </ul>
          {manage && (
            <ActionForm action={addMemberAction} className="mt-4 border-t border-slate-100 pt-4 dark:border-navy-800" resetOnSuccess>
              <input type="hidden" name="projectId" value={project.id} />
              <div className="flex flex-wrap gap-2">
                <select name="userId" required className="input flex-1">
                  <option value="">Select person…</option>
                  {users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.role})</option>)}
                </select>
                <select name="role" className="input w-40"><option value="EMPLOYEE">Employee</option><option value="SUPERINTENDENT">Superintendent</option><option value="MANAGER">Manager</option></select>
                <SubmitButton variant="secondary">Add</SubmitButton>
              </div>
            </ActionForm>
          )}
        </Card>
        <ProjectContactsCard actor={actor} project={project} manage={manage} />
        {project.companyProjectId && <HandoverReceiptsCard actor={actor} department="OPS" companyProjectId={project.companyProjectId} path={`/ops/projects/${project.id}`} />}
        {project.scopeChanges.length > 0 && (
          <Card title="Approved scope changes (from Finance)" subtitle="Scope only — Finance keeps all amounts.">
            <ul className="space-y-3 text-sm">
              {project.scopeChanges.map((c) => (
                <li key={c.id}>
                  <span className="font-medium">{c.reference ? <span className="mr-1 font-mono text-xs">{c.reference}</span> : null}{c.title}</span>
                  <p className="text-slate-600 dark:text-slate-300">{c.description}</p>
                  <p className="text-xs text-slate-400">Approved {fmtDate(c.approvedAt)}{c.acknowledgedAt ? ` · acknowledged ${fmtDate(c.acknowledgedAt)}` : ""}</p>
                  {!c.acknowledgedAt && manage && (
                    <ActionForm action={acknowledgeScopeChangeAction} className="mt-1">
                      <input type="hidden" name="id" value={c.id} />
                      <input type="hidden" name="projectId" value={project.id} />
                      <SubmitButton size="sm" variant="secondary">Acknowledge</SubmitButton>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

function SiteForm({ projectId, site }: { projectId: string; site?: Project["sites"][number] }) {
  return (
    <ActionForm action={upsertSiteAction} className="mt-3" resetOnSuccess={!site}>
      <input type="hidden" name="projectId" value={projectId} />
      {site && <input type="hidden" name="siteId" value={site.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">Site name *</span><input name="name" defaultValue={site?.name} required className="input" /></label>
        <label className="block"><span className="label">Address line 1 *</span><input name="addressLine1" defaultValue={site?.addressLine1} required className="input" /></label>
        <label className="block"><span className="label">Address line 2</span><input name="addressLine2" defaultValue={site?.addressLine2 ?? ""} className="input" /></label>
        <label className="block"><span className="label">City *</span><input name="city" defaultValue={site?.city} required className="input" /></label>
        <label className="block"><span className="label">Province / state</span><input name="region" defaultValue={site?.region ?? ""} className="input" /></label>
        <label className="block"><span className="label">Postal code</span><input name="postalCode" defaultValue={site?.postalCode ?? ""} className="input" /></label>
      </div>
      <label className="block"><span className="label">Site instructions (access, parking, safety, sign-in)</span><textarea name="instructions" defaultValue={site?.instructions ?? ""} rows={3} className="input" /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isPrimary" defaultChecked={site?.isPrimary} /> Primary site</label>
      <SubmitButton variant="secondary" size="sm">{site ? "Save site" : "Add site"}</SubmitButton>
    </ActionForm>
  );
}
