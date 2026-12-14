import Link from "next/link";
import type { ReactNode } from "react";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { formatMoney, type Money } from "@/lib/money";
import { getCommandCentre, type Section } from "@/modules/dashboard/service";
import { Badge, Card, LinkButton, Notice, PageHeader, Stat, StatusBadge, Unavailable, fmtDate, fmtDateTime } from "@/components/ui";
import { ConfirmAction } from "@/components/client/action-form";
import { setSwitchAction } from "../admin/actions";
import { JOB_STATUS_LABEL, KIND_LABEL, MSG_STATUS_LABEL } from "../admin/integration-labels";
import { OP_STATUS_LABEL } from "../tender/handover-labels";
import { STATUS_LABEL as TENDER_STATUS_LABEL } from "../tender/labels";

export const metadata = { title: "Command Centre" };
export const dynamic = "force-dynamic";

const PROJECT_STATUS_LABEL: Record<string, string> = { PENDING_SETUP: "Pending setup", ACTIVE: "Active", ON_HOLD: "On hold", COMPLETED: "Completed", CANCELLED: "Cancelled" };

/** Renders a section body, or why it is unavailable. Hidden sections (no permission) are not rendered at all. */
function Body<T>({ s, children }: { s: Section<T>; children: (d: T) => ReactNode }) {
  if (s.state === "unavailable") return <Unavailable reason={s.reason} />;
  if (s.state === "hidden") return null;
  return <>{children(s.data)}</>;
}

function Money({ totals }: { totals: Map<string, Money> }) {
  if (totals.size === 0) return <span className="text-slate-500">No records</span>;
  return (
    <span className="flex flex-col">
      {[...totals].map(([cur, v]) => <span key={cur}>{formatMoney(v, cur)}</span>)}
    </span>
  );
}

const pctText = (v: Money | null) => (v === null ? <Unavailable reason="No contract value or budget yet." /> : `${v.toFixed(1)}%`);

