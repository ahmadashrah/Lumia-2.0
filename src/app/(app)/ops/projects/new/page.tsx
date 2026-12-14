import { requirePagePermission } from "@/lib/server/guards";
import { Card, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { createProjectAction } from "../../actions";

export default async function NewProjectPage() {
  await requirePagePermission("ops.projects.manage", "ops");
  return (
    <>
      <PageHeader back={{ href: "/ops/projects", label: "Projects" }} eyebrow="Operations" tone="ops" title="New project" subtitle="Awarded tenders create projects automatically through the handover. Use this for work that did not come through a tender." />
      <Card className="max-w-2xl">
        <ActionForm action={createProjectAction}>
          <label className="block"><span className="label">Project name *</span><input name="name" required minLength={2} className="input" /></label>
          <label className="block"><span className="label">Description / scope</span><textarea name="description" rows={4} className="input" /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className="label">Planned start</span><input type="date" name="plannedStart" className="input" /></label>
            <label className="block"><span className="label">Planned end</span><input type="date" name="plannedEnd" className="input" /></label>
          </div>
          <p className="text-xs text-slate-500">The project starts in <b>Pending Setup</b>. Add sites, team, phases and documents next.</p>
          <SubmitButton>Create project</SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
