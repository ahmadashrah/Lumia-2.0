import { redirect } from "next/navigation";
import { getAuth } from "@/lib/server/session";
import { AuthShell } from "../shell";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { verifyMfaAction, logoutAction } from "../actions";

export default async function MfaPage() {
  const s = await getAuth();
  if (!s) redirect("/login");
  if (s.stage !== "mfa_verify") redirect("/");
  return (
    <AuthShell title="Two-step verification" subtitle="Enter the 6-digit code from your authenticator app.">
      <ActionForm action={verifyMfaAction}>
        <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus className="input text-center font-mono text-2xl tracking-[0.4em]" />
        <SubmitButton className="w-full" size="lg">Verify</SubmitButton>
      </ActionForm>
      <form action={logoutAction} className="mt-3 text-center">
        <button className="text-xs text-slate-500 hover:underline">Cancel and sign out</button>
      </form>
    </AuthShell>
  );
}
