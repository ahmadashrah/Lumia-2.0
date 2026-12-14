import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getFinProject, FIN_DOC_CATEGORIES } from "@/modules/finance/projects";
import { usersWithPermission } from "@/modules/platform/users/service";
import { invoiceBalance } from "@/modules/finance/calculations";
import { can } from "@/modules/platform/permissions/check";
import { formatMoney } from "@/lib/money";
import { todayDateOnly } from "@/lib/dates";
import { Badge, Card, DefinitionList, EmptyState, Notice, PageHeader, StatusBadge, Tabs, Unavailable, fmtDate, fmtDateTime } from "@/components/ui";
import { FileLink } from "@/components/file-link";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { BudgetEditor } from "@/components/client/finance-editors";
import * as A from "../../actions";
import { Amt, CATEGORY_OPTIONS, COST_CATEGORY_LABEL, DOC_TYPE_LABEL, PO_STATUS_LABEL, PROJECT_STATUS_LABEL, Pct } from "../../shared";
import { ProjectFields } from "../project-fields";
import { PoActions } from "../../po-actions";
import { HandoverReceiptsCard } from "../../../handover-receipts";

const CO_TRANSFER_LABEL: Record<string, string> = { NOT_SENT: "Not sent", QUEUED: "Queued", SENT: "Sent", FAILED: "Failed", SUSPENDED: "Suspended" };

