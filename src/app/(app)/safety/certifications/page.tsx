import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData, tryData } from "@/lib/server/page";
import { certificationRegister } from "@/modules/safety/certifications";
import { listSafetyProjects } from "@/modules/safety/projects";
import { listActiveUsersBasic } from "@/modules/platform/users/service";
import { Badge, Card, EmptyState, PageHeader, buttonClass, fmtDate } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { addCertificationAction, addRequirementAction, archiveCertificationAction, removeRequirementAction, verifyCertificationAction } from "../actions";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../tabs";
import { CERT_LABEL, CERT_TONE, fileUrl } from "../status";

export const metadata = { title: "Certifications" };

export default async function Certifications({ searchParams }: { searchParams: Promise<{ within?: string; projectId?: string }> }) {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const sp = await searchParams;
  const reg = await pageData(() => certificationRegister(actor, { withinDays: Number(sp.within) || 30, projectId: sp.projectId || undefined }));
  const manage = isCeo(actor) || can(actor, "safety.certifications.manage");
  const [projects, users] = await Promise.all([tryData(() => listSafetyProjects(actor)), manage ? listActiveUsersBasic() : Promise.resolve([])]);
  const gaps = reg.rows.filter((r) => r.state !== "VALID" && r.state !== "NO_EXPIRY_RECORDED");
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="Certifications" subtitle="External certifications with issuer, number, dates, file and verification. LUMIA never invents expiry dates or requirements, and never assigns anyone to hazardous work." />
      <SafetyTabs active="certifications" />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <label className="block"><span className="label">Show as expiring within (days)</span><input name="within" type="number" min={1} max={365} defaultValue={reg.withinDays} className="input w-28" /></label>
        <label className="block"><span className="label">Project requirements</span><select name="projectId" defaultValue={sp.projectId ?? ""} className="input"><option value="">All</option>{projects.ok && projects.data.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
        <button className={buttonClass("secondary")}>Apply</button>
      </form>
      <div className="grid gap-6 xl:grid-cols-[1fr_400px]">
        <div className="space-y-6">
          <Card title={`Missing, expired, expiring or unverified (${gaps.length})`} subtitle="Against requirements recorded by management (role or project)." padded={false}>
            {reg.requirements.length === 0 ? <div className="p-5"><EmptyState title="No requirements recorded">Add the certifications your company or a client requires. None are assumed.</EmptyState></div> : gaps.length === 0 ? <div className="p-5"><EmptyState title="No gaps" /></div> : (
              <table className="table-base">
                <thead><tr><th>Person</th><th>Requirement</th><th>Applies to</th><th>Expires</th><th>State</th></tr></thead>
                <tbody>{gaps.map((r, i) => <tr key={i}><td>{r.userName}</td><td>{r.requirement}</td><td>{r.projectId ? "Project" : r.role}</td><td>{r.expiresOn ? fmtDate(r.expiresOn) : "—"}</td><td><Badge tone={CERT_TONE[r.state]}>{CERT_LABEL[r.state]}</Badge></td></tr>)}</tbody>
              </table>
            )}
          </Card>
          <Card title="All recorded certifications" padded={false}>
            {reg.certifications.length === 0 ? <div className="p-5"><EmptyState title="None recorded" /></div> : (
              <table className="table-base">
                <thead><tr><th>Person</th><th>Certification</th><th>Issuer / number</th><th>Completed</th><th>Expires</th><th>State</th><th /></tr></thead>
                <tbody>{reg.certifications.map((c) => (
                  <tr key={c.id}>
                    <td>{c.userName}</td>
                    <td>{c.name}{c.fileId && <> · <a className="underline" href={fileUrl(c.fileId, true)} target="_blank" rel="noopener">file</a></>}</td>
                    <td>{c.issuer ?? "—"}{c.number ? ` · ${c.number}` : ""}</td>
                    <td>{c.completedOn ? fmtDate(c.completedOn) : "—"}</td>
                    <td>{c.expiresOn ? fmtDate(c.expiresOn) : <span className="text-slate-500">Not recorded</span>}</td>
                    <td><Badge tone={CERT_TONE[c.state]}>{CERT_LABEL[c.state]}</Badge>{c.verificationNote && <span className="block text-xs text-slate-500">{c.verificationNote}</span>}</td>
                    <td>{manage && (
                      <div className="flex flex-wrap gap-1">
                        {c.verification !== "VERIFIED" && c.userId !== actor.userId && <ConfirmAction action={verifyCertificationAction} fields={{ id: c.id, decision: "VERIFIED", expectedVersion: String(c.version) }} label="Verify" variant="success" confirmText="Confirm you checked the certificate document against these details. A file must be attached." />}
                        {c.verification !== "REJECTED" && c.userId !== actor.userId && <ConfirmAction action={verifyCertificationAction} fields={{ id: c.id, decision: "REJECTED", expectedVersion: String(c.version) }} label="Reject" variant="danger" confirmText="Reject this certification record?" requireReason />}
                        <ConfirmAction action={archiveCertificationAction} fields={{ id: c.id, archive: "1" }} label="Archive" confirmText="Archive this record? It stays in history." requireReason />
                      </div>
                    )}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </Card>
        </div>
        {manage && (
          <div className="space-y-6">
            <Card title="Record a certification">
              <ActionForm action={addCertificationAction} resetOnSuccess>
                <label className="block"><span className="label">Person</span><select name="userId" className="input" required>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
                <label className="mt-3 block"><span className="label">Certification</span><input name="name" className="input" required /></label>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className="block"><span className="label">Issuer</span><input name="issuer" className="input" /></label>
                  <label className="block"><span className="label">Number</span><input name="number" className="input" /></label>
                  <label className="block"><span className="label">Completed on</span><input name="completedOn" type="date" className="input" /></label>
                  <label className="block"><span className="label">Expires on (as printed)</span><input name="expiresOn" type="date" className="input" /></label>
                </div>
                <label className="mt-3 block"><span className="label">Certificate file</span><input type="file" name="file" className="input" /></label>
                <label className="mt-3 block"><span className="label">Notes</span><input name="notes" className="input" /></label>
                <SubmitButton>Record</SubmitButton>
              </ActionForm>
            </Card>
            <Card title="Requirements">
              <ul className="mb-3 space-y-1 text-sm">{reg.requirements.map((r) => <li key={r.id} className="flex items-center justify-between gap-2"><span>{r.name} · {r.role ?? "project"}</span><ConfirmAction action={removeRequirementAction} fields={{ id: r.id }} label="Remove" confirmText="Remove this requirement?" requireReason /></li>)}</ul>
              <ActionForm action={addRequirementAction} resetOnSuccess>
                <label className="block"><span className="label">Certification required</span><input name="name" className="input" required /></label>
                <label className="mt-3 block"><span className="label">For role</span><select name="role" className="input"><option value="">—</option>{["EXECUTIVE", "MANAGER", "FINANCE", "ESTIMATOR", "C_AREA", "FIELD"].map((r) => <option key={r}>{r}</option>)}</select></label>
                <label className="mt-3 block"><span className="label">or for project</span><select name="projectId" className="input"><option value="">—</option>{projects.ok && projects.data.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></label>
                <label className="mt-3 block"><span className="label">Source / notes (e.g. client requirement)</span><input name="notes" className="input" /></label>
                <SubmitButton size="sm">Add requirement</SubmitButton>
              </ActionForm>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
