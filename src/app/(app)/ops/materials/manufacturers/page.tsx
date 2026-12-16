import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listManufacturers } from "@/modules/ops/materials";
import { Badge, Card, PageHeader } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { archiveManufacturerAction, saveManufacturerAction } from "../actions";

export const metadata = { title: "Manufacturers" };

export default async function Manufacturers() {
  const actor = await requirePagePermission("ops.materials.manage", "ops");
  const rows = await pageData(() => listManufacturers(actor, { includeArchived: true }));
  return (
    <>
      <PageHeader eyebrow="Materials & Submittals" tone="ops" title="Manufacturers" back={{ href: "/ops/materials", label: "Material Library" }} />
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-3">
          {rows.map((m) => (
            <Card key={m.id} title={<span>{m.name} {m.archivedAt && <Badge>Archived</Badge>}</span>} subtitle={`${m._count.materials} active material(s)`} actions={<ConfirmAction action={archiveManufacturerAction} fields={{ id: m.id, archive: m.archivedAt ? "0" : "1" }} label={m.archivedAt ? "Restore" : "Archive"} confirmText={m.archivedAt ? "Restore this manufacturer?" : "Archive this manufacturer? Its materials stay in the library."} requireReason />}>
              <details><summary className="cursor-pointer text-sm">Edit</summary>
                <ActionForm action={saveManufacturerAction}>
                  <input type="hidden" name="id" value={m.id} />
                  <label className="block"><span className="label">Name</span><input name="name" defaultValue={m.name} className="input" required /></label>
                  <label className="block"><span className="label">Website</span><input name="website" defaultValue={m.website ?? ""} className="input" /></label>
                  <label className="block"><span className="label">Notes</span><textarea name="notes" defaultValue={m.notes ?? ""} className="input" rows={2} /></label>
                  <SubmitButton size="sm">Save</SubmitButton>
                </ActionForm>
              </details>
            </Card>
          ))}
        </div>
        <Card title="Add manufacturer">
          <ActionForm action={saveManufacturerAction} resetOnSuccess>
            <label className="block"><span className="label">Name</span><input name="name" className="input" required /></label>
            <label className="block"><span className="label">Website</span><input name="website" className="input" /></label>
            <label className="block"><span className="label">Notes</span><textarea name="notes" className="input" rows={2} /></label>
            <SubmitButton>Add</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
