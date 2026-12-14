import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { searchAudit, verifyAuditChain } from "@/modules/platform/audit/service";
import { Card, PageHeader, StatusBadge, fmtDateTime, Badge, buttonClass } from "@/components/ui";
import { can } from "@/modules/platform/permissions/check";

export const metadata = { title: "Audit log" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requirePagePermission("platform.audit.read");
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  const query = {
    q: sp.q || undefined,
    module: sp.module || undefined,
    result: (sp.result || undefined) as "SUCCESS" | "DENIED" | "FAILURE" | undefined,
    correlationId: sp.correlationId || undefined,
    from: sp.from ? new Date(sp.from) : undefined,
    to: sp.to ? new Date(sp.to + "T23:59:59") : undefined,
    take: 50,
    skip: (page - 1) * 50,
  };
  const [{ rows, total }, chain] = await Promise.all([searchAudit(query), sp.verify ? verifyAuditChain() : Promise.resolve(null)]);
  const qs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "page" && k !== "verify") as [string, string][]);
  return (
    <>
      <PageHeader
        eyebrow="Platform"
        title="Audit log"
        subtitle="Append-only, hash-chained record of every material action. Records cannot be edited or deleted."
        actions={
          <>
            <Link href={`/admin/audit?${qs}&verify=1`} className={buttonClass("secondary", "sm")}>Verify integrity</Link>
            {can(actor, "platform.audit.export") && <a href={`/api/audit/export?${qs}`} className={buttonClass("primary", "sm")}>Export CSV</a>}
          </>
        }
      />
      {chain && (
        <div className={`mb-4 rounded-lg px-4 py-3 text-sm ${chain.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-900"}`}>
          {chain.ok ? `Integrity verified: ${chain.checked} records, hash chain intact.` : `INTEGRITY FAILURE at record #${chain.brokenAt}. Contact security immediately.`}
        </div>
      )}
      <Card className="mb-4">
        <form className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <input name="q" defaultValue={sp.q} placeholder="Search action, actor, record, reason" className="input lg:col-span-2" />
          <select name="module" defaultValue={sp.module ?? ""} className="input">
            <option value="">All modules</option>
            {["platform", "ops", "crm", "tender", "finance", "integration"].map((m) => <option key={m}>{m}</option>)}
          </select>
          <select name="result" defaultValue={sp.result ?? ""} className="input">
            <option value="">All results</option><option>SUCCESS</option><option>DENIED</option><option>FAILURE</option>
          </select>
          <input type="date" name="from" defaultValue={sp.from} className="input" aria-label="From" />
          <input type="date" name="to" defaultValue={sp.to} className="input" aria-label="To" />
          <input name="correlationId" defaultValue={sp.correlationId} placeholder="Correlation ID" className="input lg:col-span-2" />
          <button className={buttonClass("primary")}>Search</button>
        </form>
      </Card>
      <Card title={`${total.toLocaleString()} records`} padded={false}>
        <div className="overflow-x-auto">
          <table className="table-base">
            <thead><tr><th>#</th><th>When</th><th>Actor</th><th>Module</th><th>Action</th><th>Record</th><th>Result</th><th>Details</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id.toString()}>
                  <td className="text-xs text-slate-400 num">{r.id.toString()}</td>
                  <td className="text-xs whitespace-nowrap">{fmtDateTime(r.occurredAt)}</td>
                  <td className="text-xs">{r.actorName}<div className="text-slate-400">{r.actorRole}{r.automationKey ? ` · v${r.automationVersion}` : ""}</div></td>
                  <td><Badge>{r.module}</Badge></td>
                  <td className="font-mono text-xs">{r.action}</td>
                  <td className="text-xs">{r.entityType}<div className="max-w-[140px] truncate text-slate-400">{r.entityId}</div></td>
                  <td><StatusBadge status={r.result} /></td>
                  <td className="text-xs">
                    {r.reason && <div className="mb-1 italic">“{r.reason}”</div>}
                    {(r.before || r.after || r.approval) && (
                      <details>
                        <summary className="cursor-pointer text-slate-500">Values</summary>
                        <pre className="mt-1 max-w-md overflow-x-auto rounded bg-slate-50 p-2 text-[11px] dark:bg-navy-950">{JSON.stringify({ before: r.before, after: r.after, approval: r.approval }, null, 2)}</pre>
                      </details>
                    )}
                    <Link href={`/admin/audit?correlationId=${r.correlationId}`} className="text-[11px] text-slate-400 hover:underline">trace</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between px-4 py-3 text-sm">
          <span className="text-slate-500">Page {page} of {Math.max(1, Math.ceil(total / 50))}</span>
          <div className="flex gap-2">
            {page > 1 && <Link className={buttonClass("secondary", "sm")} href={`/admin/audit?${qs}&page=${page - 1}`}>Previous</Link>}
            {page * 50 < total && <Link className={buttonClass("secondary", "sm")} href={`/admin/audit?${qs}&page=${page + 1}`}>Next</Link>}
          </div>
        </div>
      </Card>
    </>
  );
}
