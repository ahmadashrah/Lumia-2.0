"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { add, formatMoney, parseAmount } from "@/lib/money";
import { ActionForm, SubmitButton, type FormAction } from "./action-form";
import { Badge, buttonClass } from "../ui";

const ok = (s: string) => parseAmount(s === "" ? "0" : s, 2);

// ── Budget editor ──
export interface BudgetLine { category: string; description: string; amount: string }

export function BudgetEditor({ revisionId, projectId, version, currency, initial, initialNotes, categories, action }: { revisionId: string; projectId: string; version: number; currency: string; initial: BudgetLine[]; initialNotes: string; categories: Array<{ key: string; label: string }>; action: FormAction }) {
  const [lines, setLines] = useState<BudgetLine[]>(initial);
  const [notes, setNotes] = useState(initialNotes);
  const [ver, setVer] = useState(version);
  const bad = lines.some((l) => !ok(l.amount) || ok(l.amount)!.isNegative());
  const total = bad ? null : add(...lines.map((l) => l.amount || "0"));
  const set = (i: number, p: Partial<BudgetLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  return (
    <ActionForm action={action} onSuccess={(d) => setVer((d as { version: number }).version)} className="space-y-3">
      <input type="hidden" name="revisionId" value={revisionId} />
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="version" value={ver} />
      <input type="hidden" name="payload" value={JSON.stringify({ notes, lines })} />
      <table className="table-base">
        <thead><tr><th>Category</th><th>Description</th><th className="w-40 text-end">Amount ({currency})</th><th /></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td><select aria-label={`Budget line ${i + 1} category`} className="input" value={l.category} onChange={(e) => set(i, { category: e.target.value })}>{categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></td>
              <td><input aria-label={`Budget line ${i + 1} description`} className="input" value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
              <td><input aria-label={`Budget line ${i + 1} amount`} inputMode="decimal" className="input text-end" value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} /></td>
              <td><button type="button" aria-label={`Remove budget line ${i + 1}`} className={buttonClass("ghost", "sm")} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button></td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={2} className="text-end font-semibold">Total</td><td className="text-end font-semibold tabular-nums">{total ? formatMoney(total, currency) : <span className="text-red-700">check amounts</span>}</td><td /></tr></tfoot>
      </table>
      <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setLines((ls) => [...ls, { category: categories[0].key, description: "", amount: "" }])}><Plus className="h-4 w-4" /> Add line</button>
      <label className="block"><span className="label">Notes</span><textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      <SubmitButton>Save draft</SubmitButton>
    </ActionForm>
  );
}

// ── Expense document editor with split allocations ──
export interface AllocState { target: string; category: string; internalPoId: string; amount: string; tax: string; memo: string }
export interface ExpenseState {
  type: string; supplier: string; documentNumber: string; documentDate: string; periodKey: string; currency: string; subtotal: string; tax: string; description: string; duplicateOverrideReason: string; allocations: AllocState[];
}
export interface AllocOptions {
  projects: Array<{ id: string; name: string; jobNumber: string; currency: string }>;
  pos: Array<{ id: string; number: string; projectId: string; description: string }>;
  overheadCategories: Array<{ id: string; name: string }>;
}

function toPayload(s: ExpenseState) {
  return {
    ...s,
    subtotal: s.subtotal.trim(),
    tax: s.tax.trim() || "0",
    allocations: s.allocations.map((a) => ({
      projectId: a.target.startsWith("P:") ? a.target.slice(2) : null,
      overheadCategoryId: a.target.startsWith("O:") ? a.target.slice(2) : null,
      category: a.target.startsWith("P:") ? a.category : null,
      internalPoId: a.target.startsWith("P:") ? a.internalPoId || null : null,
      amount: a.amount || "0", tax: a.tax || "0", memo: a.memo,
    })),
  };
}

