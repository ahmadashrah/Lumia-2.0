"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { calculateEstimate, CATEGORY_LABEL, LINE_CATEGORIES, type LineCategory } from "@/modules/tender/calc";
import { formatMoney, formatPct, parseAmount } from "@/lib/money";
import { ActionForm, SubmitButton, type FormAction } from "./action-form";
import { buttonClass } from "../ui";

export interface EditorLine { category: LineCategory; description: string; quantity: string; unit: string; unitCost: string }
export interface EditorState { currency: string; overheadMode: "PERCENT" | "FIXED"; overheadValue: string; markupPercent: string; manualBidPrice: string; notes: string; lines: EditorLine[] }

const num = (s: string, dp: number) => parseAmount(s === "" ? "0" : s, dp);

/**
 * Estimate editor with a live preview. The preview uses exactly the same calculation module as the server,
 * which recomputes and stores totals on finalize — the browser value is never trusted.
 */
export function EstimateEditor({ revisionId, version, initial, currencies, saveAction }: { revisionId: string; version: number; initial: EditorState; currencies: readonly string[]; saveAction: FormAction }) {
  const [st, setSt] = useState<EditorState>(initial);
  const [ver, setVer] = useState(version);
  const set = <K extends keyof EditorState>(k: K, v: EditorState[K]) => setSt((s) => ({ ...s, [k]: v }));
  const setLine = (i: number, patch: Partial<EditorLine>) => setSt((s) => ({ ...s, lines: s.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));

  const invalid = useMemo(() => {
    const bad: string[] = [];
    st.lines.forEach((l, i) => {
      if (!num(l.quantity, 4) || num(l.quantity, 4)!.isNegative()) bad.push(`Line ${i + 1}: quantity`);
      if (!num(l.unitCost, 4) || num(l.unitCost, 4)!.isNegative()) bad.push(`Line ${i + 1}: unit cost`);
    });
    if (!num(st.overheadValue, 4)) bad.push("Overhead");
    if (!num(st.markupPercent, 4)) bad.push("Markup %");
    if (st.manualBidPrice && !num(st.manualBidPrice, 2)) bad.push("Bid price");
    return bad;
  }, [st]);

  const totals = useMemo(() => {
    if (invalid.length) return null;
    return calculateEstimate({ lines: st.lines.map((l) => ({ category: l.category, quantity: l.quantity || "0", unitCost: l.unitCost || "0" })), overheadMode: st.overheadMode, overheadValue: st.overheadValue || "0", markupPercent: st.markupPercent || "0", manualBidPrice: st.manualBidPrice || null });
  }, [st, invalid]);
  const m = (v: Parameters<typeof formatMoney>[0]) => formatMoney(v, st.currency);

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
      <div className="space-y-4">
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-navy-800">
          <table className="table-base min-w-[760px]">
            <thead><tr><th>Category</th><th>Description</th><th className="w-24">Qty</th><th className="w-20">Unit</th><th className="w-28">Unit cost</th><th className="w-28 text-end">Amount</th><th /></tr></thead>
            <tbody>
              {st.lines.map((l, i) => (
                <tr key={i}>
                  <td><select aria-label={`Line ${i + 1} category`} className="input" value={l.category} onChange={(e) => setLine(i, { category: e.target.value as LineCategory })}>{LINE_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></td>
                  <td><input aria-label={`Line ${i + 1} description`} className="input" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} /></td>
                  <td><input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" className="input" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} /></td>
                  <td><input aria-label={`Line ${i + 1} unit`} className="input" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} /></td>
                  <td><input aria-label={`Line ${i + 1} unit cost`} inputMode="decimal" className="input" value={l.unitCost} onChange={(e) => setLine(i, { unitCost: e.target.value })} /></td>
                  <td className="text-end text-sm tabular-nums">{totals ? m(totals.lineAmounts[i]) : "—"}</td>
                  <td><button type="button" aria-label={`Remove line ${i + 1}`} className={buttonClass("ghost", "sm")} onClick={() => setSt((s) => ({ ...s, lines: s.lines.filter((_, j) => j !== i) }))}><Trash2 className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" className={buttonClass("secondary", "sm")} onClick={() => setSt((s) => ({ ...s, lines: [...s.lines, { category: "LABOUR", description: "", quantity: "", unit: "", unitCost: "" }] }))}><Plus className="h-4 w-4" /> Add line</button>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block"><span className="label">Currency</span><select className="input" value={st.currency} onChange={(e) => set("currency", e.target.value)}>{currencies.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="block"><span className="label">Overhead</span>
            <span className="flex gap-1">
              <select aria-label="Overhead mode" className="input w-24" value={st.overheadMode} onChange={(e) => set("overheadMode", e.target.value as "PERCENT")}><option value="PERCENT">%</option><option value="FIXED">Fixed</option></select>
              <input aria-label="Overhead value" inputMode="decimal" className="input" value={st.overheadValue} onChange={(e) => set("overheadValue", e.target.value)} />
            </span>
          </label>
          <label className="block"><span className="label">Markup %</span><input inputMode="decimal" className="input" value={st.markupPercent} onChange={(e) => set("markupPercent", e.target.value)} /></label>
          <label className="block"><span className="label">Bid price (manual, optional)</span><input inputMode="decimal" className="input" value={st.manualBidPrice} placeholder="Calculated" onChange={(e) => set("manualBidPrice", e.target.value)} /></label>
        </div>
        <label className="block"><span className="label">Notes</span><textarea rows={3} className="input" value={st.notes} onChange={(e) => set("notes", e.target.value)} /></label>
        <ActionForm action={saveAction} onSuccess={(d) => setVer((d as { version: number }).version)} messagePosition="bottom">
          <input type="hidden" name="revisionId" value={revisionId} />
          <input type="hidden" name="version" value={ver} />
          <input type="hidden" name="payload" value={JSON.stringify(st)} />
          <SubmitButton>Save draft</SubmitButton>
        </ActionForm>
      </div>
      <aside className="space-y-2 rounded-xl border border-slate-200 p-4 text-sm dark:border-navy-800" aria-live="polite">
        <p className="font-semibold">Live calculation</p>
        {!totals ? (
          <p className="text-red-700 dark:text-red-300">Check: {invalid.join(", ")}</p>
        ) : (
          <dl className="space-y-1 tabular-nums">
            {LINE_CATEGORIES.map((c) => <Row key={c} k={CATEGORY_LABEL[c]} v={m(totals.byCategory[c])} />)}
            <Row k="Direct cost" v={m(totals.directCost)} strong />
            <Row k="Overhead" v={m(totals.overheadAmount)} />
            <Row k="Total cost" v={m(totals.totalCost)} strong />
            <Row k="Markup" v={m(totals.markupAmount)} />
            <Row k="Calculated bid" v={m(totals.calculatedBid)} />
            <Row k={totals.manualBid ? "Bid price (manual)" : "Bid price"} v={m(totals.bidPrice)} strong />
            <Row k="Profit" v={m(totals.profit)} />
            <Row k="Margin" v={formatPct(totals.marginPercent)} />
            <Row k="Effective markup" v={formatPct(totals.effectiveMarkupPercent)} />
          </dl>
        )}
        <p className="pt-2 text-xs text-slate-500">Margin = profit ÷ bid price. Shown as n/a when the bid price is zero. Values are recalculated and stored by the server when the revision is finalized.</p>
      </aside>
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return <div className={`flex justify-between gap-3 ${strong ? "border-t border-slate-100 pt-1 font-semibold dark:border-navy-800" : ""}`}><dt>{k}</dt><dd>{v}</dd></div>;
}
