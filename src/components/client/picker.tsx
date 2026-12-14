"use client";

import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import type { ActionResult } from "./action-form";

export interface PickerOption {
  id: string;
  label: string;
  sub?: string | null;
}

/**
 * Search-as-you-type picker backed by a server lookup action. The chosen id is submitted in a hidden input.
 * Nothing is created from here: it only selects existing records.
 */
export function Picker({ name, lookup, initial, placeholder = "Type to search…", required, onChange }: {
  name: string;
  lookup: (q: string) => Promise<ActionResult<PickerOption[]>>;
  initial?: PickerOption | null;
  placeholder?: string;
  required?: boolean;
  onChange?: (o: PickerOption | null) => void;
}) {
  const [value, setValue] = useState<PickerOption | null>(initial ?? null);
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState<PickerOption[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      const r = await lookup(q);
      if (n !== seq.current) return;
      if (r.ok) {
        setOpts(r.data);
        setErr(null);
      } else setErr(r.error);
      setOpen(true);
    }, 250);
    return () => clearTimeout(t);
  }, [q, lookup]);

  function choose(o: PickerOption | null) {
    setValue(o);
    setOpen(false);
    setQ("");
    onChange?.(o);
  }

  return (
    <div className="relative">
      <input type="hidden" name={name} value={value?.id ?? ""} />
      {value ? (
        <div className="input flex items-center justify-between gap-2">
          <span className="truncate"><span className="font-medium">{value.label}</span>{value.sub && <span className="ms-2 text-xs text-slate-500">{value.sub}</span>}</span>
          <button type="button" aria-label="Clear selection" onClick={() => choose(null)} className="text-slate-400 hover:text-slate-700"><X size={16} /></button>
        </div>
      ) : (
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            className="input ps-9"
            value={q}
            placeholder={placeholder}
            onChange={(e) => {
              setQ(e.target.value);
              if (e.target.value.trim().length < 2) setOpen(false);
            }}
            onFocus={() => opts.length && setOpen(true)}
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
            required={required && !value}
            aria-autocomplete="list"
          />
        </div>
      )}
      {open && !value && (
        <ul role="listbox" className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg dark:border-navy-700 dark:bg-navy-900">
          {err && <li className="px-3 py-2 text-sm text-red-600">{err}</li>}
          {!err && opts.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">No matches.</li>}
          {opts.map((o) => (
            <li key={o.id}>
              <button type="button" role="option" aria-selected={false} onClick={() => choose(o)} className="block w-full px-3 py-2 text-start text-sm hover:bg-slate-50 dark:hover:bg-navy-800">
                <span className="font-medium">{o.label}</span>
                {o.sub && <span className="ms-2 text-xs text-slate-500">{o.sub}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
