import type { Actor } from "@/modules/platform/context";
import type { getProject } from "@/modules/ops/projects";
import { Card } from "@/components/ui";

type Project = Awaited<ReturnType<typeof getProject>>;

/** Client PMs & superintendents (CRM contacts). Connected to System B in Phase 3. */
export async function ProjectContactsCard({ project }: { actor: Actor; project: Project; manage: boolean }) {
  return (
    <Card title="Client PMs & superintendents">
      <p className="text-sm text-slate-500">{project.contacts.length} linked contact(s).</p>
    </Card>
  );
}
