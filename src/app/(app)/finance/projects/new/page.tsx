import { requirePagePermission } from "@/lib/server/guards";
import { Card, Notice, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { createProjectAction } from "../../actions";
import { ProjectFields } from "../project-fields";

export const metadata = { title: "New financial project" };

export default async function NewFinProject() {
  await requirePagePermission("finance.edit", "finance");
  return (
    <>
      <PageHeader tone="finance" title="New financial project" back={{ href: "/finance/projects", label: "Financial projects" }} />
      <div className="max-w-3xl space-y-4">
        <Notice tone="info">Awarded projects normally arrive from Tender & Estimating through the award handover. Use this form for projects set up manually by Finance. Enter the contract value exactly as awarded; LUMIA does not assume a currency.</Notice>
        <Card>
          <ActionForm action={createProjectAction} className="space-y-4">
            <ProjectFields />
            <SubmitButton>Create</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
