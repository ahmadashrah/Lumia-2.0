import { requirePagePermission } from "@/lib/server/guards";
import { Card, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { DuplicateOverride } from "@/components/client/crm-editors";
import { createCompanyAction } from "../../actions";
import { AddressFields, CompanyFields } from "../../company-form";

export const metadata = { title: "New company" };

export default async function NewCompanyPage() {
  await requirePagePermission("crm.edit", "crm");
  return (
    <>
      <PageHeader back={{ href: "/crm/companies", label: "Companies" }} eyebrow="CRM" tone="crm" title="New company" subtitle="LUMIA checks for existing companies with the same name, phone or email domain before saving." />
      <Card className="max-w-3xl">
        <ActionForm action={createCompanyAction}>
          <CompanyFields />
          <div><p className="label">Office address</p><AddressFields /></div>
          <DuplicateOverride what="company" />
          <SubmitButton>Create company</SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
