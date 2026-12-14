import { notFound } from "next/navigation";
import { requireCeoPage } from "@/lib/server/guards";
import { getUserDetail } from "@/modules/platform/users/service";
import { PERMISSIONS, isPrivilegedRole } from "@/modules/platform/permissions/catalog";
import { Badge, Card, DefinitionList, PageHeader, StatusBadge, fmtDateTime, Notice } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { setPermissionsAction, updateUserAction, setStatusAction, revokeSessionsAction, resetMfaAction } from "../../actions";
import { ResetPassword } from "./reset-password";

const MODULE_TITLES: Record<string, string> = { platform: "Platform", ops: "System A — Operations", crm: "System B — CRM", tender: "System C — Tender & Estimating", finance: "System D — Finance" };

export default async function UserDetail({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireCeoPage();
  const { id } = await params;
  const u = await getUserDetail(id);
  if (!u) notFound();
  const granted = new Set(u.permissions.map((p) => p.permission));
  const eligible = PERMISSIONS.filter((p) => p.eligibleRoles.includes(u.role));
  const groups = Object.entries(Object.groupBy(eligible, (p) => p.module));
  const isSelf = u.id === actor.userId;

  return (
    <>
      <PageHeader back={{ href: "/admin/users", label: "Users" }} title={u.name} subtitle={u.email} actions={<><Badge>{u.role}</Badge><StatusBadge status={u.status} /></>} />
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          {u.role === "CEO" ? (
            <Notice title="CEO account">The CEO holds every permission implicitly and controls all other accounts.</Notice>
          ) : (
            <Card title="Permissions" subtitle="Only permissions eligible for this role are listed. Unchecked = denied.">
              <ActionForm action={setPermissionsAction}>
                <input type="hidden" name="userId" value={u.id} />
                {groups.map(([mod, perms]) => (
                  <fieldset key={mod} className="rounded-lg border border-slate-200 p-3 dark:border-navy-700">
                    <legend className="px-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">{MODULE_TITLES[mod]}</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {perms!.map((p) => (
                        <label key={p.key} className="flex items-start gap-2 rounded-md p-1.5 text-sm hover:bg-slate-50 dark:hover:bg-navy-800">
                          <input type="checkbox" name="permission" value={p.key} defaultChecked={granted.has(p.key)} className="mt-0.5" />
                          <span><span className="font-medium">{p.label}</span><span className="block text-xs text-slate-500">{p.description}</span></span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
                <label className="block"><span className="label">Reason for change</span><input name="reason" className="input" placeholder="Optional, recorded in the audit log" /></label>
                <SubmitButton>Save permissions</SubmitButton>
              </ActionForm>
            </Card>
          )}
          <Card title={`Active sessions (${u.sessions.length})`} padded={false}>
            <table className="table-base">
              <thead><tr><th>Started</th><th>Last activity</th><th>IP</th><th>Device</th><th>MFA</th></tr></thead>
              <tbody>
                {u.sessions.length === 0 && <tr><td colSpan={5} className="text-center text-slate-500">No active sessions.</td></tr>}
                {u.sessions.map((s) => (
                  <tr key={s.id}><td>{fmtDateTime(s.createdAt)}</td><td>{fmtDateTime(s.lastSeenAt)}</td><td>{s.ip ?? "—"}</td><td className="max-w-[220px] truncate text-xs">{s.userAgent ?? "—"}</td><td>{s.mfaVerified ? "Yes" : "No"}</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Profile">
            <DefinitionList items={[["Created", fmtDateTime(u.createdAt)], ["MFA", u.mfaEnabled ? "Enrolled" : isPrivilegedRole(u.role) ? "Required at next sign-in" : "Not enrolled"], ["Must change password", u.mustChangePassword ? "Yes" : "No"], ["Locked until", u.lockedUntil ? fmtDateTime(u.lockedUntil) : null]]} />
            <ActionForm action={updateUserAction} className="mt-4">
              <input type="hidden" name="userId" value={u.id} />
              <label className="block"><span className="label">Name</span><input name="name" defaultValue={u.name} className="input" /></label>
              <label className="block"><span className="label">Phone</span><input name="phone" defaultValue={u.phone ?? ""} className="input" /></label>
              <label className="block"><span className="label">Language</span>
                <select name="preferredLanguage" defaultValue={u.preferredLanguage} className="input"><option value="en">English</option><option value="ar">العربية</option></select>
              </label>
              {u.role !== "CEO" && (
                <label className="block"><span className="label">Role</span>
                  <select name="role" defaultValue={u.role} className="input">
                    {["EXECUTIVE", "MANAGER", "FINANCE", "ESTIMATOR", "C_AREA", "FIELD"].map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                  <span className="mt-1 block text-xs text-slate-500">Changing role removes ineligible permissions and signs the user out.</span>
                </label>
              )}
              <SubmitButton variant="secondary">Save profile</SubmitButton>
            </ActionForm>
          </Card>
          {u.role !== "CEO" && (
            <Card title="Access control">
              <div className="flex flex-wrap gap-2">
                {u.status !== "ACTIVE" && <ConfirmAction action={setStatusAction} fields={{ userId: u.id, status: "ACTIVE" }} label="Reactivate" confirmText="The user will be able to sign in again." requireReason variant="success" />}
                {u.status === "ACTIVE" && <ConfirmAction action={setStatusAction} fields={{ userId: u.id, status: "SUSPENDED" }} label="Suspend" confirmText="Immediately signs the user out everywhere and blocks sign-in." requireReason variant="danger" />}
                {u.status !== "TERMINATED" && <ConfirmAction action={setStatusAction} fields={{ userId: u.id, status: "TERMINATED" }} label="Terminate" confirmText="For employees who have left. Immediately revokes all access. Records are preserved." requireReason variant="danger" />}
                <ConfirmAction action={revokeSessionsAction} fields={{ userId: u.id }} label="Sign out everywhere" confirmText="Revokes every active session for this user." requireReason />
                {!isSelf && <ConfirmAction action={resetMfaAction} fields={{ userId: u.id }} label="Reset MFA" confirmText="Removes the authenticator. The user must enroll again." requireReason />}
              </div>
              {!isSelf && <div className="mt-4 border-t border-slate-100 pt-4 dark:border-navy-800"><ResetPassword userId={u.id} /></div>}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
