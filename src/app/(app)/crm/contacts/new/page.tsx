import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getCompany } from "@/modules/crm/companies";
import { Card, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { DuplicateOverride } from "@/components/client/crm-editors";
import { Picker } from "@/components/client/picker";
import { createContactAction, crmCompanyLookupAction } from "../../actions";
import { ContactFields } from "../../contact-form";

export const metadata = { title: "New contact" };

export default async function NewContactPage({ searchParams }: { searchParams: Promise<{ companyId?: string }> }) {
  const actor = await requirePagePermission("crm.edit", "crm");
  const { companyId } = await searchParams;
  const company = companyId ? await pageData(() => getCompany(actor, companyId)) : null;
  return (
    <>
      <PageHeader back={{ href: company ? `/crm/companies/${company.id}` : "/crm/contacts", label: company ? company.legalName : "Contacts" }} eyebrow="CRM" tone="crm" title="New contact" subtitle="LUMIA checks for existing contacts with the same email, phone or name before saving." />
      <Card className="max-w-3xl">
        <ActionForm action={createContactAction}>
          <label className="block"><span className="label">Employer</span>
            <Picker name="companyId" lookup={crmCompanyLookupAction} initial={company ? { id: company.id, label: company.legalName } : null} placeholder="Search companies (optional)" />
          </label>
          <ContactFields />
          <DuplicateOverride what="person" />
          <SubmitButton>Create contact</SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
