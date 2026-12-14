"use client";
import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/client/action-form";
import { resetPasswordAction } from "../../actions";

export function ResetPassword({ userId }: { userId: string }) {
  const [state, action] = useActionState(resetPasswordAction, null);
  const pw = state?.ok ? (state.data as { tempPassword: string }).tempPassword : null;
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="userId" value={userId} />
      <FormMessage state={state && !state.ok ? state : null} />
      {pw && <p className="rounded bg-emerald-50 p-2 text-sm text-emerald-900">New temporary password (shown once): <span className="font-mono select-all">{pw}</span></p>}
      <SubmitButton variant="secondary" size="sm">Issue temporary password</SubmitButton>
    </form>
  );
}
