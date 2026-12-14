import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { allocationOptions, getExpenseDoc } from "@/modules/finance/expenses";
import { periodKeyOf } from "@/modules/finance/periods";
import { can } from "@/modules/platform/permissions/check";
import { CURRENCIES, formatMoney } from "@/lib/money";
import { toDateOnlyString } from "@/lib/dates";
import { Badge, Card, DefinitionList, Notice, PageHeader, StatusBadge, Unavailable, fmtDate, fmtDateTime } from "@/components/ui";
import { FileLink } from "@/components/file-link";
import { ConfirmAction } from "@/components/client/action-form";
import { ExpenseEditor } from "@/components/client/finance-editors";
import * as A from "../../actions";
import { CATEGORY_OPTIONS, COST_CATEGORY_LABEL, DOC_TYPE_LABEL } from "../../shared";

export default async function ExpenseDocPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("finance.read", "finance");
  const { id } = await params;
  const d = await pageData(() => getExpenseDoc(actor, id));
  const edit = can(actor, "finance.edit");
  const who = (u: string | null) => (u ? (d.people.find((p) => p.id === u)?.name ?? "Unknown") : "—");
  const r = d.reconciliation;
  const options = edit && d.status === "DRAFT" ? await allocationOptions(actor) : null;
  const target = (a: (typeof d.allocations)[number]) => {
    if (a.projectId) { const p = d.projects.find((x) => x.id === a.projectId); return p ? <Link className="hover:underline" href={`/finance/projects/${p.id}?tab=costs`}>{p.jobNumber} · {p.name}</Link> : "Project"; }
    return <>Company overhead · {d.ohs.find((x) => x.id === a.overheadCategoryId)?.name ?? "Unknown"}</>;
  };
  return (
    <>
      <PageHeader
        tone="finance"
        back={{ href: "/finance/expenses", label: "Expenses" }}
        eyebrow={DOC_TYPE_LABEL[d.type]}
        title={`${d.supplier?.name ?? DOC_TYPE_LABEL[d.type]}${d.documentNumber ? ` · ${d.documentNumber}` : ""}`}
        subtitle={`${fmtDate(d.documentDate)} · period ${d.periodKey} · ${d.currency}`}
        actions={
          <>
            <StatusBadge status={d.status} />
            {edit && d.status === "DRAFT" && <ConfirmAction action={A.postExpenseAction} variant="primary" label="Post to ledger" confirmText="Post this document? Posted entries cannot be edited; corrections require a reversal. Save any changes first." fields={{ docId: id, version: String(d.version) }} />}
            {edit && d.status === "POSTED" && <ConfirmAction action={A.reverseExpenseAction} variant="danger" label="Reverse" confirmText={`Reverse this document? Negating entries are written in the current period (${periodKeyOf(new Date())}) unless it is closed. Then record a corrected document if needed.`} requireReason fields={{ docId: id }} />}
          </>
        }
      />
      {d.duplicateOverrideReason && <Notice tone="warn" title="Possible duplicate accepted">{d.duplicateOverrideReason}</Notice>}
      {d.status === "REVERSED" && <Notice tone="info" title="Reversed">{fmtDateTime(d.reversedAt)} by {who(d.reversedById)}: {d.reversalReason}. Reversal entries are in period {d.reversalPeriodKey}.</Notice>}
      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {options ? (
            <Card title="Edit draft">
              <ExpenseEditor
                docId={id}
                version={d.version}
                initial={{ type: d.type, supplier: d.supplier?.name ?? "", documentNumber: d.documentNumber ?? "", documentDate: toDateOnlyString(d.documentDate)!, periodKey: d.periodKey, currency: d.currency, subtotal: d.subtotal.toFixed(2), tax: d.tax.toFixed(2), description: d.description ?? "", duplicateOverrideReason: d.duplicateOverrideReason ?? "", allocations: d.allocations.map((a) => ({ target: a.projectId ? `P:${a.projectId}` : `O:${a.overheadCategoryId}`, category: a.category ?? "", internalPoId: a.internalPoId ?? "", amount: a.amount.toFixed(2), tax: a.tax.toFixed(2), memo: a.memo ?? "" })) }}
                options={options}
                categories={CATEGORY_OPTIONS}
                currencies={CURRENCIES}
                action={A.updateExpenseAction}
                submitLabel="Save draft"
              />
            </Card>
          ) : (
            <Card title="Allocations" padded={false}>
              <table className="table-base">
                <thead><tr><th>Target</th><th>Category</th><th>PO</th><th className="text-end">Amount</th><th className="text-end">Tax</th></tr></thead>
                <tbody>{d.allocations.map((a) => <tr key={a.id}><td>{target(a)}{a.memo && <span className="block text-xs text-slate-500">{a.memo}</span>}</td><td className="text-sm">{a.category ? COST_CATEGORY_LABEL[a.category] : "—"}</td><td className="font-mono text-xs">{a.internalPoId ? d.pos.find((p) => p.id === a.internalPoId)?.number : ""}</td><td className="text-end tabular-nums">{formatMoney(a.amount, d.currency)}</td><td className="text-end tabular-nums">{formatMoney(a.tax, d.currency)}</td></tr>)}</tbody>
              </table>
            </Card>
          )}
          <Card title="Ledger entries" subtitle="Append-only. Reversals are separate negating entries." padded={false}>
            {d.entries.length === 0 ? <p className="p-5 text-sm text-slate-500">Nothing posted yet.</p> : (
              <table className="table-base">
                <thead><tr><th>Kind</th><th>Period</th><th>Target</th><th className="text-end">Amount</th><th className="text-end">Tax</th><th>Recorded</th></tr></thead>
                <tbody>{d.entries.map((e) => <tr key={e.id}><td>{e.kind === "REVERSAL" ? <Badge tone="red">Reversal</Badge> : <Badge>Post</Badge>}</td><td className="font-mono text-xs">{e.periodKey}</td><td className="text-sm">{e.projectId ? (d.projects.find((p) => p.id === e.projectId)?.jobNumber ?? "Project") : (d.ohs.find((o) => o.id === e.overheadCategoryId)?.name ?? "Overhead")}{e.category ? ` · ${COST_CATEGORY_LABEL[e.category]}` : ""}</td><td className="text-end tabular-nums">{formatMoney(e.amount, e.currency)}</td><td className="text-end tabular-nums">{formatMoney(e.tax, e.currency)}</td><td className="text-xs">{fmtDateTime(e.createdAt)}</td></tr>)}</tbody>
              </table>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Document">
            <DefinitionList items={[
              ["Subtotal", formatMoney(d.subtotal, d.currency)],
              ["Tax", formatMoney(d.tax, d.currency)],
              ["Total", formatMoney(d.subtotal.plus(d.tax), d.currency)],
              ["Reconciliation", r.ok ? <Badge key="r" tone="green">Reconciled</Badge> : <Badge key="r" tone="amber">Off by {formatMoney(r.amountDiff, d.currency)} / tax {formatMoney(r.taxDiff, d.currency)}</Badge>],
              ["Description", d.description ?? "—"],
              ["File", d.file ? <FileLink key="f" file={d.file} compact /> : <Unavailable key="f" reason="No file attached" />],
              ["Created", `${fmtDateTime(d.createdAt)} · ${who(d.createdById)}`],
              ["Posted", d.postedAt ? `${fmtDateTime(d.postedAt)} · ${who(d.postedById)}` : "—"],
            ]} />
          </Card>
          {d.corrections.length > 0 && (
            <Card title="Corrections chain">
              <ul className="space-y-1 text-sm">
                {d.corrections.map((c) => <li key={c.id}><Link className="hover:underline" href={`/finance/expenses/${c.id}`}>{c.documentNumber ?? "Document"}</Link> — {c.id === d.correctsId ? "this document corrects it" : "corrects this document"} <StatusBadge status={c.status} /></li>)}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