export default async function FinProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePagePermission("finance.read", "finance");
  const { id } = await params;
  const { tab = "summary" } = await searchParams;
  const p = await pageData(() => getFinProject(actor, id));
  const f = p.financials;
  const c = p.currency;
  const base = `/finance/projects/${id}`;
  const open = p.status !== "CLOSED_OUT";
  const edit = can(actor, "finance.edit") && open;
  const who = (uid: string | null) => (uid ? (p.people.find((x) => x.id === uid)?.name ?? "Unknown") : "—");
  const supplier = (sid: string | null) => (sid ? (p.suppliers.find((s) => s.id === sid)?.name ?? "Unknown") : "—");
  const responsible = tab === "purchasing" && edit ? await usersWithPermission(["finance.edit", "ops.projects.manage", "finance.po.approve"]) : [];
  const draftBudget = p.budgets.find((b) => b.status === "DRAFT");
  const today = todayDateOnly();
  return (
    <>
      <PageHeader
        tone="finance"
        back={{ href: "/finance/projects", label: "Financial projects" }}
        eyebrow={<span className="font-mono">{p.jobNumber}{p.companyReference ? ` · ${p.companyReference}` : " · no permanent reference yet"}</span>}
        title={p.name}
        subtitle={[p.clientName, p.projectAddress, c].filter(Boolean).join(" · ")}
        actions={
          <>
            <StatusBadge status={p.status === "SETUP" ? "PENDING_SETUP" : p.status === "CLOSED_OUT" ? "CLOSED" : "ACTIVE"} label={PROJECT_STATUS_LABEL[p.status]} />
            {edit && p.status === "SETUP" && <ConfirmAction action={A.activateProjectAction} variant="primary" label="Activate" confirmText="Activate this financial project? The contract value and currency will be locked; later changes are recorded as change orders." fields={{ projectId: id }} />}
          </>
        }
      />
      <Tabs
        active={tab}
        tabs={[
          { key: "summary", label: "Summary", href: base },
          { key: "budget", label: "Budget", href: `${base}?tab=budget`, count: p.budgets.length },
          { key: "purchasing", label: "Purchase orders", href: `${base}?tab=purchasing`, count: p.internalPos.length + p.clientPos.length },
          { key: "costs", label: "Actual costs", href: `${base}?tab=costs` },
          { key: "changes", label: "Change orders", href: `${base}?tab=changes`, count: p.changeOrders.length },
          { key: "invoices", label: "Invoices & payments", href: `${base}?tab=invoices`, count: p.clientInvoices.length },
          { key: "documents", label: "Documents", href: `${base}?tab=documents`, count: p.documents.length },
        ]}
      />
      {tab === "summary" && (
        <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
          <div className="space-y-6">
            <Card title="Contract">
              <DefinitionList items={[
                ["Original contract value", <Amt key="a" v={f.originalContractValue} c={c} />],
                ["Approved additions", <Amt key="b" v={f.approvedAdditions} c={c} />],
                ["Approved deductions", <Amt key="c" v={f.approvedDeductions} c={c} />],
                ["Revised contract value", <strong key="d"><Amt v={f.revisedContractValue} c={c} /></strong>],
              ]} />
            </Card>
            <Card title="Budget and costs" subtitle="Costs are before tax. Commitments are the unspent part of approved internal POs, so nothing is counted twice.">
              <DefinitionList items={[
                ["Approved budget", <Amt key="a" v={f.budget} c={c} />],
                ["Actual expenses", <Amt key="b" v={f.actual} c={c} />],
                ["Outstanding commitments", <Amt key="c" v={f.commitments} c={c} />],
                ["PO overruns (shown separately)", f.overruns.isZero() ? <Amt key="d" v={f.overruns} c={c} /> : <Badge key="d" tone="red">{formatMoney(f.overruns, c)}</Badge>],
                ["Budget variance (budget − actual)", <Amt key="e" v={f.budgetVariance} c={c} />],
                ["Remaining uncommitted budget", <Amt key="f" v={f.remainingUncommitted} c={c} />],
                ["Budget utilization", f.budget === null ? <Unavailable key="g" reason="No approved budget" /> : <Pct key="g" v={f.utilizationPct} />],
              ]} />
            </Card>
            <Card title="Profitability" subtitle="Projected figures — not realized profit. Direct costs exclude the approved overhead allocation.">
              <DefinitionList items={[
                ["Budgeted gross profit", <Amt key="a" v={f.budgetedGrossProfit} c={c} />],
                ["Budgeted gross margin", f.budgetedGrossProfit === null ? <Unavailable key="b" reason="No approved budget" /> : <Pct key="b" v={f.budgetedMarginPct} />],
                ["Projected gross profit to date", <Amt key="c" v={f.projectedGrossProfit} c={c} />],
                ["Projected gross margin", <Pct key="d" v={f.projectedMarginPct} />],
              ]} />
            </Card>
            <Card title="Sales, invoicing and collections" subtitle="Separate measures — never substituted for one another.">
              <DefinitionList items={[
                ["Booked sales", <Amt key="a" v={f.bookedSales} c={c} />],
                ["Invoiced (before tax)", <Amt key="b" v={f.invoicedSubtotal} c={c} />],
                ["Invoiced (incl. tax)", <Amt key="c" v={f.invoicedTotal} c={c} />],
                ["Accounting revenue", <Unavailable key="d" reason="Recorded in the company's accounting system, not in LUMIA" />],
                ["Payments received", <Amt key="e" v={f.paymentsReceived} c={c} />],
                ["Credits issued", <Amt key="f" v={f.creditsIssued} c={c} />],
                ["Outstanding receivable", <Amt key="g" v={f.outstandingReceivable} c={c} />],
                ["of which holdback not yet released", <Amt key="h" v={f.holdbackHeld} c={c} />],
                ["Due now", <Amt key="i" v={f.dueNow} c={c} />],
              ]} />
            </Card>
          </div>
          <div className="space-y-6">
            <Card title="Project details">
              {edit ? (
                <ActionForm action={A.updateProjectAction} className="space-y-3">
                  <input type="hidden" name="projectId" value={id} />
                  <input type="hidden" name="version" value={p.version} />
                  <ProjectFields locked={p.status !== "SETUP"} v={{ ...p, originalContractValue: p.originalContractValue.toFixed(2) }} />
                  <SubmitButton variant="secondary" size="sm">Save</SubmitButton>
                </ActionForm>
              ) : (
                <DefinitionList items={[["Job number", p.jobNumber], ["Reference", p.companyReference ?? "—"], ["Client", p.clientName ?? "—"], ["Address", p.projectAddress ?? "—"], ["Notes", p.notes ?? "—"]]} />
              )}
            </Card>
            <Card title="Financial closeout">
              {p.status === "CLOSED_OUT" ? (
                <DefinitionList items={[["Closed", fmtDateTime(p.closedAt)], ["By", who(p.closedById)], ["Notes", p.closeoutNotes ?? "—"]]} />
              ) : p.status === "SETUP" ? (
                <p className="text-sm text-slate-500">Activate the project first.</p>
              ) : (
                <div className="space-y-3 text-sm">
                  {p.blockers.length > 0 ? <Notice tone="warn" title="Not ready">{p.blockers.join("; ")}.</Notice> : <p>No open items. Outstanding receivable: {formatMoney(f.outstandingReceivable, c)}.</p>}
                  {can(actor, "finance.closeout") && p.blockers.length === 0 && <ConfirmAction action={A.closeoutAction} label="Close out" confirmText="Financial closeout makes this project read-only. Record the closeout review notes." reasonLabel="Closeout notes" requireReason fields={{ projectId: id }} />}
                </div>
              )}
            </Card>
            {p.awardSnapshot && typeof p.awardSnapshot === "object" && (() => {
              const snap = p.awardSnapshot as { tenderCode?: string; scope?: string | null; confirmedAt?: string; awardedEstimate?: { revision: number; currency: string; bidPrice: string | null; directCost: string | null; totalCost: string | null } | null };
              const est = snap.awardedEstimate;
              return (
                <Card title="From the award handover" subtitle="Snapshot recorded when the award was confirmed. For reference only.">
                  <DefinitionList items={[
                    ["Tender", snap.tenderCode ?? "—"],
                    ["Confirmed", snap.confirmedAt ? fmtDateTime(new Date(snap.confirmedAt)) : "—"],
                    ["Scope", snap.scope ?? "—"],
                    ["Awarded estimate", est ? `Revision ${est.revision}` : <Unavailable key="e" reason="No final estimate revision" />],
                    ["Estimate bid price", est?.bidPrice ? formatMoney(est.bidPrice, est.currency) : "—"],
                    ["Estimate total cost", est?.totalCost ? formatMoney(est.totalCost, est.currency) : "—"],
                  ]} />
                </Card>
              );
            })()}
            {p.companyProjectId && <HandoverReceiptsCard actor={actor} department="FINANCE" companyProjectId={p.companyProjectId} path={base} />}
            <Card title="Record"><DefinitionList items={[["Created", fmtDateTime(p.createdAt)], ["By", who(p.createdById)], ["Last change", fmtDateTime(p.updatedAt)]]} /></Card>
          </div>
        </div>
      )}
      {tab === "budget" && (
        <div className="space-y-6">
          {edit && !draftBudget && <ActionForm action={A.createBudgetAction}><input type="hidden" name="projectId" value={id} /><SubmitButton>{p.budgets.length ? "New budget revision (copies the latest)" : "Create original budget"}</SubmitButton></ActionForm>}
          {draftBudget && edit && (
            <Card title={`Revision ${draftBudget.revision} — draft`} actions={can(actor, "finance.budget.approve") && <ConfirmAction action={A.approveBudgetAction} variant="primary" label="Approve" confirmText="Approve this budget revision? It becomes the approved budget; the previous approved revision is kept as history. Save the draft first." fields={{ revisionId: draftBudget.id, projectId: id, version: String(draftBudget.version) }} />}>
              <BudgetEditor revisionId={draftBudget.id} projectId={id} version={draftBudget.version} currency={c} categories={CATEGORY_OPTIONS} action={A.saveBudgetAction} initialNotes={draftBudget.notes ?? ""} initial={draftBudget.lines.map((l) => ({ category: l.category, description: l.description ?? "", amount: l.amount.toFixed(2) }))} />
            </Card>
          )}
          {p.budgets.filter((b) => b.status !== "DRAFT" || !edit).map((b) => (
            <Card key={b.id} title={<span className="flex items-center gap-2">Revision {b.revision}{b.revision === p.budgets[p.budgets.length - 1].revision && <Badge>Original</Badge>}<StatusBadge status={b.status} /></span>} subtitle={b.approvedAt ? `Approved ${fmtDateTime(b.approvedAt)} by ${who(b.approvedById)}` : `Created by ${who(b.createdById)}`} padded={false}>
              <table className="table-base">
                <thead><tr><th>Category</th><th>Description</th><th className="text-end">Amount</th></tr></thead>
                <tbody>{b.lines.map((l) => <tr key={l.id}><td>{COST_CATEGORY_LABEL[l.category]}</td><td>{l.description ?? ""}</td><td className="text-end tabular-nums">{formatMoney(l.amount, c)}</td></tr>)}</tbody>
              </table>
              {b.notes && <p className="px-5 py-3 text-sm text-slate-600">{b.notes}</p>}
            </Card>
          ))}
          {p.budgets.length > 0 && f.budget !== null && (
            <Card title="Budget vs actual by category" padded={false}>
              <table className="table-base">
                <thead><tr><th>Category</th><th className="text-end">Budget</th><th className="text-end">Actual</th><th className="text-end">Variance</th></tr></thead>
                <tbody>
                  {CATEGORY_OPTIONS.filter((o) => f.budgetByCategory.has(o.key as never) || f.actualByCategory.has(o.key as never)).map((o) => {
                    const b = f.budgetByCategory.get(o.key as never) ?? null;
                    const a = f.actualByCategory.get(o.key as never) ?? null;
                    return <tr key={o.key}><td>{o.label}</td><td className="text-end">{b ? formatMoney(b, c) : "—"}</td><td className="text-end">{a ? formatMoney(a, c) : "—"}</td><td className="text-end"><Amt v={(b ?? f.originalContractValue.minus(f.originalContractValue)).minus(a ?? 0)} c={c} /></td></tr>;
                  })}
                </tbody>
              </table>
            </Card>
          )}
          {p.budgets.length === 0 && !edit && <EmptyState title="No budget yet" />}
        </div>
      )}
      {tab === "purchasing" && (
        <div className="space-y-6">
          <Card title="Internal purchase orders" subtitle="Ashrah Painting's own purchasing POs — commitments, not expenses." padded={false}>
            {p.internalPos.length === 0 ? <div className="p-5"><EmptyState title="No internal POs" /></div> : (
              <table className="table-base">
                <thead><tr><th>PO</th><th>Supplier / description</th><th>Category</th><th className="text-end">Subtotal</th><th className="text-end">Spent</th><th className="text-end">Remaining</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {p.internalPos.map((po) => {
                    const pos = f.pos.find((x) => x.id === po.id)!;
                    return (
                      <tr key={po.id}>
                        <td className="font-mono text-xs">{po.number}{po.fileId && p.files.get(po.fileId) && <span className="block"><FileLink file={p.files.get(po.fileId)!} compact /></span>}</td>
                        <td>{supplier(po.supplierId)}<span className="block text-xs text-slate-500">{po.description}{po.responsibleUserId ? ` · ${who(po.responsibleUserId)}` : ""}</span></td>
                        <td className="text-sm">{COST_CATEGORY_LABEL[po.category]}</td>
                        <td className="text-end tabular-nums">{formatMoney(po.subtotal, c)}<span className="block text-xs text-slate-500">+ tax {formatMoney(po.tax, c)}</span></td>
                        <td className="text-end tabular-nums">{formatMoney(pos.spent, c)}</td>
                        <td className="text-end tabular-nums">{formatMoney(pos.remaining, c)}{!pos.overrun.isZero() && <Badge tone="red" className="ms-1">Overrun {formatMoney(pos.overrun, c)}</Badge>}</td>
                        <td><StatusBadge status={po.status} label={PO_STATUS_LABEL[po.status]} />{po.statusReason && <span className="block text-xs text-slate-500">{po.statusReason}</span>}</td>
                        <td className="text-end"><PoActions po={po} canEdit={edit} canApprove={can(actor, "finance.po.approve")} path={`${base}?tab=purchasing`} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>
          {edit && (
            <Card title="New internal PO">
              <ActionForm action={A.createPoAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <input type="hidden" name="projectId" value={id} />
                <label className="block"><span className="label">Supplier *</span><input name="supplier" required className="input" /></label>
                <label className="block lg:col-span-2"><span className="label">Description *</span><input name="description" required className="input" /></label>
                <label className="block"><span className="label">Cost category *</span><select name="category" required className="input">{CATEGORY_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select></label>
                <label className="block"><span className="label">Subtotal ({c}) *</span><input name="subtotal" required inputMode="decimal" className="input" /></label>
                <label className="block"><span className="label">Tax ({c})</span><input name="tax" inputMode="decimal" className="input" placeholder="0.00" /></label>
                <label className="block"><span className="label">Responsible employee</span><select name="responsibleUserId" className="input"><option value="">—</option>{responsible.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
                <label className="block lg:col-span-2"><span className="label">Supporting document</span><input type="file" name="file" className="input" /></label>
                <div><SubmitButton>Create draft PO</SubmitButton></div>
              </ActionForm>
            </Card>
          )}
          <Card title="Client purchase orders" subtitle="Issued by the client to Ashrah Painting." padded={false}>
            {p.clientPos.length === 0 ? <div className="p-5"><EmptyState title="No client POs recorded" /></div> : (
              <table className="table-base">
                <thead><tr><th>Client PO</th><th>Issued</th><th className="text-end">Amount</th><th>Description</th><th /></tr></thead>
                <tbody>{p.clientPos.map((x) => <tr key={x.id}><td className="font-mono text-sm">{x.poNumber}{x.source !== "MANUAL" && <Badge className="ms-2">{x.source}</Badge>}</td><td className="text-sm">{fmtDate(x.issuedDate)}</td><td className="text-end tabular-nums">{x.amount ? formatMoney(x.amount, x.currency) : "—"}</td><td className="text-sm">{x.description ?? ""}</td><td>{x.fileId && p.files.get(x.fileId) && <FileLink file={p.files.get(x.fileId)!} compact />}</td></tr>)}</tbody>
              </table>
            )}
            {edit && (
              <ActionForm action={A.addClientPoAction} resetOnSuccess className="grid gap-3 border-t border-slate-100 p-5 sm:grid-cols-4 dark:border-navy-800">
                <input type="hidden" name="projectId" value={id} />
                <label className="block"><span className="label">Client PO number *</span><input name="poNumber" required className="input" /></label>
                <label className="block"><span className="label">Issued</span><input type="date" name="issuedDate" className="input" /></label>
                <label className="block"><span className="label">Amount ({c})</span><input name="amount" inputMode="decimal" className="input" /></label>
                <label className="block"><span className="label">File</span><input type="file" name="file" className="input" /></label>
                <label className="block sm:col-span-3"><span className="label">Description</span><input name="description" className="input" /></label>
                <div className="self-end"><SubmitButton variant="secondary">Record client PO</SubmitButton></div>
              </ActionForm>
            )}
          </Card>
        </div>
      )}
      {tab === "costs" && (
        <Card title="Expense ledger for this project" subtitle="Posted entries are never edited; corrections appear as reversal entries." padded={false} actions={can(actor, "finance.edit") && <Link className="text-sm text-blue-700 hover:underline dark:text-blue-300" href="/finance/expenses/new">Record expense</Link>}>
          {p.entries.length === 0 ? <div className="p-5"><EmptyState title="No costs posted yet" /></div> : (
            <table className="table-base">
              <thead><tr><th>Period</th><th>Document</th><th>Category</th><th>PO</th><th className="text-end">Amount</th><th className="text-end">Tax</th></tr></thead>
              <tbody>
                {p.entries.map((e) => {
                  const d = p.expenseDocs.find((x) => x.id === e.docId);
                  return (
                    <tr key={e.id} className={e.kind === "REVERSAL" ? "bg-red-50/40 dark:bg-red-500/5" : ""}>
                      <td className="font-mono text-xs">{e.periodKey}</td>
                      <td><Link className="hover:underline" href={`/finance/expenses/${e.docId}`}>{d ? `${DOC_TYPE_LABEL[d.type]} ${d.documentNumber ?? ""}` : "Document"}</Link><span className="block text-xs text-slate-500">{d ? supplier(d.supplierId) : ""}{e.kind === "REVERSAL" ? " · reversal" : ""}</span></td>
                      <td className="text-sm">{e.category ? COST_CATEGORY_LABEL[e.category] : "—"}</td>
                      <td className="font-mono text-xs">{e.internalPoId ? (p.internalPos.find((x) => x.id === e.internalPoId)?.number ?? "") : ""}</td>
                      <td className="text-end tabular-nums">{formatMoney(e.amount, e.currency)}</td>
                      <td className="text-end tabular-nums text-slate-500">{formatMoney(e.tax, e.currency)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><td colSpan={4} className="text-end font-semibold">Actual expenses</td><td className="text-end font-semibold tabular-nums">{formatMoney(f.actual, c)}</td><td /></tr></tfoot>
            </table>
          )}
        </Card>
      )}
      {tab === "changes" && (
        <div className="space-y-6">
          <Card title="Change orders" subtitle="Only approved change orders change the revised contract value." padded={false}>
            {p.changeOrders.length === 0 ? <div className="p-5"><EmptyState title="No change orders" /></div> : (
              <table className="table-base">
                <thead><tr><th>#</th><th>Title</th><th className="text-end">Amount</th><th>Status</th><th>Operations</th><th /></tr></thead>
                <tbody>
                  {p.changeOrders.map((co) => (
                    <tr key={co.id}>
                      <td className="font-mono text-xs">CO-{co.number}</td>
                      <td>{co.title}{co.clientReference && <span className="ms-2 text-xs text-slate-500">({co.clientReference})</span>}{co.description && <span className="block text-xs text-slate-500">{co.description}</span>}{co.operationalScope && <span className="block text-xs text-teal-700">Operational scope: {co.operationalScope}</span>}</td>
                      <td className="text-end"><Amt v={co.amount as never} c={c} /></td>
                      <td><StatusBadge status={co.status} />{co.statusReason && <span className="block text-xs text-slate-500">{co.statusReason}</span>}{co.decidedAt && <span className="block text-xs text-slate-500">{fmtDate(co.decidedAt)} · {who(co.decidedById)}</span>}</td>
                      <td className="text-xs">
                        {co.status !== "APPROVED" ? "—" : (
                          <>
                            <StatusBadge status={co.opsTransferStatus ?? "NOT_SENT"} label={CO_TRANSFER_LABEL[co.opsTransferStatus ?? "NOT_SENT"] ?? co.opsTransferStatus ?? ""} />
                            {co.opsTransferredAt && <span className="block text-slate-500">{fmtDate(co.opsTransferredAt)}</span>}
                            {can(actor, "finance.edit") && co.opsTransferStatus !== "SENT" && co.opsTransferStatus !== "QUEUED" && (
                              <span className="mt-1 block"><ConfirmAction action={A.sendChangeOrderToOpsAction} label="Send scope to Operations" confirmText={`Send the operational scope of CO-${co.number} to Operations? Only the title, description and scope are sent — never amounts.`} fields={{ changeOrderId: co.id, projectId: id }} /></span>
                            )}
                          </>
                        )}
                      </td>
                      <td className="text-end">
                        {open && can(actor, "finance.budget.approve") && co.status === "DRAFT" && (
                          <span className="inline-flex gap-1">
                            <ConfirmAction action={A.decideChangeOrderAction} variant="success" label="Approve" confirmText={`Approve CO-${co.number}? The revised contract value changes by ${formatMoney(co.amount, c)}.`} fields={{ changeOrderId: co.id, projectId: id, decision: "APPROVED" }} />
                            <ConfirmAction action={A.decideChangeOrderAction} label="Reject" confirmText="Reject this change order?" requireReason fields={{ changeOrderId: co.id, projectId: id, decision: "REJECTED" }} />
                          </span>
                        )}
                        {open && can(actor, "finance.budget.approve") && co.status === "APPROVED" && <ConfirmAction action={A.decideChangeOrderAction} variant="danger" label="Void" confirmText="Void this approved change order? It stays in history and stops counting toward the contract value." requireReason fields={{ changeOrderId: co.id, projectId: id, decision: "VOID" }} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          {edit && (
            <Card title="Record a change order">
              <ActionForm action={A.createChangeOrderAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="projectId" value={id} />
                <label className="block"><span className="label">Title *</span><input name="title" required className="input" /></label>
                <label className="block"><span className="label">Client reference</span><input name="clientReference" className="input" /></label>
                <label className="block"><span className="label">Type *</span><select name="kind" className="input"><option value="ADDITION">Addition</option><option value="DEDUCTION">Deduction</option></select></label>
                <label className="block"><span className="label">Amount ({c}) *</span><input name="amount" required inputMode="decimal" className="input" /></label>
                <label className="block sm:col-span-2"><span className="label">Description</span><textarea name="description" rows={2} className="input" /></label>
                <label className="block sm:col-span-2"><span className="label">Operational scope change (for Operations, if any)</span><textarea name="operationalScope" rows={2} className="input" /></label>
                <div><SubmitButton>Save as draft</SubmitButton></div>
              </ActionForm>
            </Card>
          )}
        </div>
      )}
      {tab === "invoices" && (
        <div className="space-y-6">
          {p.clientInvoices.length === 0 && <EmptyState title="No client invoices recorded">LUMIA records invoices issued from the accounting system; it never issues or sends invoices.</EmptyState>}
          {p.clientInvoices.map((v) => {
            const b = invoiceBalance({ total: v.total, payments: v.payments.filter((x) => !x.reversedAt).map((x) => x.amount), credits: v.credits.map((x) => x.amount) });
            const overdue = v.status === "ISSUED" && v.dueDate && v.dueDate < today && !b.balance.isZero();
            const path = `${base}?tab=invoices`;
            return (
              <Card key={v.id} title={<span className="flex flex-wrap items-center gap-2"><span className="font-mono">{v.invoiceNumber}</span><StatusBadge status={v.status === "VOID" ? "VOID" : b.balance.isZero() ? "PAID" : b.paid.isZero() ? "OPEN" : "PARTIALLY_PAID"} />{overdue && <Badge tone="red">Overdue</Badge>}</span>} subtitle={`Issued ${fmtDate(v.issueDate)}${v.dueDate ? ` · due ${fmtDate(v.dueDate)}` : ""}${v.voidReason ? ` · void: ${v.voidReason}` : ""}`} actions={v.fileId && p.files.get(v.fileId) && <FileLink file={p.files.get(v.fileId)!} compact />}>
                <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
                  <DefinitionList items={[
                    ["Subtotal", formatMoney(v.subtotal, c)], ["Tax", formatMoney(v.tax, c)], ["Total", formatMoney(v.total, c)],
                    ["Paid", formatMoney(b.paid, c)], ["Credits", formatMoney(b.credited, c)], ["Balance", <strong key="b">{formatMoney(b.balance, c)}</strong>],
                    ["Holdback", `${formatMoney(v.holdbackAmount, c)}${v.holdbackReleasedAt ? ` (released ${fmtDate(v.holdbackReleasedAt)})` : v.holdbackAmount.isZero() ? "" : " (held)"}`],
                  ]} />
                  <div className="space-y-3 text-sm">
                    {(v.payments.length > 0 || v.credits.length > 0) && (
                      <ul className="space-y-1">
                        {v.payments.map((x) => <li key={x.id} className={`flex flex-wrap items-center gap-2 ${x.reversedAt ? "line-through opacity-60" : ""}`}>Payment {fmtDate(x.receivedDate)} · {formatMoney(x.amount, c)}{x.reference ? ` · ${x.reference}` : ""}{x.reversedAt ? ` (reversed: ${x.reversalReason})` : ""}{edit && !x.reversedAt && <ConfirmAction action={A.reversePaymentAction} label="Reverse" confirmText="Reverse this payment (e.g. bounced)?" requireReason fields={{ paymentId: x.id, path }} />}</li>)}
                        {v.credits.map((x) => <li key={x.id}>Credit note {x.number} · {fmtDate(x.issueDate)} · {formatMoney(x.amount, c)} · {x.reason}</li>)}
                      </ul>
                    )}
                    {edit && v.status === "ISSUED" && !b.balance.isZero() && (
                      <div className="grid gap-3 md:grid-cols-2">
                        <ActionForm action={A.recordPaymentAction} resetOnSuccess className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-navy-800">
                          <p className="font-semibold">Record payment received</p>
                          <input type="hidden" name="invoiceId" value={v.id} /><input type="hidden" name="path" value={path} />
                          <div className="grid grid-cols-2 gap-2"><input type="date" name="receivedDate" required aria-label="Received date" className="input" /><input name="amount" required inputMode="decimal" placeholder={`Amount (max ${b.balance.toFixed(2)})`} aria-label="Payment amount" className="input" /></div>
                          <div className="grid grid-cols-2 gap-2"><input name="method" placeholder="Method (EFT, cheque…)" aria-label="Method" className="input" /><input name="reference" placeholder="Reference" aria-label="Reference" className="input" /></div>
                          <SubmitButton size="sm" variant="secondary">Record payment</SubmitButton>
                        </ActionForm>
                        <ActionForm action={A.recordCreditAction} resetOnSuccess className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-navy-800">
                          <p className="font-semibold">Record credit note</p>
                          <input type="hidden" name="invoiceId" value={v.id} /><input type="hidden" name="path" value={path} />
                          <div className="grid grid-cols-3 gap-2"><input name="number" required placeholder="Credit note #" aria-label="Credit note number" className="input" /><input type="date" name="issueDate" required aria-label="Credit date" className="input" /><input name="amount" required inputMode="decimal" placeholder="Amount" aria-label="Credit amount" className="input" /></div>
                          <input name="reason" required placeholder="Reason" aria-label="Credit reason" className="input" />
                          <SubmitButton size="sm" variant="secondary">Record credit</SubmitButton>
                        </ActionForm>
                      </div>
                    )}
                    {edit && v.status === "ISSUED" && (
                      <div className="flex flex-wrap gap-2">
                        {!v.holdbackAmount.isZero() && !v.holdbackReleasedAt && <ConfirmAction action={A.releaseHoldbackAction} label="Release holdback" confirmText="Record that the holdback is released and now due." reasonLabel="What authorizes the release" requireReason fields={{ invoiceId: v.id, path }} />}
                        {b.paid.isZero() && b.credited.isZero() && <ConfirmAction action={A.voidInvoiceAction} variant="danger" label="Void" confirmText="Void this invoice record? It stays visible as void." requireReason fields={{ invoiceId: v.id, path }} />}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
          {edit && (
            <Card title="Record a client invoice" subtitle="Enter an invoice already issued from the accounting system.">
              <ActionForm action={A.recordInvoiceAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input type="hidden" name="projectId" value={id} />
                <label className="block"><span className="label">Invoice number *</span><input name="invoiceNumber" required className="input" /></label>
                <label className="block"><span className="label">Issue date *</span><input type="date" name="issueDate" required className="input" /></label>
                <label className="block"><span className="label">Due date</span><input type="date" name="dueDate" className="input" /></label>
                <label className="block"><span className="label">Invoice file</span><input type="file" name="file" className="input" /></label>
                <label className="block"><span className="label">Subtotal ({c}) *</span><input name="subtotal" required inputMode="decimal" className="input" /></label>
                <label className="block"><span className="label">Tax ({c})</span><input name="tax" inputMode="decimal" className="input" placeholder="0.00" /></label>
                <label className="block"><span className="label">Holdback ({c})</span><input name="holdbackAmount" inputMode="decimal" className="input" placeholder="0.00" /></label>
                <label className="block"><span className="label">Description</span><input name="description" className="input" /></label>
                <div><SubmitButton>Record invoice</SubmitButton></div>
              </ActionForm>
            </Card>
          )}
        </div>
      )}
      {tab === "documents" && (
        <div className="space-y-6">
          <Card title="Supporting financial documents" padded={false}>
            {p.documents.length === 0 ? <div className="p-5"><EmptyState title="No documents" /></div> : (
              <table className="table-base">
                <thead><tr><th>Title</th><th>Category</th><th>Uploaded</th><th /></tr></thead>
                <tbody>{p.documents.map((d) => <tr key={d.id}><td className="font-medium">{d.title}</td><td className="text-sm">{d.category}</td><td className="text-xs">{fmtDateTime(d.uploadedAt)} · {who(d.uploadedById)}</td><td className="text-end">{p.files.get(d.fileId) ? <FileLink file={p.files.get(d.fileId)!} compact /> : <Unavailable reason="File missing" />}</td></tr>)}</tbody>
              </table>
            )}
          </Card>
          {edit && (
            <Card title="Upload document">
              <ActionForm action={A.uploadDocumentAction} resetOnSuccess className="grid gap-3 sm:grid-cols-4">
                <input type="hidden" name="projectId" value={id} />
                <label className="block sm:col-span-2"><span className="label">Title *</span><input name="title" required className="input" /></label>
                <label className="block"><span className="label">Category</span><select name="category" className="input">{FIN_DOC_CATEGORIES.map((x) => <option key={x}>{x}</option>)}</select></label>
                <label className="block"><span className="label">File *</span><input type="file" name="file" required className="input" /></label>
                <div><SubmitButton>Upload</SubmitButton></div>
              </ActionForm>
            </Card>
          )}
        </div>
      )}
    </>
  );
}

