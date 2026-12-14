"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import clsx from "clsx";
import { buttonClass } from "../ui";

export type ActionResult<T = unknown> = { ok: true; data: T; message?: string } | { ok: false; error: string; code?: string; fieldErrors?: Record<string, string> };
export type FormAction = (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;

/** Pending state for forms submitted through ActionForm (which does not use the native form action). */
const PendingContext = createContext(false);

export function SubmitButton({ children, pendingLabel, variant = "primary", size = "md", className, name, value, disabled }: { children: ReactNode; pendingLabel?: string; variant?: "primary" | "secondary" | "danger" | "success" | "ghost"; size?: "sm" | "md" | "lg"; className?: string; name?: string; value?: string; disabled?: boolean }) {
  const { pending: nativePending } = useFormStatus();
  const ctxPending = useContext(PendingContext);
  const pending = nativePending || ctxPending;
  return (
    <button type="submit" name={name} value={value} disabled={pending || disabled} className={clsx(buttonClass(variant, size), className)} aria-busy={pending}>
      {pending && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {pending ? (pendingLabel ?? "Working…") : children}
    </button>
  );
}

/** "duplicateOverrideReason" / "channels.0" → "Duplicate override reason" / "Channels 1". */
function humanizeKey(k: string) {
  const words = k
    .split(".")
    .map((p) => (/^\d+$/.test(p) ? String(Number(p) + 1) : p.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()))
    .join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function FormMessage({ state }: { state: ActionResult | null }) {
  if (!state) return null;
  if (state.ok) return state.message ? <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">{state.message}</p> : null;
  return (
    <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-300">
      {state.error}
      {state.fieldErrors && Object.keys(state.fieldErrors).length > 0 && (
        <ul className="mt-1 list-disc ps-5 text-xs">
          {Object.entries(state.fieldErrors).map(([k, v]) => (
            <li key={k}>
              <span className="font-medium">{k === "_" || v.toLowerCase().startsWith(humanizeKey(k).toLowerCase()) ? "" : `${humanizeKey(k)}: `}</span>
              {v}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Standard form wrapper around a server action. Renders errors/success inline and keeps
 * input values on failure. `resetOnSuccess` clears the form after a successful action.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess = false,
  onSuccess,
  messagePosition = "top",
}: {
  action: FormAction;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  onSuccess?: (data: unknown) => void;
  messagePosition?: "top" | "bottom";
}) {
  const [state, formAction, isPending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  const handled = useRef<ActionResult | null>(null);
  useEffect(() => {
    if (state && state !== handled.current && state.ok) {
      handled.current = state;
      if (resetOnSuccess) ref.current?.reset();
      onSuccess?.(state.data);
    }
  }, [state, resetOnSuccess, onSuccess]);
  return (
    // Submitted via onSubmit + transition (not the native form action) so React does not reset
    // the user's input when the server rejects it (validation errors, duplicate warnings, conflicts).
    <form
      ref={ref}
      onSubmit={(e) => {
        e.preventDefault();
        if (isPending) return;
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(() => formAction(fd));
      }}
      className={clsx("space-y-4", className)}
    >
      <PendingContext.Provider value={isPending}>
        {messagePosition === "top" && <FormMessage state={state} />}
        {children}
        {messagePosition === "bottom" && <FormMessage state={state} />}
      </PendingContext.Provider>
    </form>
  );
}

export function Field({ label, name, children, hint, required }: { label: string; name?: string; children?: ReactNode; hint?: ReactNode; required?: boolean }) {
  return (
    <label className="block">
      <span className="label">
        {label}
        {required && <span className="text-red-500"> *</span>}
      </span>
      {children ?? <input name={name} className="input" required={required} />}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

/** A button that runs a server action after an explicit confirmation step (for destructive / outward-facing actions). */
export function ConfirmAction({
  action,
  label,
  confirmText,
  fields,
  variant = "secondary",
  size = "sm",
  requireReason = false,
  reasonLabel = "Reason",
}: {
  action: FormAction;
  label: string;
  confirmText: string;
  fields?: Record<string, string>;
  variant?: "primary" | "secondary" | "danger" | "success" | "ghost";
  size?: "sm" | "md";
  requireReason?: boolean;
  reasonLabel?: string;
}) {
  const [state, formAction] = useActionState(action, null);
  const dlg = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (state?.ok) dlg.current?.close();
  }, [state]);
  return (
    <>
      <button type="button" className={buttonClass(variant, size)} onClick={() => dlg.current?.showModal()}>
        {label}
      </button>
      <dialog ref={dlg} className="m-auto w-[min(92vw,440px)] rounded-xl border border-slate-200 bg-white p-0 shadow-2xl backdrop:bg-navy-950/50 dark:border-navy-700 dark:bg-navy-900 dark:text-slate-100">
        <form action={formAction} className="space-y-4 p-5">
          <h3 className="text-base font-semibold">{label}</h3>
          <p className="text-sm text-slate-600 dark:text-slate-300">{confirmText}</p>
          {fields && Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          {requireReason && (
            <label className="block">
              <span className="label">{reasonLabel}</span>
              <textarea name="reason" required minLength={3} rows={2} className="input" />
            </label>
          )}
          <FormMessage state={state && !state.ok ? state : null} />
          <div className="flex justify-end gap-2">
            <button type="button" className={buttonClass("ghost")} onClick={() => dlg.current?.close()}>
              Cancel
            </button>
            <SubmitButton variant={variant === "secondary" ? "primary" : variant}>Confirm</SubmitButton>
          </div>
        </form>
      </dialog>
      {state?.ok && state.message && <span className="text-xs text-emerald-700">{state.message}</span>}
    </>
  );
}
