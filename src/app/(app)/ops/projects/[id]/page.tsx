import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getProject, projectProgress, incompletePhases } from "@/modules/ops/projects";
import { MANAGEMENT_PERMS } from "@/modules/ops/access";
import { can } from "@/modules/platform/permissions/check";
import { PageHeader, StatusBadge, Tabs, Badge, LinkButton } from "@/components/ui";
import { ProgressBar } from "@/components/progress";
import { OverviewTab } from "./overview-tab";
import { PhasesTab } from "./phases-tab";
import { DocumentsTab } from "./documents-tab";
import { PaintTab } from "./paint-tab";
import { PhotosTab } from "./photos-tab";
import { ActivityTab } from "./activity-tab";

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const actor = await requirePagePermission(MANAGEMENT_PERMS, "ops");
  const { id } = await params;
  const { tab = "overview" } = await searchParams;
  const project = await pageData(() => getProject(actor, id));
  const manage = can(actor, "ops.projects.manage");
  const base = `/ops/projects/${id}`;
  const inc = incompletePhases(project.phases).length;
  return (
    <>
      <PageHeader
        back={{ href: "/ops/projects", label: "Projects" }}
        eyebrow={<span className="font-mono">{project.companyReference ?? "No company reference yet"} · {project.code}</span>}
        tone="ops"
        title={project.name}
        actions={
          <>
            <StatusBadge status={project.status} />
            {inc > 0 && <Badge tone="amber">{inc} overdue phase{inc > 1 ? "s" : ""}</Badge>}
            <div className="w-40"><ProgressBar value={projectProgress(project.phases)} /></div>
            {can(actor, "ops.client_reports.prepare") && <LinkButton href={`/ops/client-reports/new?projectId=${project.id}`} variant="secondary" size="sm">Client report</LinkButton>}
          </>
        }
      />
      <Tabs
        active={tab}
        tabs={[
          { key: "overview", label: "Overview", href: base },
          { key: "phases", label: "Phases", href: `${base}?tab=phases`, count: project.phases.length },
          { key: "documents", label: "Drawings & documents", href: `${base}?tab=documents` },
          { key: "paint", label: "Paint schedule", href: `${base}?tab=paint` },
          { key: "photos", label: "Photos", href: `${base}?tab=photos` },
          { key: "activity", label: "Plans & reports", href: `${base}?tab=activity` },
        ]}
      />
      {tab === "overview" && <OverviewTab actor={actor} project={project} manage={manage} />}
      {tab === "phases" && <PhasesTab project={project} manage={manage} />}
      {tab === "documents" && <DocumentsTab actor={actor} project={project} manage={manage} />}
      {tab === "paint" && <PaintTab actor={actor} project={project} manage={manage} />}
      {tab === "photos" && <PhotosTab actor={actor} project={project} manage={manage} />}
      {tab === "activity" && <ActivityTab actor={actor} project={project} />}
    </>
  );
}
