import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { getAuth } from "@/lib/server/session";
import { beginMfaEnrollment } from "@/modules/platform/auth/service";
import { AuthShell } from "../shell";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { confirmMfaAction, logoutAction } from "../actions";

export default async function MfaSetupPage() {
  const s = await getAuth();
  if (!s) redirect("/login");
  if (s.stage !== "mfa_enroll") redirect("/");
  const { secret, otpauthUrl } = await beginMfaEnrollment(s);
  const qr = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 200 });
  return (
    <AuthShell title="Set up two-step verification" subtitle="Your role requires multifactor authentication.">
      <ol className="mb-4 list-decimal space-y-1 ps-5 text-sm text-slate-600 dark:text-slate-300">
        <li>Open an authenticator app (Microsoft Authenticator, Google Authenticator, 1Password…).</li>
        <li>Scan this code, or enter the key manually.</li>
        <li>Enter the 6-digit code shown in the app.</li>
      </ol>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qr} alt="Authenticator QR code" className="mx-auto rounded-lg border border-slate-200" width={200} height={200} />
      <p className="mt-2 text-center font-mono text-xs break-all text-slate-500 select-all">{secret}</p>
      <ActionForm action={confirmMfaAction} className="mt-4">
        <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required className="input text-center font-mono text-2xl tracking-[0.4em]" />
        <SubmitButton className="w-full" size="lg">Activate</SubmitButton>
      </ActionForm>
      <form action={logoutAction} className="mt-3 text-center">
        <button className="text-xs text-slate-500 hover:underline">Cancel and sign out</button>
      </form>
    </AuthShell>
  );
}
