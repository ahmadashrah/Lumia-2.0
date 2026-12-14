"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/client/action-form";
import { createUserAction } from "../actions";

const ROLES = [
  ["EXECUTIVE", "Authorized executive"],
  ["MANAGER", "Manager"],
  ["FINANCE", "Finance employee"],
  ["ESTIMATOR", "Estimating employee"],
  ["C_AREA", "C-Area employee"],
  ["FIELD", "Field employee"],
];

export function CreateUserForm() {
  const [state, action] = useActionState(createUserAction, null);
  const created = state?.ok ? (state.data as { tempPassword: string; email: string; userId: string }) : null;
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state && !state.ok ? state : null} />
      {created && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          <p className="font-semibold">Account created for {created.email}</p>
          <p className="mt-1">One-time temporary password (shown only once — give it to the employee privately):</p>
          <p className="mt-1 rounded bg-white px-2 py-1 font-mono select-all">{created.tempPassword}</p>
          <a className="mt-2 inline-block text-xs font-medium underline" href={`/admin/users/${created.userId}`}>
            Set permissions →
          </a>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">Full name *</span><input name="name" required minLength={2} className="input" /></label>
        <label className="block"><span className="label">Email *</span><input name="email" type="email" required className="input" /></label>
        <label className="block">
          <span className="label">Role *</span>
          <select name="role" required className="input">
            {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">Mobile phone</span><input name="phone" className="input" /></label>
        <label className="block">
          <span className="label">Preferred language</span>
          <select name="preferredLanguage" className="input" defaultValue="en">
            <option value="en">English</option>
            <option value="ar">العربية (Arabic)</option>
          </select>
        </label>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="applyTemplate" className="mt-0.5" />
        <span>Apply the suggested permission template for this role. <span className="text-slate-500">Leave unchecked to start with no access (deny by default).</span></span>
      </label>
      <SubmitButton>Create account</SubmitButton>
    </form>
  );
}