export function ExpenseEditor({ docId, version, initial, options, categories, currencies, action, submitLabel, withFile }: {
  docId?: string; version?: number; initial: ExpenseState; options: AllocOptions; categories: Array<{ key: string; label: string }>; currencies: readonly string[]; action: FormAction; submitLabel: string; withFile?: boolean;
}) {
  const [st, setSt] = useState<ExpenseState>(initial);
  const [ver, setVer] = useState(version ?? 0);
  const set = <K extends keyof ExpenseState>(k: K, v: ExpenseState[K]) => setSt((s) => ({ ...s, [k]: v }));
  const setA = (i: number, p: Partial<AllocState>) => setSt((s) => ({ ...s, allocations: s.allocations.map((a, j) => (j === i ? { ...a, ...p } : a)) }));
  const rec = useMemo(() => {
    const nums = [st.subtotal, st.tax, ...st.allocations.flatMap((a) => [a.amount, a.tax])];
    if (nums.some((n) => !ok(n))) return null;
    const allocated = add(...st.allocations.map((a) => a.amount || "0"));
    const allocatedTax = add(...st.allocations.map((a) => a.tax || "0"));
    return { allocated, allocatedTax, amountDiff: ok(st.subtotal)!.minus(allocated), taxDiff: ok(st.tax)!.minus(allocatedTax) };
  }, [st]);
  const cur = st.currency || "CAD";
  const projectsInCurrency = options.projects.filter((p) => p.currency === st.currency);
  return (
    <ActionForm action={action} onSuccess={(d) => d && typeof d === "object" && "version" in d && setVer((d as { version: number }).version)} className="space-y-5">
      {docId && <input type="hidden" name="docId" value={docId} />}
      <input type="hidden" name="version" value={ver} />
      <input type="hidden" name="payload" value={JSON.stringify(toPayload(st))} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block"><span className="label">Type</span>
          <select className="input" value={st.type} onChange={(e) => set("type", e.target.value)}>
            <option value="SUPPLIER_INVOICE">Supplier invoice</option><option value="PAYROLL">Payroll journal</option><option value="RECEIPT">Receipt</option><option value="OTHER">Other expense</option>
          </select>
        </label>
        <label className="block"><span className="label">Supplier{st.type === "SUPPLIER_INVOICE" ? " *" : ""}</span><input className="input" value={st.supplier} onChange={(e) => set("supplier", e.target.value)} /></label>
        <label className="block"><span className="label">Document / invoice number{st.type === "SUPPLIER_INVOICE" ? " *" : ""}</span><input className="input" value={st.documentNumber} onChange={(e) => set("documentNumber", e.target.value)} /></label>
        <label className="block"><span className="label">Document date *</span><input type="date" className="input" value={st.documentDate} onChange={(e) => set("documentDate", e.target.value)} /></label>
        <label className="block"><span className="label">Posting period (optional, YYYY-MM)</span><input className="input" placeholder="Month of the document" value={st.periodKey} onChange={(e) => set("periodKey", e.target.value)} /></label>
        <label className="block"><span className="label">Currency *</span>
          <select className="input" value={st.currency} onChange={(e) => set("currency", e.target.value)}><option value="" disabled>Choose…</option>{currencies.map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        <label className="block"><span className="label">Subtotal (before tax) *</span><input inputMode="decimal" className="input" value={st.subtotal} onChange={(e) => set("subtotal", e.target.value)} /></label>
        <label className="block"><span className="label">Tax</span><input inputMode="decimal" className="input" value={st.tax} onChange={(e) => set("tax", e.target.value)} /></label>
      </div>
      <label className="block"><span className="label">Description</span><input className="input" value={st.description} onChange={(e) => set("description", e.target.value)} /></label>
      {withFile && <label className="block"><span className="label">Document file (PDF or image)</span><input type="file" name="file" className="input" /></label>}

      <div>
        <p className="mb-2 text-sm font-semibold">Allocations</p>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-navy-800">
          <table className="table-base min-w-[900px]">
            <thead><tr><th>Project or company overhead</th><th>Cost category</th><th>Internal PO</th><th className="w-32">Amount</th><th className="w-28">Tax</th><th>Memo</th><th /></tr></thead>
            <tbody>
              {st.allocations.map((a, i) => {
                const isProject = a.target.startsWith("P:");
                const pos = isProject ? options.pos.filter((p) => p.projectId === a.target.slice(2)) : [];
                return (
                  <tr key={i}>
                    <td>
                      <select aria-label={`Allocation ${i + 1} target`} className="input" value={a.target} onChange={(e) => setA(i, { target: e.target.value, internalPoId: "" })}>
                        <option value="">Choose…</option>
                        <optgroup label={`Projects (${st.currency || "choose currency"})`}>{projectsInCurrency.map((p) => <option key={p.id} value={`P:${p.id}`}>{p.jobNumber} — {p.name}</option>)}</optgroup>
                        <optgroup label="Company overhead">{options.overheadCategories.map((o) => <option key={o.id} value={`O:${o.id}`}>{o.name}</option>)}</optgroup>
                      </select>
                    </td>
                    <td>{isProject ? <select aria-label={`Allocation ${i + 1} category`} className="input" value={a.category} onChange={(e) => setA(i, { category: e.target.value })}><option value="">Choose…</option>{categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select> : <span className="text-xs text-slate-500">—</span>}</td>
                    <td>{isProject ? <select aria-label={`Allocation ${i + 1} PO`} className="input" value={a.internalPoId} onChange={(e) => setA(i, { internalPoId: e.target.value })}><option value="">No PO</option>{pos.map((p) => <option key={p.id} value={p.id}>{p.number}</option>)}</select> : <span className="text-xs text-slate-500">—</span>}</td>
                    <td><input aria-label={`Allocation ${i + 1} amount`} inputMode="decimal" className="input" value={a.amount} onChange={(e) => setA(i, { amount: e.target.value })} /></td>
                    <td><input aria-label={`Allocation ${i + 1} tax`} inputMode="decimal" className="input" value={a.tax} onChange={(e) => setA(i, { tax: e.target.value })} /></td>
                    <td><input aria-label={`Allocation ${i + 1} memo`} className="input" value={a.memo} onChange={(e) => setA(i, { memo: e.target.value })} /></td>
                    <td><button type="button" aria-label={`Remove allocation ${i + 1}`} className={buttonClass("ghost", "sm")} onClick={() => setSt((s) => ({ ...s, allocations: s.allocations.filter((_, j) => j !== i) }))}><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setSt((s) => ({ ...s, allocations: [...s.allocations, { target: "", category: "", internalPoId: "", amount: "", tax: "", memo: "" }] }))}><Plus className="h-4 w-4" /> Add allocation</button>
          <span aria-live="polite" className="text-sm">
            {!rec ? <Badge tone="red">Check amounts</Badge> : rec.amountDiff.isZero() && rec.taxDiff.isZero() ? <Badge tone="green">Reconciled: allocations equal the document</Badge> : <Badge tone="amber">Unallocated: {formatMoney(rec.amountDiff, cur)} + tax {formatMoney(rec.taxDiff, cur)}</Badge>}
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-500">A draft can be saved unbalanced; it can only be posted when allocations equal the subtotal and the tax exactly.</p>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-slate-600 dark:text-slate-300">LUMIA warned about a possible duplicate</summary>
        <label className="mt-2 block"><span className="label">Reason this is a different document</span><input className="input" value={st.duplicateOverrideReason} onChange={(e) => set("duplicateOverrideReason", e.target.value)} /></label>
      </details>
      <SubmitButton>{submitLabel}</SubmitButton>
    </ActionForm>
  );
}
