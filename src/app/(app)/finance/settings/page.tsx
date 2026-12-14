import { requirePagePermission } from "@/lib/server/guards";
import { listApprovalLimits } from "@/modules/finance/purchasing";
import { listOverheadCategories } from "@/modules/finance/expenses";
import { getUsersBasic, usersWithPermission } from "@/modules/platform/users/service";
import { can, isCeo } from "@/modules/platform/permissions/check";
import { CURRENCIES, formatMoney } from "@/lib/money";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { overheadCategoryAction, setApprovalLimitAction } from "../actions";

export default async function FinanceSettingsPage() {
  const actor = await requirePagePermission("finance.read", "finance");
  const [cats, limits] = await Promise.all([listOverheadCategories(actor), listApprovalLimits(actor)]);
  const ceo = isCeo(actor);
  const approvers = ceo ? await usersWithPermission("finance.po.approve") : [];
  const people = await getUsersBasic([...new Set(limits.map((l) => l.userId))]);
  const edit = can(actor, "finance.edit");
  return (
    <>
      <PageHeader tone="finance" title="Finance settings" subtitle="Company-defined configuration. LUMIA ships with no overhead categories and no approval limits; nothing is assumed." />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Company overhead categories" padded={false}>
          {cats.length === 0 ? <div className="p-5"><EmptyState title="No overhead categories defined" /></div> : (
            <table className="table-base">
              <thead><tr><th>Name</th><th>Status</th><th /></tr></thead>
              <tbody>
                {cats.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{c.active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</td>
                    <td className="text-end">{edit && <ConfirmAction action={overheadCategoryAction} label={c.active ? "Deactivate" : "Activate"} confirmText={c.active ? `Deactivate “${c.name}”? Existing entries stay; new allocations can no longer use it.` : `Activate “${c.name}”?`} fields={{ id: c.id, name: c.name, active: c.active ? "0" : "1" }} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {edit && (
            <ActionForm action={overheadCategoryAction} resetOnSuccess className="flex items-end gap-2 border-t border-slate-100 p-5 dark:border-navy-800">
              <label className="block flex-1"><span className="label">New category</span><input name="name" required className="input" /></label>
              <SubmitButton variant="secondary">Add</SubmitButton>
            </ActionForm>
          )}
        </Card>
        <Card title="Internal PO approval limits" subtitle="Per approver and currency, set by the CEO. Without a limit, only the CEO can approve a PO. Nobody approves their own PO." padded={false}>
          {limits.length === 0 ? <div className="p-5"><EmptyState title="No approval limits configured">All internal POs currently require CEO approval.</EmptyState></div> : (
            <table className="table-base">
              <thead><tr><th>Approver</th><th className="text-end">Limit (PO total)</th></tr></thead>
              <tbody>{limits.map((l) => <tr key={l.id}><td>{people.find((p) => p.id === l.userId)?.name ?? "Unknown"}{people.find((p) => p.id === l.userId)?.status !== "ACTIVE" && <Badge className="ms-2">Inactive user</Badge>}</td><td className="text-end tabular-nums">{formatMoney(l.maxAmount, l.currency)}</td></tr>)}</tbody>
            </table>
          )}
          {ceo && (
            <ActionForm action={setApprovalLimitAction} resetOnSuccess className="grid gap-3 border-t border-slate-100 p-5 sm:grid-cols-4 dark:border-navy-800">
              <label className="block sm:col-span-2"><span className="label">Approver</span><select name="userId" required className="input"><option value="">Select…</option>{approvers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
              <label className="block"><span className="label">Currency</span><select name="currency" className="input">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label className="block"><span className="label">Limit</span><input name="maxAmount" inputMode="decimal" placeholder="empty = remove" className="input" /></label>
              <div className="sm:col-span-4"><SubmitButton variant="secondary">Save limit</SubmitButton>{approvers.length === 0 && <p className="mt-2 text-xs text-slate-500">No user holds the PO approval permission. Grant it in Administration → Users first.</p>}</div>
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