export default async function CommandCentrePage() {
  const actor = await requirePagePermission("platform.dashboard.read");
  const cc = await pageData(() => getCommandCentre(actor));
  const sw = cc.switches.state === "ok" ? new Map(cc.switches.data.map((s) => [s.key, s])) : null;
  const shutdown = sw?.get("global.automation_shutdown");

  return (
    <>
      <PageHeader
        eyebrow="CEO"
        title="Command Centre"
        subtitle={`Read-only summaries from each system (as of ${fmtDateTime(cc.generatedAt)}). Figures stay in their own systems; follow a link to act on them.`}
      />

      {cc.isCeo && shutdown && (
        <div className="mb-6">
          {shutdown.enabled ? (
            <Notice tone="error" title="Emergency automation shutdown is ACTIVE">
              No new automated actions start while it is on. Messages already delivered cannot be recalled.
              <div className="mt-2">
                <ConfirmAction action={setSwitchAction} fields={{ key: shutdown.key, enabled: "false" }} label="Lift emergency shutdown" variant="primary" confirmText="Automations that are switched ON will start running again." requireReason />
              </div>
            </Notice>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
              <span><span className="font-medium">Automations:</span> running normally. The emergency stop halts every new automated action; records and the audit log stay available.</span>
              <ConfirmAction action={setSwitchAction} fields={{ key: shutdown.key, enabled: "true" }} label="Emergency stop" variant="danger" confirmText="Stop all new automated actions now. Messages already delivered cannot be recalled; queued work is held until you lift the stop." requireReason />
            </div>
          )}
        </div>
      )}

      <div className="space-y-6">
        {cc.ops.state !== "hidden" && (
          <Card title="Operations" subtitle="Active projects, production progress, staffing and daily reports">
            <Body s={cc.ops}>
              {(o) => (
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Stat tone="ops" label="Active projects" value={(o.projectsByStatus.ACTIVE ?? 0) + (o.projectsByStatus.PENDING_SETUP ?? 0)} hint={Object.entries(o.projectsByStatus).map(([k, v]) => `${PROJECT_STATUS_LABEL[k] ?? k}: ${v}`).join(" · ") || "No projects"} href="/ops/projects" />
                    <Stat tone="ops" label="People assigned today" value={o.assignedToday} href="/ops/schedule" />
                    <Stat tone="ops" label="Staffing conflicts today" value={o.staffingConflicts.length} href="/ops/schedule" />
                    <Stat tone="ops" label="Missing daily reports today" value={o.missingReports.length} href="/ops/reports" />
                  </div>
                  {o.activeProjects.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="table-base">
                        <thead><tr><th>Project</th><th>Status</th><th>Progress</th><th>Overdue phases</th></tr></thead>
                        <tbody>
                          {o.activeProjects.map((p) => (
                            <tr key={p.id}>
                              <td><Link className="hover:underline" href={`/ops/projects/${p.id}`}>{p.code} · {p.name}</Link></td>
                              <td><StatusBadge status={p.status} label={PROJECT_STATUS_LABEL[p.status]} /></td>
                              <td>{p.progress === null ? <Unavailable reason="No phases defined." /> : `${p.progress}%`}</td>
                              <td>{p.overduePhases > 0 ? <Badge tone="red">{p.overduePhases}</Badge> : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div>
                      <p className="mb-1 text-xs font-medium uppercase text-slate-500">Staffing conflicts</p>
                      {o.staffingConflicts.length === 0 ? <p className="text-sm text-slate-500">None today.</p> : (
                        <ul className="space-y-1 text-sm">{o.staffingConflicts.map((c) => <li key={c.userId}><span className="font-medium">{c.name}</span> — {c.projects.join(", ")}</li>)}</ul>
                      )}
                    </div>
                    <div>
                      <p className="mb-1 text-xs font-medium uppercase text-slate-500">Missing daily reports</p>
                      {o.missingReports.length === 0 ? <p className="text-sm text-slate-500">None today.</p> : (
                        <ul className="space-y-1 text-sm">{o.missingReports.map((m) => <li key={`${m.userId}:${m.projectId}`}><span className="font-medium">{m.name}</span> — <Link className="hover:underline" href={`/ops/projects/${m.projectId}`}>{m.projectName}</Link></li>)}</ul>
                      )}
                    </div>
                  </div>
                  <p className="text-sm">
                    <Link className="font-medium hover:underline" href="/ops/client-reports">Client reports</Link>: {o.clientReports.DRAFT ?? 0} draft · {o.clientReports.APPROVED ?? 0} approved, awaiting send · {(o.clientReports.FAILED ?? 0) + (o.clientReports.UNCERTAIN ?? 0)} need attention
                  </p>
                </div>
              )}
            </Body>
          </Card>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          {cc.crm.state !== "hidden" && (
            <Card title="Clients & contacts" subtitle="CRM">
              <Body s={cc.crm}>
                {(c) => (
                  <div className="grid grid-cols-2 gap-3">
                    <Stat tone="crm" label="Active companies" value={c.companies} hint={`${c.newCompanies30d} new in 30 days`} href="/crm/companies" />
                    <Stat tone="crm" label="Active contacts" value={c.contacts} href="/crm/contacts" />
                    <Stat tone="crm" label="Interactions (30 days)" value={c.interactions30d} />
                    <Stat tone="crm" label="Awards registered (30 days)" value={c.awardsRegistered30d} />
                  </div>
                )}
              </Body>
            </Card>
          )}

          {cc.tender.state !== "hidden" && (
            <Card title="Tenders" subtitle="Deadlines, pending awards and handovers">
              <Body s={cc.tender}>
                {(t) => (
                  <div className="space-y-3 text-sm">
                    <p className="text-xs text-slate-500">{Object.entries(t.byStatus).map(([k, v]) => `${TENDER_STATUS_LABEL[k as keyof typeof TENDER_STATUS_LABEL] ?? k}: ${v}`).join(" · ") || "No tenders"}</p>
                    {t.overdueOpen > 0 && <Notice tone="warn" title={`${t.overdueOpen} open tender(s) past their closing time`}>Update their status in Tenders.</Notice>}
                    <div>
                      <p className="mb-1 text-xs font-medium uppercase text-slate-500">Closing in the next 14 days</p>
                      {t.upcomingDeadlines.length === 0 ? <p className="text-slate-500">None.</p> : (
                        <ul className="space-y-1">{t.upcomingDeadlines.map((d) => <li key={d.id} className="flex justify-between gap-2"><Link className="hover:underline" href={`/tender/${d.id}`}>{d.code} · {d.projectName}</Link><span className="text-slate-500">{fmtDateTime(d.closingAt, d.closingTimezone)}</span></li>)}</ul>
                      )}
                    </div>
                    <div>
                      <p className="mb-1 text-xs font-medium uppercase text-slate-500">Awards in preparation</p>
                      {t.pendingAwards.length === 0 ? <p className="text-slate-500">None.</p> : (
                        <ul className="space-y-1">{t.pendingAwards.map((a) => <li key={a.id}><Link className="hover:underline" href={`/tender/${a.tenderId}`}>{a.code} · {a.projectName}</Link> <span className="text-slate-500">updated {fmtDate(a.updatedAt)}</span></li>)}</ul>
                      )}
                    </div>
                    <div>
                      <p className="mb-1 text-xs font-medium uppercase text-slate-500">Handovers (confirmed awards)</p>
                      <div className="flex flex-wrap gap-2">
                        {Object.entries(t.handovers.operations).length === 0 ? <span className="text-slate-500">No handover operations.</span> :
                          Object.entries(t.handovers.operations).map(([k, v]) => <Badge key={k} tone={k === "FAILED" || k === "SUSPENDED" ? "red" : k === "WAITING_MANUAL" ? "amber" : "gray"}>{OP_STATUS_LABEL[k] ?? k}: {v}</Badge>)}
                        {t.handovers.awaitingReceipt > 0 && <Badge tone="amber">Awaiting receipt: {t.handovers.awaitingReceipt}</Badge>}
                      </div>
                      <Link className="mt-1 inline-block text-xs hover:underline" href="/tender/awards">Open awards →</Link>
                    </div>
                  </div>
                )}
              </Body>
            </Card>
          )}
        </div>

        {cc.finance.state !== "hidden" && (
          <Card title="Finance" subtitle="Open projects (setup and active). Totals are per currency and never combined.">
            <Body s={cc.finance}>
              {(f) => (
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Stat tone="finance" label="Booked sales" value={<Money totals={f.bookedSales} />} hint={`${f.activeProjects} open project(s)`} href="/finance/projects" />
                    <Stat tone="finance" label="Invoiced" value={<Money totals={f.invoiced} />} href="/finance/invoices" />
                    <Stat tone="finance" label="Payments recorded" value={<Money totals={f.paymentsReceived} />} href="/finance/invoices" />
                    <Stat tone="finance" label="Outstanding receivable" value={<Money totals={f.outstanding} />} href="/finance/invoices" />
                  </div>
                  <div>
                    <p className="mb-1 text-xs font-medium uppercase text-slate-500">Pending financial approvals</p>
                    <div className="flex flex-wrap gap-2 text-sm">
                      <Link href="/finance/purchase-orders"><Badge tone={f.pendingApprovals.internalPos ? "amber" : "gray"}>Internal POs awaiting approval: {f.pendingApprovals.internalPos}</Badge></Link>
                      <Badge tone={f.pendingApprovals.budgetDrafts ? "amber" : "gray"}>Budget revisions in draft: {f.pendingApprovals.budgetDrafts}</Badge>
                      <Badge tone={f.pendingApprovals.changeOrders ? "amber" : "gray"}>Change orders in draft: {f.pendingApprovals.changeOrders}</Badge>
                      <Link href="/finance/expenses"><Badge tone={f.pendingApprovals.expenseDrafts ? "amber" : "gray"}>Expense documents in draft: {f.pendingApprovals.expenseDrafts}</Badge></Link>
                    </div>
                  </div>
                  <div>
                    <p className="mb-1 text-xs font-medium uppercase text-slate-500">Budget overruns</p>
                    {f.overruns.length === 0 ? <p className="text-sm text-slate-500">None.</p> : (
                      <div className="overflow-x-auto">
                        <table className="table-base">
                          <thead><tr><th>Project</th><th>Budget</th><th>Actual + committed</th><th>PO overruns</th></tr></thead>
                          <tbody>
                            {f.overruns.map((o) => (
                              <tr key={o.id}>
                                <td><Link className="hover:underline" href={`/finance/projects/${o.id}`}>{o.jobNumber} · {o.name}</Link></td>
                                <td>{o.budget === null ? <Unavailable reason="No approved budget." /> : formatMoney(o.budget, o.currency)}</td>
                                <td>{formatMoney(o.actual.plus(o.commitments), o.currency)}</td>
                                <td>{o.poOverruns.isZero() ? "—" : formatMoney(o.poOverruns, o.currency)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                  {f.profitability.length > 0 && (
                    <div>
                      <p className="mb-1 text-xs font-medium uppercase text-slate-500">Project profitability</p>
                      <div className="overflow-x-auto">
                        <table className="table-base">
                          <thead><tr><th>Project</th><th>Revised contract</th><th>Projected gross profit</th><th>Projected margin</th><th>Budgeted margin</th></tr></thead>
                          <tbody>
                            {f.profitability.map((p) => (
                              <tr key={p.id}>
                                <td><Link className="hover:underline" href={`/finance/projects/${p.id}`}>{p.jobNumber} · {p.name}</Link></td>
                                <td>{formatMoney(p.revisedContract, p.currency)}</td>
                                <td>{formatMoney(p.projectedGrossProfit, p.currency)}</td>
                                <td>{pctText(p.projectedMarginPct)}</td>
                                <td>{pctText(p.budgetedMarginPct)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </Body>
          </Card>
        )}

        {cc.isCeo && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Provider health" actions={<LinkButton href="/admin/providers" variant="secondary" size="sm">Providers</LinkButton>}>
              <Body s={cc.providers}>
                {(ps) => (
                  <ul className="space-y-2 text-sm">
                    {ps.map((p) => (
                      <li key={p.channel} className="flex items-center justify-between gap-2">
                        <span className="font-medium">{p.channel === "AI" ? "AI (client report writer)" : p.channel === "EMAIL" ? "Email" : "SMS"}</span>
                        {!p.provider ? <Badge>Not configured</Badge> : (
                          <span className="flex items-center gap-2">
                            <span>{p.provider.name}</span>
                            {p.provider.lastCheckAt === null ? <Badge>Never checked</Badge> : p.provider.lastCheckOk ? <Badge tone="green">OK {fmtDate(p.provider.lastCheckAt)}</Badge> : <Badge tone="red">Failed {fmtDate(p.provider.lastCheckAt)}</Badge>}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Body>
            </Card>

            <Card title="Automation execution" actions={<LinkButton href="/admin/jobs" variant="secondary" size="sm">Jobs</LinkButton>}>
              <div className="space-y-3 text-sm">
                <div>
                  <p className="mb-1 text-xs font-medium uppercase text-slate-500">Jobs</p>
                  <Body s={cc.jobs}>{(j) => <div className="flex flex-wrap gap-2">{Object.keys(j).length === 0 ? <span className="text-slate-500">No jobs yet.</span> : Object.entries(j).map(([k, v]) => <Badge key={k} tone={k === "FAILED" || k === "SUSPENDED" ? "red" : "gray"}>{JOB_STATUS_LABEL[k] ?? k}: {v}</Badge>)}</div>}</Body>
                </div>
                <div>
                  <p className="mb-1 text-xs font-medium uppercase text-slate-500">Outbound messages</p>
                  <Body s={cc.messages}>{(m) => <div className="flex flex-wrap gap-2">{Object.keys(m).length === 0 ? <span className="text-slate-500">No messages yet.</span> : Object.entries(m).map(([k, v]) => <Badge key={k} tone={k === "FAILED" || k === "UNCERTAIN" ? "red" : "gray"}>{MSG_STATUS_LABEL[k] ?? k}: {v}</Badge>)}</div>}</Body>
                  <Link className="mt-1 inline-block text-xs hover:underline" href="/admin/messages">Open messages →</Link>
                </div>
                <div>
                  <p className="mb-1 text-xs font-medium uppercase text-slate-500">Recent automated runs</p>
                  <Body s={cc.automations}>
                    {(as) => {
                      const runs = as.flatMap((a) => a.runs).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime()).slice(0, 8);
                      return runs.length === 0 ? <p className="text-slate-500">No automated runs yet.</p> : (
                        <ul className="space-y-1 text-xs">{runs.map((r) => <li key={r.id} className="flex justify-between gap-2"><Link className="hover:underline" href={`/admin/jobs/${r.id}`}>{KIND_LABEL[r.kind] ?? r.kind} · {fmtDateTime(r.createdAt)}</Link><StatusBadge status={r.status} label={JOB_STATUS_LABEL[r.status]} /></li>)}</ul>
                      );
                    }}
                  </Body>
                  <Link className="mt-1 inline-block text-xs hover:underline" href="/admin/automations">Automation register →</Link>
                </div>
              </div>
            </Card>

            <Card title="Switches" actions={<LinkButton href="/admin/switches" variant="secondary" size="sm">Manage switches</LinkButton>}>
              <Body s={cc.switches}>
                {(all) => (
                  <div className="space-y-2 text-sm">
                    {(["MODULE", "INTEGRATION", "AUTOMATION", "AI"] as const).map((cat) => {
                      const xs = all.filter((s) => s.category === cat);
                      if (xs.length === 0) return null;
                      return (
                        <div key={cat}>
                          <p className="text-xs font-medium uppercase text-slate-500">{cat === "AI" ? "AI" : `${cat.charAt(0)}${cat.slice(1).toLowerCase()}s`}</p>
                          <div className="flex flex-wrap gap-1.5">{xs.map((s) => <Badge key={s.key} tone={s.enabled ? "green" : "gray"}>{s.label}: {s.enabled ? "ON" : "OFF"}</Badge>)}</div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Body>
            </Card>

            <Card title="Users & audit">
              <Body s={cc.users}>
                {(u) => <p className="text-sm">{u.total} user account(s) — {Object.entries(u.byStatus).map(([k, v]) => `${k.toLowerCase()}: ${v}`).join(" · ")}</p>}
              </Body>
              <div className="mt-3 flex flex-wrap gap-2">
                <LinkButton href="/admin/users" variant="secondary" size="sm">Users & permissions</LinkButton>
                <LinkButton href="/admin/audit" variant="secondary" size="sm">Search & export audit log</LinkButton>
              </div>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
