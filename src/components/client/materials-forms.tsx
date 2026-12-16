"use client";

import { startTransition, useActionState, useState, type ReactNode } from "react";
import { FormMessage, SubmitButton, type FormAction, type ActionResult } from "./action-form";
import { buttonClass } from "../ui";

type Row = { filename?: string; line?: number; status: string; message?: string; revision?: number };
const TONE: Record<string, string> = {
  created: "text-emerald-700 dark:text-emerald-400",
  revised: "text-emerald-700 dark:text-emerald-400",
  skipped: "text-amber-700 dark:text-amber-400",
  failed: "text-red-700 dark:text-red-400",
};

/** A form whose action returns per-file / per-row results (uploads, CSV import) and lists them. */
export function ResultsForm({ action, children, submitLabel }: { action: FormAction; children: ReactNode; submitLabel: string }) {
  const [state, formAction, pending] = useActionState(action, null);
  const rows = state?.ok && Array.isArray(state.data) ? (state.data as Row[]) : null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        const fd = new FormData(e.currentTarget);
        startTransition(() => formAction(fd));
      }}
      className="space-y-4"
    >
      {!state?.ok && <FormMessage state={state} />}
      {children}
      <SubmitButton disabled={pending}>{pending ? "Working…" : submitLabel}</SubmitButton>
      {rows && (
        <div role="status" className="rounded-lg border border-slate-200 p-3 text-sm dark:border-navy-700">
          <p className="mb-2 font-medium">
            {rows.filter((r) => r.status === "created" || r.status === "revised").length} saved · {rows.filter((r) => r.status === "skipped").length} skipped · {rows.filter((r) => r.status === "failed").length} not saved
          </p>
          <ul className="max-h-72 space-y-1 overflow-auto">
            {rows.map((r, i) => (
              <li key={i} className="flex flex-wrap gap-x-2">
                <span className="font-mono text-xs">{r.filename ?? `Line ${r.line}`}</span>
                <span className={`font-semibold ${TONE[r.status] ?? ""}`}>{r.status}{r.revision ? ` (revision ${r.revision})` : ""}</span>
                {r.message && <span className="text-slate-600 dark:text-slate-400">{r.message}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}

/** Email editor for a drawdown request. The optional AI button only fills the fields; a person saves them. */
export function DrawdownEmailEditor({
  saveAction, aiAction, id, version, subject, body, contacts, selected, aiAvailable, disabled,
}: {
  saveAction: FormAction;
  aiAction: FormAction;
  id: string;
  version: number;
  subject: string;
  body: string;
  contacts: { id: string; label: string }[];
  selected: string[];
  aiAvailable: boolean;
  disabled: boolean;
}) {
  const [subj, setSubj] = useState(subject);
  const [text, setText] = useState(body);
  const [prep, setPrep] = useState<"MANUAL" | "AI">("MANUAL");
  const [state, formAction, pending] = useActionState(saveAction, null);
  const [aiState, aiFormAction, aiPending] = useActionState(async (p: ActionResult | null, fd: FormData) => {
    const r = await aiAction(p, fd);
    if (r.ok && r.data) {
      const d = r.data as { subject: string; body: string; clarifications: string[] };
      setSubj(d.subject);
      setText(d.body);
      setPrep("AI");
    }
    return r;
  }, null);
  const clarifications = aiState?.ok ? ((aiState.data as { clarifications?: string[] })?.clarifications ?? []) : [];
  return (
    <div className="space-y-4">
      {aiAvailable && !disabled && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            startTransition(() => aiFormAction(fd));
          }}
          className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm dark:border-violet-500/30 dark:bg-violet-500/10"
        >
          <input type="hidden" name="id" value={id} />
          <p className="mb-2">Optional: let the AI assistant suggest wording from the approved request data. It never chooses recipients and never sends.</p>
          <button type="submit" className={buttonClass("secondary", "sm")} disabled={aiPending}>{aiPending ? "Drafting…" : "Suggest wording with AI"}</button>
          {aiState && !aiState.ok && <div className="mt-2"><FormMessage state={aiState} /></div>}
          {aiState?.ok && <p className="mt-2 text-emerald-800 dark:text-emerald-300">AI wording placed below. Review and edit it, then save.</p>}
          {clarifications.length > 0 && <ul className="mt-2 list-disc ps-5 text-amber-800 dark:text-amber-300">{clarifications.map((c, i) => <li key={i}>{c}</li>)}</ul>}
        </form>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (pending) return;
          const fd = new FormData(e.currentTarget);
          startTransition(() => formAction(fd));
        }}
        className="space-y-4"
      >
        <FormMessage state={state} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="version" value={version} />
        <input type="hidden" name="preparation" value={prep} />
        <fieldset disabled={disabled} className="space-y-4">
          <div>
            <span className="label">Supplier recipients (configured representatives only)</span>
            {contacts.length === 0 ? (
              <p className="text-sm text-amber-700 dark:text-amber-300">No supplier representatives are configured. Add them under Supplier Contacts.</p>
            ) : (
              <div className="space-y-1">
                {contacts.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="recipients" value={c.id} defaultChecked={selected.includes(c.id)} /> {c.label}
                  </label>
                ))}
              </div>
            )}
          </div>
          <label className="block"><span className="label">Subject</span><input name="subject" className="input" value={subj} onChange={(e) => setSubj(e.target.value)} maxLength={200} required /></label>
          <label className="block"><span className="label">Email body</span><textarea name="body" rows={12} className="input font-mono text-sm" value={text} onChange={(e) => setText(e.target.value)} maxLength={8000} required /></label>
          <SubmitButton>Save email</SubmitButton>
        </fieldset>
      </form>
    </div>
  );
}
