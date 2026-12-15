import { requireCeoPage } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listPortalContacts } from "@/modules/ops/messages";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { addPortalContactAction, archivePortalContactAction } from "../actions";

export const metadata = { title: "Portal company contacts" };

/** CEO only: company contacts every field employee can see in the portal. */
export default async function PortalContactsPage() {
  const actor = await requireCeoPage();
  const rows = await pageData(() => listPortalContacts(actor));
  return (
    <>
      <PageHeader eyebrow="Operations" tone="ops" title="Portal company contacts" subtitle="Only contacts approved here are shown to field employees. Enter only numbers the person has agreed to share." />
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card padded={false}>
          {rows.length === 0 ? (
            <EmptyState title="No company contacts approved" />
          ) : (
            <table className="table-base">
              <thead><tr><th>Name</th><th>Title</th><th>Phone</th><th>Email</th><th>Order</th><th /></tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className={c.archivedAt ? "opacity-50" : undefined}>
                    <td>{c.name}</td><td>{c.title}</td><td>{c.phone ?? "—"}</td><td>{c.email ?? "—"}</td><td className="num">{c.sortOrder}</td>
                    <td className="text-end">{c.archivedAt ? <Badge>Removed</Badge> : <ConfirmAction action={archivePortalContactAction} fields={{ id: c.id }} label="Remove" confirmText={`Remove ${c.name} from the employee portal?`} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Approve a contact">
          <ActionForm action={addPortalContactAction} resetOnSuccess>
            <label className="block"><span className="label">Name *</span><input name="name" required minLength={2} maxLength={120} className="input" /></label>
            <label className="block"><span className="label">Title / department *</span><input name="title" required minLength={2} maxLength={120} className="input" /></label>
            <label className="block"><span className="label">Phone</span><input name="phone" type="tel" maxLength={40} className="input" /></label>
            <label className="block"><span className="label">Email</span><input name="email" type="email" maxLength={200} className="input" /></label>
            <label className="block"><span className="label">Display order</span><input name="sortOrder" type="number" min={0} max={999} defaultValue={0} className="input" /></label>
            <SubmitButton>Approve contact</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
