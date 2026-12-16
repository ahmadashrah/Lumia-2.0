import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { STATUS_LABEL, listDrawdowns } from "@/modules/ops/drawdowns";
import { Badge, Card, EmptyState, LinkButton, PageHeader, fmtDateTime } from "@/components/ui";
import { MsTabs } from "../tabs";
import { SEND_LABEL, sendTone, statusTone } from "../status";

export const metadata = { title: "Drawdown requests" };


export default async function Drawdowns({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const actor = await requirePagePermission(["ops.drawdowns.manage", "ops.drawdowns.send"], "ops");
  const rows = await pageData(() => listDrawdowns(actor, { status: sp.status && sp.status in STATUS_LABEL ? sp.status : undefined }));
  const manage = isCeo(actor) || can(actor, "ops.drawdowns.manage");
  return (
    <>
      <PageHeader eyebrow="Operations · Materials & Submittals" tone="ops" title="Drawdown Requests" subtitle="Register of colour sample (drawdown) requests. Every status after sending is set by a person; nothing is marked received or approved automatically." actions={manage ? <LinkButton href="/ops/materials/drawdowns/new">New request</LinkButton> : undefined} />
      <MsTabs active="drawdowns" />
      <form className="mb-4 flex flex-wrap items-end gap-2" method="get">
        <label className="block"><span className="label">Status</span>
          <select name="status" defaultValue={sp.status ?? ""} className="input"><option value="">All</option>{Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <button className="input w-auto cursor-pointer">Filter</button>
      </form>
      <Card padded={false}>
        {rows.length === 0 ? <div className="p-4"><EmptyState title="No drawdown requests">Approve a project paint schedule and mark the colours that need drawdowns, then create a request.</EmptyState></div> : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead><tr><th>Request</th><th>Project</th><th>Colours</th><th>Required by</th><th>Status</th><th>Delivery</th><th>Created</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td><Link className="font-medium text-ops hover:underline" href={`/ops/materials/drawdowns/${r.id}`}>{r.code}</Link></td>
                  <td>{r.project.code} · {r.project.name}</td>
                  <td>{Array.isArray(r.items) ? r.items.length : 0}</td>
                  <td>{r.requiredBy ? r.requiredBy.toISOString().slice(0, 10) : "—"}</td>
                  <td><Badge tone={statusTone(r.status)}>{STATUS_LABEL[r.status]}</Badge></td>
                  <td><Badge tone={sendTone(r.sendState)}>{SEND_LABEL[r.sendState] ?? r.sendState}</Badge></td>
                  <td>{fmtDateTime(r.createdAt)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
