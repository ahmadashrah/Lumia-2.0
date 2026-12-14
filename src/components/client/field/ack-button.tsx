"use client";

import { useActionState } from "react";
import { CheckCircle2 } from "lucide-react";
import { acknowledgePlanAction } from "@/app/(app)/ops/actions";
import { FormMessage, SubmitButton } from "../action-form";

/** The acknowledgement binds to the exact published version shown on screen. */
export function AckButton({ planId, version, label }: { planId: string; version: number; label: string }) {
  const [state, action] = useActionState(acknowledgePlanAction, null);
  return (
    <form action={action} className="space-y-2">
      {state && !state.ok && <FormMessage state={state} />}
      <input type="hidden" name="planId" value={planId} />
      <input type="hidden" name="version" value={version} />
      <SubmitButton size="lg" variant="success" className="w-full justify-center py-4 text-base shadow-lg" pendingLabel="…">
        <CheckCircle2 size={20} /> {label}
      </SubmitButton>
    </form>
  );
}
