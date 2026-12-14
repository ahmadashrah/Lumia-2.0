"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { buttonClass } from "../ui";

export interface ChannelRow { kind: "EMAIL" | "PHONE" | "MOBILE"; value: string; label?: string | null; isPrimary?: boolean }

/** Emails and phone numbers. Submitted as parallel arrays (chKind/chValue/chLabel) + chPrimary indexes. */
export function ChannelsEditor({ initial }: { initial: ChannelRow[] }) {
  const [rows, setRows] = useState<Array<ChannelRow & { key: number }>>(() => (initial.length ? initial : [{ kind: "EMAIL" as const, value: "" }, { kind: "PHONE" as const, value: "" }]).map((r, i) => ({ ...r, key: i })));
  const [next, setNext] = useState(rows.length);
  const update = (key: number, patch: Partial<ChannelRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={r.key} className="grid grid-cols-[110px_1fr_110px_auto_auto] items-center gap-2">
          <select name="chKind" value={r.kind} onChange={(e) => update(r.key, { kind: e.target.value as ChannelRow["kind"] })} className="input" aria-label="Type">
            <option value="EMAIL">Email</option>
            <option value="PHONE">Phone</option>
            <option value="MOBILE">Mobile</option>
          </select>
          <input name="chValue" value={r.value} onChange={(e) => update(r.key, { value: e.target.value })} type={r.kind === "EMAIL" ? "email" : "tel"} className="input" aria-label="Value" placeholder={r.kind === "EMAIL" ? "name@company.com" : "+1 604 555 0100"} />
          <input name="chLabel" value={r.label ?? ""} onChange={(e) => update(r.key, { label: e.target.value })} className="input" aria-label="Label" placeholder="Work, cell…" />
          <label className="flex items-center gap-1 text-xs" title="Primary for this type">
            <input type="checkbox" name="chPrimary" value={String(i)} checked={!!r.isPrimary} onChange={(e) => update(r.key, { isPrimary: e.target.checked })} /> Primary
          </label>
          <button type="button" aria-label="Remove" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="text-slate-400 hover:text-red-600"><Trash2 size={16} /></button>
        </div>
      ))}
      <button type="button" className={buttonClass("ghost", "sm")} onClick={() => { setRows((rs) => [...rs, { kind: "EMAIL", value: "", key: next }]); setNext((n) => n + 1); }}>
        <Plus size={14} /> Add email or phone
      </button>
    </div>
  );
}

/** Company-defined extra fields (label/value). No fields are pre-invented. */
export function CustomFieldsEditor({ initial }: { initial: Array<{ label: string; value: string }> }) {
  const [rows, setRows] = useState(() => initial.map((r, i) => ({ ...r, key: i })));
  const [next, setNext] = useState(initial.length);
  return (
    <div className="space-y-2">
      {rows.length === 0 && <p className="text-xs text-slate-500">No custom fields.</p>}
      {rows.map((r) => (
        <div key={r.key} className="grid grid-cols-[1fr_2fr_auto] gap-2">
          <input name="cfLabel" defaultValue={r.label} className="input" placeholder="Field name" aria-label="Field name" maxLength={60} />
          <input name="cfValue" defaultValue={r.value} className="input" placeholder="Value" aria-label="Value" maxLength={500} />
          <button type="button" aria-label="Remove" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="text-slate-400 hover:text-red-600"><Trash2 size={16} /></button>
        </div>
      ))}
      {rows.length < 30 && (
        <button type="button" className={buttonClass("ghost", "sm")} onClick={() => { setRows((rs) => [...rs, { label: "", value: "", key: next }]); setNext((n) => n + 1); }}>
          <Plus size={14} /> Add field
        </button>
      )}
    </div>
  );
}

/** Shown on create forms: only needed when LUMIA warns about a possible duplicate. */
export function DuplicateOverride({ what }: { what: string }) {
  return (
    <details className="rounded-lg border border-dashed border-slate-300 p-3 text-sm dark:border-navy-700">
      <summary className="cursor-pointer text-slate-600 dark:text-slate-300">LUMIA warned about a possible duplicate, but this is a different {what}</summary>
      <label className="mt-2 block">
        <span className="label">Reason (recorded in the audit log)</span>
        <textarea name="duplicateOverrideReason" rows={2} className="input" minLength={5} placeholder={`Why this is a different ${what}`} />
      </label>
    </details>
  );
}
