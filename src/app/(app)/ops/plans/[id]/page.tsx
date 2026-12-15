import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getPlan, type PlanSnapshot } from "@/modules/ops/plans";
import { can } from "@/modules/platform/permissions/check";
import { Card, PageHeader, StatusBadge, Badge, Notice, fmtDate, fmtDateTime } from "@/components/ui";
import { ConfirmAction } from "@/components/client/action-form";
import { PlanEditor } from "../plan-editor";
import { PlanTranslationsCard } from "../../translation-cards";
import { planEditorData } from "../data";
import { updatePlanAction, publishPlanAction, cancelPlanAction } from "../../actions";
import { PlanView } from "@/components/plan-view";

export default async function PlanPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission(["ops.plans.manage", "ops.reports.read"], "ops");
  const { id } = await params;
  const { plan, current, missingAcks, users } = await pageData(() => getPlan(actor, id));
  const manage = can(actor, "ops.plans.manage") && plan.status !== "CANCELLED";
  const editor = manage ? await planEditorData(actor, plan.projectId) : null;
  const name = (uid: string) => users.find((u) => u.id === uid)?.name ?? "Unknown";
  const acksCurrent = plan.acks.filter((a) => a.version === plan.publishedVersion);
  return (
    <>
      <PageHeader
        back={{ href: "/ops/plans", label: "Daily plans" }}
        eyebrow={`${plan.project.name} · ${plan.project.code}`}
        tone="ops"
        title={`Daily plan — ${fmtDate(plan.planDate, { dateStyle: "full" }, "UTC")}`}
        actions={
          <>
            <StatusBadge status={plan.status} />
            {plan.publishedVersion > 0 && <Badge tone="blue">Published v{plan.publishedVersion}</Badge>}
            {plan.status === "PUBLISHED" && plan.hasUnpublishedChanges && <Badge tone="amber">Unpublished changes</Badge>}
            {manage && (plan.status === "DRAFT" || plan.hasUnpublishedChanges) && (
              <ConfirmAction action={publishPlanAction} fields={{ planId: plan.id }} variant="success" size="md" label={plan.publishedVersion ? `Publish revision v${plan.publishedVersion + 1}` : "Publish to crew"} requireReason={plan.publishedVersion > 0} reasonLabel="What changed in this revision?" confirmText={plan.publishedVersion ? "Publishing a revision requires every assigned employee to acknowledge the plan again." : "Assigned employees will see this plan and must acknowledge it."} />
            )}
            {manage && <ConfirmAction action={cancelPlanAction} fields={{ planId: plan.id }} label="Cancel plan" variant="danger" requireReason confirmText="Cancelled plans are hidden from employees but kept on record." />}
          </>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          {current ? (
            <Card title={`What the crew sees — version ${plan.publishedVersion}`}><PlanView snapshot={current} /></Card>
          ) : (
            <Notice>This plan has not been published yet. Employees cannot see drafts.</Notice>
          )}
          {editor && (
            <Card title={plan.status === "PUBLISHED" ? "Edit plan (changes stay private until you publish a revision)" : "Edit draft"}>
              <PlanEditor
                action={updatePlanAction}
                hidden={{ planId: plan.id, version: String(plan.version) }}
                people={editor.people}
                sites={editor.sites}
                documents={editor.documents}
                initial={{ siteId: plan.siteId, notes: plan.notes, contentLanguage: plan.contentLanguage, assigneeIds: plan.assignees.map((a) => a.userId), documentIds: plan.documents.map((d) => d.opsDocumentId), tasks: plan.tasks.map((t) => ({ description: t.description, workArea: t.workArea ?? "", priority: t.priority, expectedOutcome: t.expectedOutcome ?? "", assigneeIds: t.assigneeIds })) }}
                submitLabel="Save changes"
              />
            </Card>
          )}
          {editor && plan.tasks.length > 0 && <PlanTranslationsCard plan={plan} />}
        </div>
        <div className="space-y-6">
          {plan.status === "PUBLISHED" && (
            <Card title={`Acknowledgements — v${plan.publishedVersion}`}>
              {missingAcks.length > 0 ? (
                <div className="mb-3"><p className="mb-1 text-xs font-semibold text-amber-700 uppercase">Missing ({missingAcks.length})</p>{missingAcks.map((m) => <Badge key={m.id} tone="amber" className="me-1 mb-1">{m.name}</Badge>)}</div>
              ) : <Notice tone="success">All assigned employees have acknowledged this version.</Notice>}
              <ul className="mt-3 space-y-1 text-sm">
                {acksCurrent.map((a) => <li key={a.id}>✓ {name(a.userId)} <span className="text-xs text-slate-500">— {fmtDateTime(a.acknowledgedAt)}</span></li>)}
              </ul>
            </Card>
          )}
          <Card title="Version history">
            {plan.versions.length === 0 ? <p className="text-sm text-slate-500">Never published.</p> : (
              <ul className="space-y-3 text-sm">
                {plan.versions.map((v) => {
                  const snap = v.snapshot as unknown as PlanSnapshot;
                  const vAcks = plan.acks.filter((a) => a.version === v.version);
                  return (
                    <li key={v.id}>
                      <span className="font-medium">v{v.version}</span> — {fmtDateTime(v.publishedAt)} by {name(v.publishedById)}
                      {v.changeNote && <p className="text-xs text-slate-600 italic">“{v.changeNote}”</p>}
                      <p className="text-xs text-slate-500">{snap.tasks.length} tasks · {vAcks.length}/{snap.assignees.length} acknowledged</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
