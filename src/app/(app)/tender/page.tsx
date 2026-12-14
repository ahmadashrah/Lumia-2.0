import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { deadlineBoard, countdown } from "@/modules/tender/calendar";
import { listTenders } from "@/modules/tender/tenders";
import { can } from "@/modules/platform/permissions/check";
import { Badge, Card, EmptyState, LinkButton, PageHeader, Stat, StatusBadge } from "@/components/ui";
import { formatInZone } from "@/lib/zoned-time";
import { STATUS_LABEL } from "./labels";

export const metadata = { title: "Tenders" };

export default async function TenderHome() {
  const actor = await requirePagePermission("tender.read", "tender");
  const now = new Date();
  const [board, open] = await Promise.all([pageData(() => deadlineBoard(actor, now)), pageData(() => listTenders(actor, { status: "OPEN" }))]);
  const week = board.upcoming.filter((r) => r.msLeft < 7 * 86_400_000);
  const submitted = open.rows.filter((r) => r.status === "SUBMITTED").length;
  return (
    <>
      <PageHeader tone="tender" title="Tenders & estimating" subtitle="Invitations, deadlines and estimates." actions={<>{can(actor, "tender.edit") && <LinkButton href="/tender/new">New tender</LinkButton>}<LinkButton href="/tender/calendar" variant="secondary">Calendar</LinkButton></>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <Stat tone="tender" label="Overdue (not submitted)" value={board.overdue.length} href="/tender/calendar" />
        <Stat tone="tender" label="Closing within 7 days" value={week.length} />
        <Stat tone="tender" label="Open (invited / estimating)" value={board.overdue.length + board.upcoming.length} href="/tender/list" />
        <Stat tone="tender" label="Submitted, awaiting result" value={submitted} href="/tender/list?status=SUBMITTED" />
      </div>
      <Card title="Deadlines" subtitle="Open tenders by closing time. Times are shown in each invitation's timezone." padded={false}>
        {board.overdue.length + board.upcoming.length === 0 ? (
          <div className="p-5"><EmptyState title="No open tenders" /></div>
        ) : (
          <table className="table-base">
            <thead><tr><th>Tender</th><th>Closing</th><th>Countdown</th><th>Estimator</th><th>Status</th></tr></thead>
            <tbody>
              {[...board.overdue, ...board.upcoming].map((r) => (
                <tr key={r.id}>
                  <td><Link href={`/tender/${r.id}`} className="font-medium hover:underline">{r.projectName}</Link><span className="block font-mono text-xs text-slate-500">{r.code}</span></td>
                  <td className="text-sm">{formatInZone(r.closingAt, r.closingTimezone)}<span className="block text-xs text-slate-500">{r.closingTimezone}</span></td>
                  <td>{r.msLeft < 0 ? <Badge tone="red">{countdown(r.msLeft)}</Badge> : r.msLeft < 2 * 86_400_000 ? <Badge tone="amber">{countdown(r.msLeft)}</Badge> : <span className="text-sm">{countdown(r.msLeft)}</span>}</td>
                  <td className="text-sm">{r.estimator ?? <span className="text-slate-500">Unassigned</span>}</td>
                  <td><StatusBadge status={r.status} label={STATUS_LABEL[r.status]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
