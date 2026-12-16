import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listSupplierContacts } from "@/modules/ops/suppliers";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { archiveSupplierAction, saveSupplierAction } from "../actions";
import { MsTabs } from "../tabs";

export const metadata = { title: "Supplier contacts" };

function Fields({ c }: { c?: { supplier: string; name: string; email: string; phone: string | null; branch: string | null; notes: string | null } }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block"><span className="label">Supplier</span><input name="supplier" defaultValue={c?.supplier ?? "Sherwin-Williams"} className="input" required /></label>
      <label className="block"><span className="label">Representative name</span><input name="name" defaultValue={c?.name} className="input" required /></label>
      <label className="block"><span className="label">Email</span><input type="email" name="email" defaultValue={c?.email} className="input" required /></label>
      <label className="block"><span className="label">Phone</span><input name="phone" defaultValue={c?.phone ?? ""} className="input" /></label>
      <label className="block"><span className="label">Branch / store</span><input name="branch" defaultValue={c?.branch ?? ""} className="input" /></label>
      <label className="block"><span className="label">Notes</span><input name="notes" defaultValue={c?.notes ?? ""} className="input" /></label>
    </div>
  );
}

export default async function Suppliers() {
  const actor = await requirePagePermission(["ops.suppliers.manage", "ops.drawdowns.manage", "ops.drawdowns.send"], "ops");
  const rows = await pageData(() => listSupplierContacts(actor, { includeArchived: true }));
  const manage = isCeo(actor) || can(actor, "ops.suppliers.manage");
  return (
    <>
      <PageHeader eyebrow="Operations · Materials & Submittals" tone="ops" title="Supplier Contacts" subtitle="Only representatives configured here can receive drawdown requests. LUMIA never guesses a supplier address." />
      <MsTabs active="suppliers" />
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-3">
          {rows.length === 0 && <Card><EmptyState title="No supplier representatives configured" /></Card>}
          {rows.map((c) => (
            <Card key={c.id} title={<span>{c.name} {c.archivedAt ? <Badge>Archived</Badge> : <Badge tone="green">Active</Badge>}</span>} subtitle={`${c.supplier}${c.branch ? ` · ${c.branch}` : ""} · ${c.email}${c.phone ? ` · ${c.phone}` : ""}`}
              actions={manage ? <ConfirmAction action={archiveSupplierAction} fields={{ id: c.id, archive: c.archivedAt ? "0" : "1" }} label={c.archivedAt ? "Restore" : "Archive"} confirmText={c.archivedAt ? "Make this representative selectable again?" : "Archive this representative? Past requests keep their record."} requireReason /> : undefined}>
              {manage ? <details><summary className="cursor-pointer text-sm">Edit</summary><ActionForm action={saveSupplierAction}><input type="hidden" name="id" value={c.id} /><Fields c={c} /><SubmitButton size="sm">Save</SubmitButton></ActionForm></details> : c.notes && <p className="text-sm">{c.notes}</p>}
            </Card>
          ))}
        </div>
        {manage && <Card title="Add representative"><ActionForm action={saveSupplierAction} resetOnSuccess><Fields /><SubmitButton>Add</SubmitButton></ActionForm></Card>}
      </div>
    </>
  );
}
