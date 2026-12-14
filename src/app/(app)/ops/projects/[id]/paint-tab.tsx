import type { Actor } from "@/modules/platform/context";
import type { getProject } from "@/modules/ops/projects";
import { listPaintItems } from "@/modules/ops/documents";
import { Card, EmptyState } from "@/components/ui";
import { ActionForm, SubmitButton, ConfirmAction } from "@/components/client/action-form";
import { upsertPaintAction, archivePaintAction } from "../../actions";

type Project = Awaited<ReturnType<typeof getProject>>;

export async function PaintTab({ actor, project, manage }: { actor: Actor; project: Project; manage: boolean }) {
  const items = await listPaintItems(actor, project.id);
  const siteName = (id: string | null) => project.sites.find((s) => s.id === id)?.name ?? "All sites";
  return (
    <div className="space-y-6">
      <Card title="Paint schedule" padded={false}>
        {items.length === 0 ? <div className="p-4"><EmptyState title="No paint items yet" /></div> : (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead><tr><th>Location</th><th>Surface</th><th>Product</th><th>Colour</th><th>Code</th><th>Finish</th><th>Coats</th><th>Site</th>{manage && <th />}</tr></thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id}>
                    <td className="font-medium">{i.location}{i.notes && <div className="text-xs font-normal text-slate-500">{i.notes}</div>}</td>
                    <td>{i.surface ?? "—"}</td>
                    <td>{i.manufacturer ? `${i.manufacturer} ` : ""}{i.product}</td>
                    <td>{i.colourName ?? "—"}</td>
                    <td className="font-mono text-xs">{i.colourCode ?? "—"}</td>
                    <td>{i.finish ?? "—"}</td>
                    <td className="num">{i.coats ?? "—"}</td>
                    <td className="text-xs">{siteName(i.siteId)}</td>
                    {manage && <td><ConfirmAction action={archivePaintAction} fields={{ projectId: project.id, itemId: i.id }} label="Remove" confirmText="Remove this line from the paint schedule? It stays in the history." /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {manage && (
        <Card title="Add paint item">
          <ActionForm action={upsertPaintAction} resetOnSuccess>
            <input type="hidden" name="projectId" value={project.id} />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block"><span className="label">Location *</span><input name="location" required className="input" placeholder="e.g. Level 2 corridors" /></label>
              <label className="block"><span className="label">Surface</span><input name="surface" className="input" placeholder="e.g. Drywall" /></label>
              <label className="block"><span className="label">Manufacturer</span><input name="manufacturer" className="input" /></label>
              <label className="block"><span className="label">Product *</span><input name="product" required className="input" /></label>
              <label className="block"><span className="label">Colour name</span><input name="colourName" className="input" /></label>
              <label className="block"><span className="label">Colour code</span><input name="colourCode" className="input" /></label>
              <label className="block"><span className="label">Finish / sheen</span><input name="finish" className="input" /></label>
              <label className="block"><span className="label">Coats</span><input type="number" name="coats" min={1} max={10} className="input" /></label>
              <label className="block"><span className="label">Site</span><select name="siteId" className="input"><option value="">All sites</option>{project.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
              <label className="block lg:col-span-3"><span className="label">Notes</span><input name="notes" className="input" /></label>
            </div>
            <SubmitButton>Add to schedule</SubmitButton>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}
