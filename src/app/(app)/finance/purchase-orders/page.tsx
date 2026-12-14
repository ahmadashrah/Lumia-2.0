import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { listInternalPos } from "@/modules/finance/purchasing";
import { poPosition } from "@/modules/finance/calculations";
import { can } from "@/modules/platform/permissions/check";
import { formatMoney } from "@/lib/money";
import { Badge, Card, EmptyState, PageHeader, StatusBadge, fmtDate } from "@/components/ui";
import { COST_CATEGORY_LABEL, PO_STATUS_LABEL } from "../shared";
import { PoActions } from "../po-actions";

const FILTERS = ["PENDING_APPROVAL", "APPROVED", "DRAFT", "ALL"] as const;

export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const actor = await requirePagePermission("finance.read", "finance");
  const { status = "PENDING_APPROVAL" } = await searchParams;
  const rows = await listInternalPos(actor, { status });
  const canEdit = can(actor, "finance.edit");
  const canApprove = can(actor, "finance.po.approve");
  return (
    <>
      <PageHeader tone="finance" title="Internal purchase orders" subtitle="Approved POs are commitments; expenses posted against them reduce the remaining commitment. Create POs from a financial project." />
      <nav className="mb-4 flex flex-wrap gap-2" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <Link key={f} href={`/finance/purchase-orders?status=${f}`} className={`rounded-full px-3 py-1 text-sm ${status === f ? "bg-navy-900 text-white dark:bg-white dark:text-navy-900" : "bg-slate-100 text-slate-700 dark:bg-navy-800 dark:text-slate-200"}`}>
            {f === "ALL" ? "All" : PO_STATUS_LABEL[f]}
          </Link>
        ))}
      </nav>
      <Card padded={false}>
        {rows.length === 0 ? <div className="p-5"><EmptyState title="No purchase orders here" /></div> : (
          <table className="table-base">
            <thead><tr><th>PO</th><th>Project</th><th>Supplier / description</th><th>Category</th><th className="text-end">Total</th><th className="text-end">Remaining</th><th>Status</th><th /></tr></thead>
            <tbody>
              {rows.map((po) => {
                const pos = poPosition(po, po.spent ?? 0);
                return (
                  <tr key={po.id}>
                    <td className="font-mono text-xs">{po.number}<span className="block text-slate-500">{fmtDate(po.createdAt)}</span></td>
                    <td><Link className="hover:underline" href={`/finance/projects/${po.project.id}?tab=purchasing`}>{po.project.name}</Link><span className="block font-mono text-xs text-slate-500">{po.project.jobNumber}</span></td>
                    <td>{po.supplierName}<span className="block text-xs text-slate-500">{po.description}</span></td>
                    <td className="text-sm">{COST_CATEGORY_LABEL[po.category]}</td>
                    <td className="text-end tabular-nums">{formatMoney(po.total, po.currency)}</td>
                    <td className="text-end tabular-nums">{formatMoney(pos.remaining, po.currency)}{!pos.overrun.isZero() && <Badge tone="red" className="ms-1">Overrun</Badge>}</td>
                    <td><StatusBadge status={po.status} label={PO_STATUS_LABEL[po.status]} /></td>
                    <td className="text-end"><PoActions po={po} canEdit={canEdit} canApprove={canApprove} path="/finance/purchase-orders" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
