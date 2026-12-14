import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getOpportunity, STATUS_LABEL } from "@/modules/tender/tenders";
import { can } from "@/modules/platform/permissions/check";
import { formatMoney } from "@/lib/money";
import { formatInZone } from "@/lib/zoned-time";
import { Card, LinkButton, PageHeader, StatusBadge, Unavailable } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { updateOpportunityAction } from "../../actions";

export default async function OpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission("tender.read", "tender");
  const { id } = await params;
  const o = await pageData(() => getOpportunity(actor, id));
  return (
    <>
      <PageHeader tone="tender" back={{ href: "/tender/list", label: "Tenders" }} eyebrow="Project (opportunity)" title={o.projectName} actions={can(actor, "tender.edit") && <LinkButton href={`/tender/new?opportunityId=${id}`}>Add contractor invitation</LinkButton>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card title="Invitations from contractors" subtitle="Each contractor's invitation is a separate tender with its own documents and pricing." padded={false}>
          <table className="table-base">
            <thead><tr><th>Tender</th><th>Contractor</th><th>Closing</th><th>Submitted</th><th>Status</th></tr></thead>
            <tbody>
              {o.tenders.map((t) => (
                <tr key={t.id}>
                  <td><Link href={`/tender/${t.id}`} className="font-mono text-sm hover:underline">{t.code}</Link></td>
                  <td className="text-sm">{!t.clientCompanyId ? "—" : o.companies === null ? <Unavailable reason="CRM lookup off" /> : (o.companies.get(t.clientCompanyId)?.name ?? "Unknown")}</td>
                  <td className="text-sm">{formatInZone(t.closingAt, t.closingTimezone)}</td>
                  <td className="text-sm">{t.submittedPrice && t.submittedCurrency ? formatMoney(t.submittedPrice, t.submittedCurrency) : "—"}</td>
                  <td><StatusBadge status={t.status} label={STATUS_LABEL[t.status]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Project details">
          {can(actor, "tender.edit") ? (
            <ActionForm action={updateOpportunityAction} className="space-y-3">
              <input type="hidden" name="opportunityId" value={id} />
              <input type="hidden" name="version" value={o.version} />
              <label className="block"><span className="label">Project name *</span><input name="projectName" required defaultValue={o.projectName} className="input" /></label>
              <label className="block"><span className="label">Site address</span><input name="addressLine1" defaultValue={o.addressLine1 ?? ""} className="input" /></label>
              <label className="block"><span className="label">Address line 2</span><input name="addressLine2" defaultValue={o.addressLine2 ?? ""} className="input" /></label>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block"><span className="label">City</span><input name="city" defaultValue={o.city ?? ""} className="input" /></label>
                <label className="block"><span className="label">Province</span><input name="region" defaultValue={o.region ?? ""} className="input" /></label>
                <label className="block"><span className="label">Postal code</span><input name="postalCode" defaultValue={o.postalCode ?? ""} className="input" /></label>
              </div>
              <label className="block"><span className="label">Notes</span><textarea name="oppNotes" rows={3} defaultValue={o.notes ?? ""} className="input" /></label>
              <SubmitButton variant="secondary">Save</SubmitButton>
            </ActionForm>
          ) : (
            <p className="text-sm">{[o.addressLine1, o.addressLine2, o.city, o.region, o.postalCode].filter(Boolean).join(", ") || "No address recorded."}</p>
          )}
        </Card>
      </div>
    </>
  );
}
