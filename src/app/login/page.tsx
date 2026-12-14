import { redirect } from "next/navigation";
import { getAuth } from "@/lib/server/session";
import { AuthShell } from "./shell";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { loginAction } from "./actions";

export const metadata = { title: "Sign in" };

export default async function LoginPage() {
  const s = await getAuth();
  if (s?.stage === "active") redirect("/");
  return (
    <AuthShell title="Sign in" subtitle="Use your company account.">
      <ActionForm action={loginAction}>
        <label className="block">
          <span className="label">Email</span>
          <input name="email" type="email" autoComplete="username" required className="input" />
        </label>
        <label className="block">
          <span className="label">Password</span>
          <input name="password" type="password" autoComplete="current-password" required className="input" />
        </label>
        <SubmitButton className="w-full" size="lg" pendingLabel="Signing in…">Sign in</SubmitButton>
      </ActionForm>
    </AuthShell>
  );
}
