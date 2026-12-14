import { redirect } from "next/navigation";
import { getAuth } from "@/lib/server/session";
import { AuthShell } from "../shell";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { changePasswordAction } from "../actions";

export default async function PasswordPage() {
  const s = await getAuth();
  if (!s) redirect("/login");
  if (s.stage !== "change_password") redirect("/");
  return (
    <AuthShell title="Choose a new password" subtitle="You must replace your temporary password before continuing.">
      <ActionForm action={changePasswordAction}>
        <label className="block"><span className="label">Temporary password</span><input name="current" type="password" autoComplete="current-password" required className="input" /></label>
        <label className="block"><span className="label">New password</span><input name="next" type="password" autoComplete="new-password" required minLength={12} className="input" /></label>
        <label className="block"><span className="label">Confirm new password</span><input name="confirm" type="password" autoComplete="new-password" required minLength={12} className="input" /></label>
        <p className="text-xs text-slate-500">At least 12 characters using three of: lowercase, uppercase, digits, symbols.</p>
        <SubmitButton className="w-full" size="lg">Save password</SubmitButton>
      </ActionForm>
    </AuthShell>
  );
}
