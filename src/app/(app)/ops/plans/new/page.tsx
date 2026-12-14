import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listProjects } from "@/modules/ops/projects";
import { addDays, todayDateOnly, toDateOnlyString } from "@/lib/dates";
import { Card, PageHeader, buttonClass } from "@/components/ui";
import { PlanEditor } from "../plan-editor";
import { planEditorData } from "../data";
import { createPlanAction } from "../../actions";

export default async function NewPlanPage({ searchParams }: { searchParams: Promise<{ projectId?: string; date?: string }> }) {
  const actor = await requirePagePermission("ops.plans.manage", "ops");
  const sp = await searchParams;
  if (!sp.projectId) {
    const projects = await pageData(() => listProjects(actor));
    return (
      <>
        <PageHeader back={{ href: "/ops/plans", label: "Daily plans" }} eyebrow="Operations" tone="ops" title="New daily plan" subtitle="Choose the project." />
        <Card>
          <form className="flex gap-2">
            <select name="projectId" required className="input">{projects.filter((p) => p.status !== "CANCELLED" && p.status !== "COMPLETED").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <button className={buttonClass("primary")}>Continue</button>
          </form>
        </Card>
      </>
    );
  }
  const data = await pageData(() => planEditorData(actor, sp.projectId!));
  return (
    <>
      <PageHeader back={{ href: "/ops/plans", label: "Daily plans" }} eyebrow={data.project.name} tone="ops" title="New daily plan" subtitle="Saving creates a draft. Employees only see the plan after you publish it." />
      <Card className="max-w-4xl">
        <PlanEditor action={createPlanAction} hidden={{ projectId: data.project.id }} people={data.people} sites={data.sites} documents={data.documents} showDate initial={{ siteId: data.sites[0]?.id ?? null, notes: null, assigneeIds: [], documentIds: [], tasks: [], planDate: sp.date ?? toDateOnlyString(addDays(todayDateOnly(), 1))! }} submitLabel="Save draft" />
      </Card>
    </>
  );
}
