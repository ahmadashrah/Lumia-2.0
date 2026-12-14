import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getEstimate } from "@/modules/tender/estimates";
import { CATEGORY_LABEL, calculateEstimate } from "@/modules/tender/calc";
import { can } from "@/modules/platform/permissions/check";
import { CURRENCIES, formatMoney, formatPct } from "@/lib/money";
import { Card, DefinitionList, Notice, PageHeader, StatusBadge, fmtDateTime } from "@/components/ui";
import { ConfirmAction } from "@/components/client/action-form";
import { EstimateEditor } from "@/components/client/estimate-editor";
import { finalizeEstimateAction, saveEstimateAction } from "../../actions";

export default async function EstimatePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("tender.read", "tender");
  const { id } = await params;
  const e = await pageData(() => getEstimate(actor, id));
  const editable = e.status === "DRAFT" && can(actor, "tender.estimate.edit") && ["INVITED", "IN_PROGRESS", "SUBMITTED"].includes(e.tender.status);
  const name = (uid: string | null) => (uid ? (e.people.find((p) => p.id === uid)?.name ?? "Unknown") : "—");
  const t = calculateEstimate({ lines: e.lines.map((l) => ({ category: l.category, quantity: l.quantity, unitCost: l.unitCost })), overheadMode: e.overheadMode as "PERCENT", overheadValue: e.overheadValue, markupPercent: e.markupPercent, manualBidPrice: e.manualBidPrice });
  return (
    <>
      <PageHeader
        tone="tender"
        back={{ href: `/tender/${e.tenderId}?tab=estimates`, label: `${e.tender.code} — ${e.tender.opportunity.projectName}` }}
        title={`Estimate revision ${e.revision}`}
        actions={
          <>
            <StatusBadge status={e.status} />
            {editable && <ConfirmAction action={finalizeEstimateAction} variant="primary" label="Finalize" confirmText="Finalize this revision? Totals are recalculated and stored by the server, and the revision can no longer be changed. Save your draft first." fields={{ revisionId: e.id, version: String(e.version) }} />}
          </>
        }
      />
      {editable ? (
        <EstimateEditor
          revisionId={e.id}
          version={e.version}
          currencies={CURRENCIES}
          saveAction={saveEstimateAction}
          initial={{
            currency: e.currency, overheadMode: e.overheadMode as "PERCENT", overheadValue: e.overheadValue.toString(), markupPercent: e.markupPercent.toString(), manualBidPrice: e.manualBidPrice?.toFixed(2) ?? "", notes: e.notes ?? "",
            lines: e.lines.map((l) => ({ category: l.category, description: l.description, quantity: l.quantity.toString(), unit: l.unit ?? "", unitCost: l.unitCost.toString() })),
          }}
        />
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
          <Card title="Lines" padded={false}>
            <table className="table-base">
              <thead><tr><th>Category</th><th>Description</th><th>Qty</th><th>Unit</th><th>Unit cost</th><th className="text-end">Amount</th></tr></thead>
              <tbody>
                {e.lines.map((l) => (
                  <tr key={l.id}><td>{CATEGORY_LABEL[l.category]}</td><td>{l.description}</td><td className="tabular-nums">{l.quantity.toString()}</td><td>{l.unit ?? ""}</td><td className="tabular-nums">{l.unitCost.toString()}</td><td className="text-end tabular-nums">{formatMoney(l.amount, e.currency)}</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
          <div className="space-y-4">
            {e.status === "DRAFT" && <Notice tone="info">Read-only: you do not have estimate permission or the tender is closed.</Notice>}
            <Card title={e.status === "FINAL" ? "Stored totals (final)" : "Totals"}>
              <DefinitionList
                items={[
                  ["Direct cost", formatMoney(e.directCost ?? t.directCost, e.currency)],
                  ["Overhead", `${formatMoney(e.overheadAmount ?? t.overheadAmount, e.currency)} (${e.overheadMode === "FIXED" ? "fixed" : `${e.overheadValue.toString()}%`})`],
                  ["Total cost", formatMoney(e.totalCost ?? t.totalCost, e.currency)],
                  ["Markup", `${formatMoney(e.markupAmount ?? t.markupAmount, e.currency)} (${e.markupPercent.toString()}%)`],
                  ["Calculated bid", formatMoney(e.calculatedBid ?? t.calculatedBid, e.currency)],
                  ["Bid price", <strong key="b">{formatMoney(e.bidPrice ?? t.bidPrice, e.currency)}{e.manualBidPrice !== null ? " (manual)" : ""}</strong>],
                  ["Margin", formatPct(t.marginPercent)],
                  ["Finalized", e.finalizedAt ? `${fmtDateTime(e.finalizedAt)} by ${name(e.finalizedById)}` : "—"],
                  ["Created by", name(e.createdById)],
                  ["Notes", e.notes ?? "—"],
                ]}
              />
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
