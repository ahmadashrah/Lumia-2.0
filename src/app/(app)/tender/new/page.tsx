import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { estimatorOptions, getOpportunity } from "@/modules/tender/tenders";
import { isSwitchOn } from "@/modules/platform/switches/service";
import { Card, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { Picker } from "@/components/client/picker";
import { createTenderAction, opportunityLookupAction } from "../actions";
import { TenderFields } from "../tender-form";

export const metadata = { title: "New tender" };

export default async function NewTender({ searchParams }: { searchParams: Promise<{ opportunityId?: string }> }) {
  const actor = await requirePagePermission("tender.edit", "tender");
  const { opportunityId } = await searchParams;
  const [estimators, opp, crmOn] = await Promise.all([
    pageData(() => estimatorOptions(actor)),
    opportunityId ? pageData(() => getOpportunity(actor, opportunityId)) : Promise.resolve(null),
    (async () => (await isSwitchOn("module.crm")) && (await isSwitchOn("integration.b_c.client_lookup")))(),
  ]);
  return (
    <>
      <PageHeader tone="tender" title="New tender" subtitle="Record an invitation to bid. When several contractors invite us to the same project, record one tender per contractor on the same project." back={{ href: "/tender", label: "Tenders" }} />
      <ActionForm action={createTenderAction} className="max-w-4xl space-y-6">
        <Card title="Project (opportunity)">
          <div className="space-y-3">
            <div><span className="label">Existing project — choose this when another contractor already invited us</span><Picker name="opportunityId" lookup={opportunityLookupAction} initial={opp ? { id: opp.id, label: opp.projectName, sub: opp.city } : null} placeholder="Search projects…" /></div>
            <p className="text-xs text-slate-500">…or describe a new project (ignored when an existing project is chosen):</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block sm:col-span-2"><span className="label">Project name</span><input name="projectName" className="input" /></label>
              <label className="block sm:col-span-2"><span className="label">Site address</span><input name="addressLine1" className="input" /></label>
              <label className="block"><span className="label">Address line 2</span><input name="addressLine2" className="input" /></label>
              <label className="block"><span className="label">City</span><input name="city" className="input" /></label>
              <label className="block"><span className="label">Province / state</span><input name="region" className="input" /></label>
              <label className="block"><span className="label">Postal code</span><input name="postalCode" className="input" /></label>
            </div>
            <label className="block"><span className="label">If LUMIA warns that the project may already exist: reason it is a different project</span><input name="opportunityOverrideReason" className="input" /></label>
          </div>
        </Card>
        <Card title="Invitation">
          <div className="space-y-4">
            <TenderFields estimators={estimators} crmAvailable={crmOn} />
            <label className="block"><span className="label">If this contractor already invited us to this project: reason for a second invitation</span><input name="duplicateOverrideReason" className="input" /></label>
          </div>
        </Card>
        <SubmitButton>Create tender</SubmitButton>
      </ActionForm>
    </>
  );
}
