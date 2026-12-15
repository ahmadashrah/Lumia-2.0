import { fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { portalPasswordAction } from "../../actions";

export const metadata = { title: "Password" };

export default async function PortalPasswordPage() {
  const { t } = await fieldContext();
  return (
    <div className="space-y-4">
      <FieldHeader back={t.back} title={t.changePassword} href="/field/profile" />
      <ActionForm action={portalPasswordAction} resetOnSuccess className="card space-y-4 p-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">{t.passwordHint}</p>
        <label className="block"><span className="mb-1 block font-medium">{t.currentPassword}</span><input name="current" type="password" required className="input min-h-12 text-base" autoComplete="current-password" dir="ltr" /></label>
        <label className="block"><span className="mb-1 block font-medium">{t.newPassword}</span><input name="next" type="password" required minLength={12} className="input min-h-12 text-base" autoComplete="new-password" dir="ltr" /></label>
        <label className="block"><span className="mb-1 block font-medium">{t.confirmPassword}</span><input name="confirm" type="password" required minLength={12} className="input min-h-12 text-base" autoComplete="new-password" dir="ltr" /></label>
        <SubmitButton size="lg" className="w-full">{t.saveChanges}</SubmitButton>
      </ActionForm>
    </div>
  );
}
