import { requireAuth } from "@/lib/server/session";
import { Card, DefinitionList, PageHeader, Badge } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { changePasswordAction } from "@/app/login/actions";
import { PERMISSIONS } from "@/modules/platform/permissions/catalog";
import { getContactConsent } from "@/modules/ops/messages";
import { setContactConsentAction } from "@/app/(app)/ops/actions";

export const metadata = { title: "My account" };

export default async function AccountPage() {
  const { user, actor } = await requireAuth();
  const sharePhone = await getContactConsent(user.id);
  const perms = user.role === "CEO" ? ["All permissions (CEO)"] : PERMISSIONS.filter((p) => actor.permissions.has(p.key)).map((p) => p.label);
  return (
    <>
      <PageHeader title="My account" subtitle={user.email} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Profile">
          <DefinitionList items={[["Name", user.name], ["Role", user.role], ["Two-step verification", user.mfaEnabled ? "Enabled" : "Not enabled"], ["Language", user.preferredLanguage === "ar" ? "العربية" : "English"]]} />
          <div className="mt-4">
            <p className="label">My permissions</p>
            <div className="flex flex-wrap gap-1.5">{perms.length ? perms.map((p) => <Badge key={p}>{p}</Badge>) : <span className="text-sm text-slate-500">None granted yet. Contact the CEO.</span>}</div>
          </div>
        </Card>
        <Card title="Change password">
          <ActionForm action={changePasswordAction} resetOnSuccess>
            <label className="block"><span className="label">Current password</span><input name="current" type="password" required className="input" autoComplete="current-password" /></label>
            <label className="block"><span className="label">New password</span><input name="next" type="password" required minLength={12} className="input" autoComplete="new-password" /></label>
            <label className="block"><span className="label">Confirm</span><input name="confirm" type="password" required minLength={12} className="input" autoComplete="new-password" /></label>
            <SubmitButton>Change password</SubmitButton>
          </ActionForm>
        </Card>
        {user.role !== "FIELD" && (
          <Card title="Employee portal contact">
            <ActionForm action={setContactConsentAction}>
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" name="sharePhone" defaultChecked={sharePhone} className="mt-1 h-4 w-4" />
                <span>Show my phone number{user.phone ? ` (${user.phone})` : ""} to field employees on projects I manage. Off by default; employees can always send me an in-app message.</span>
              </label>
              <SubmitButton size="sm">Save</SubmitButton>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
