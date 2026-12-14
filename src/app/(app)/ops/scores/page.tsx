import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { scoreboard, scoreHistory } from "@/modules/ops/scores";
import { listProjects } from "@/modules/ops/projects";
import { Card, PageHeader, Badge, fmtDateTime, buttonClass } from "@/components/ui";
import { ActionForm, SubmitButton, ConfirmAction } from "@/components/client/action-form";
import { addScoreAction, reverseScoreAction } from "../actions";
import Link from "next/link";

export const metadata = { title: "Scoreboard" };

export default async function ScoresPage({ searchParams }: { searchParams: Promise<{ user?: string }> }) {
  const actor = await requirePagePermission("ops.scores.manage", "ops");
  const sp = await searchParams;
  const [board, projects] = await Promise.all([pageData(() => scoreboard(actor)), pageData(() => listProjects(actor))]);
  const selected = sp.user ? board.find((b) => b.userId === sp.user) : null;
  const history = selected ? await pageData(() => scoreHistory(actor, selected.userId)) : null;
  return (
    <>
      <PageHeader eyebrow="Operations" tone="ops" title="Employee scoreboard" subtitle="Points are added or deducted manually with a reason. No automatic scoring or penalties." />
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <Card title="Standings" padded={false}>
          <table className="table-base">
            <thead><tr><th>#</th><th>Employee</th><th className="text-end">Points</th><th className="text-end">Entries</th><th /></tr></thead>
            <tbody>
              {board.map((b, i) => (
                <tr key={b.userId} className={b.userId === sp.user ? "bg-ops-soft/40" : undefined}>
                  <td className="text-slate-400 num">{i + 1}</td>
                  <td>{b.name} <span className="text-xs text-slate-400">{b.role}</span></td>
                  <td className={`text-end font-semibold num ${b.total < 0 ? "text-red-600" : ""}`}>{b.total}</td>
                  <td className="text-end num">{b.entries}</td>
                  <td className="text-end"><Link href={`/ops/scores?user=${b.userId}`} className={buttonClass("ghost", "sm")}>History</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <div className="space-y-6">
          <Card title="Add or deduct points">
            <ActionForm action={addScoreAction} resetOnSuccess>
              <label className="block"><span className="label">Employee *</span><select name="userId" required defaultValue={sp.user ?? ""} className="input"><option value="">Select…</option>{board.filter((b) => b.userId !== actor.userId).map((b) => <option key={b.userId} value={b.userId}>{b.name}</option>)}</select></label>
              <label className="block"><span className="label">Points * (negative to deduct)</span><input type="number" name="points" required min={-1000} max={1000} className="input" /></label>
              <label className="block"><span className="label">Reason *</span><textarea name="reason" required minLength={3} rows={2} className="input" /></label>
              <label className="block"><span className="label">Project</span><select name="projectId" className="input"><option value="">—</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label className="block"><span className="label">Supporting evidence (optional)</span><input type="file" name="evidence" className="input" /></label>
              <SubmitButton>Record points</SubmitButton>
            </ActionForm>
          </Card>
          {selected && history && (
            <Card title={`${selected.name} — ${history.total} points`} padded={false}>
              <ul className="divide-y divide-slate-100 dark:divide-navy-800">
                {history.entries.map((e) => (
                  <li key={e.id} className="flex items-start justify-between gap-2 px-4 py-2 text-sm">
                    <div>
                      <span className={`font-semibold num ${e.points < 0 ? "text-red-600" : "text-emerald-600"}`}>{e.points > 0 ? "+" : ""}{e.points}</span> {e.reason}
                      <div className="text-xs text-slate-500">{fmtDateTime(e.createdAt)} · by {e.responsibleName}{e.evidenceFileId && <> · <a className="underline" href={`/api/files/${e.evidenceFileId}`}>evidence</a></>}</div>
                      {e.reversed && <Badge className="mt-1">Reversed</Badge>}
                    </div>
                    {!e.reversed && !e.reversesEntryId && <ConfirmAction action={reverseScoreAction} fields={{ entryId: e.id }} label="Reverse" confirmText="Creates an opposite entry. The original stays on record." requireReason />}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
