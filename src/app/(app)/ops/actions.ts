"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { withActor, type ActionResult } from "@/lib/server/action";
import { clientIp } from "@/lib/server/session";
import { createProject, updateProject, setProjectStatus, upsertSite, setSiteActive, addMember, removeMember, upsertPhase, setPhaseProgress } from "@/modules/ops/projects";
import { createAssignment, cancelAssignment, updateAssignmentDetails } from "@/modules/ops/schedule";
import { createDocument, addDocumentRevision, archiveDocument, upsertPaintItem, archivePaintItem, setPhotoClientApproval, uploadPhoto } from "@/modules/ops/documents";
import { createPlan, updatePlan, publishPlan, cancelPlan, acknowledgePlan } from "@/modules/ops/plans";
import { submitReport, reviseReport } from "@/modules/ops/reports";
import { setPlanTranslation, setProjectContentTranslation } from "@/modules/ops/translations";
import { addScore, reverseScore } from "@/modules/ops/scores";
import { setProjectClient, addProjectContact, removeProjectContact, lookupCrmCompanies, lookupCrmContacts } from "@/modules/ops/contacts";
import type { OpsProjectStatus } from "@prisma/client";
import { validation } from "@/lib/errors";
import { acknowledgeScopeChange } from "@/modules/ops/handover";
import { postMessage, closeThread, setContactConsent, addPortalContact, archivePortalContact } from "@/modules/ops/messages";
import { createAnnouncement, archiveAnnouncement, setAnnouncementTranslation } from "@/modules/ops/announcements";

const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
async function fileFrom(fd: FormData, k: string) {
  const f = fd.get(k);
  if (!f || typeof f === "string" || f.size === 0) return null;
  return { bytes: Buffer.from(await f.arrayBuffer()), filename: f.name };
}

export async function createProjectAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    const p = await createProject(actor, { name: s(fd, "name"), description: s(fd, "description"), plannedStart: s(fd, "plannedStart"), plannedEnd: s(fd, "plannedEnd") });
    id = p.id;
    return p.id;
  });
  if (r.ok) redirect(`/ops/projects/${id}`);
  return r;
}

export async function updateProjectAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    await updateProject(actor, id, Number(s(fd, "version")), { name: s(fd, "name"), description: s(fd, "description"), scopeOfWork: fd.has("scopeOfWork") ? s(fd, "scopeOfWork") : undefined, contentLanguage: s(fd, "contentLanguage") || undefined, plannedStart: s(fd, "plannedStart"), plannedEnd: s(fd, "plannedEnd"), actualStart: s(fd, "actualStart"), actualEnd: s(fd, "actualEnd") });
    revalidatePath(`/ops/projects/${id}`);
    return null;
  }, "Project saved.");
}

export async function setProjectStatusAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    await setProjectStatus(actor, id, s(fd, "status") as OpsProjectStatus, s(fd, "reason") || undefined);
    revalidatePath(`/ops/projects/${id}`);
    return null;
  }, "Status updated.");
}

export async function upsertSiteAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    await upsertSite(actor, id, s(fd, "siteId") || null, {
      name: s(fd, "name"), addressLine1: s(fd, "addressLine1"), addressLine2: s(fd, "addressLine2"), city: s(fd, "city"), region: s(fd, "region"), postalCode: s(fd, "postalCode"), country: s(fd, "country") || "Canada", instructions: s(fd, "instructions"), isPrimary: fd.get("isPrimary") === "on",
    });
    revalidatePath(`/ops/projects/${id}`);
    return null;
  }, "Site saved.");
}

export async function setSiteActiveAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    await setSiteActive(actor, id, s(fd, "siteId"), s(fd, "active") === "true");
    revalidatePath(`/ops/projects/${id}`);
    return null;
  });
}

export async function addMemberAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    await addMember(actor, id, s(fd, "userId"), s(fd, "role") === "MANAGER" ? "MANAGER" : s(fd, "role") === "SUPERINTENDENT" ? "SUPERINTENDENT" : "EMPLOYEE");
    revalidatePath(`/ops/projects/${id}`);
    return null;
  }, "Team updated.");
}

export async function removeMemberAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    await removeMember(actor, id, s(fd, "memberId"));
    revalidatePath(`/ops/projects/${id}`);
    return null;
  }, "Removed from team.");
}

export async function upsertPhaseAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    await upsertPhase(actor, id, s(fd, "phaseId") || null, { name: s(fd, "name"), plannedStart: s(fd, "plannedStart"), plannedEnd: s(fd, "plannedEnd"), sortOrder: Number(s(fd, "sortOrder") || 0) });
    revalidatePath(`/ops/projects/${id}`);
    return null;
  }, "Phase saved.");
}

export async function setPhaseProgressAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    await setPhaseProgress(actor, id, s(fd, "phaseId"), Number(s(fd, "percent")), s(fd, "note"));
    revalidatePath(`/ops/projects/${id}`);
    return null;
  }, "Progress recorded.");
}

export async function createAssignmentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const r = await createAssignment(actor, { projectId: s(fd, "projectId"), siteId: s(fd, "siteId"), phaseId: s(fd, "phaseId"), userId: s(fd, "userId"), startDate: s(fd, "startDate"), endDate: s(fd, "endDate"), notes: s(fd, "notes"), workStart: s(fd, "workStart"), workEnd: s(fd, "workEnd"), overrideReason: s(fd, "overrideReason") });
    revalidatePath("/ops/schedule");
    revalidatePath(`/ops/projects/${s(fd, "projectId")}`);
    return { conflicts: r.conflicts.length };
  }, "Assignment saved.");
}

export async function cancelAssignmentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await cancelAssignment(actor, s(fd, "assignmentId"), s(fd, "reason"));
    revalidatePath("/ops/schedule");
    return null;
  }, "Assignment cancelled.");
}

export async function createDocumentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    const file = await fileFrom(fd, "file");
    if (!file) throw validation("Choose a file to upload.");
    await createDocument(actor, id, { title: s(fd, "title"), category: s(fd, "category"), siteId: s(fd, "siteId") || undefined, label: s(fd, "label") || undefined, notes: s(fd, "notes") || undefined, file });
    revalidatePath(`/ops/projects/${id}`);
    return null;
  }, "Document uploaded.");
}

export async function addRevisionAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const file = await fileFrom(fd, "file");
    if (!file) throw validation("Choose a file to upload.");
    await addDocumentRevision(actor, s(fd, "documentId"), { label: s(fd, "label"), notes: s(fd, "notes"), file });
    revalidatePath(`/ops/projects/${s(fd, "projectId")}`);
    return null;
  }, "New revision uploaded.");
}

export async function archiveDocumentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await archiveDocument(actor, s(fd, "documentId"), s(fd, "reason"));
    revalidatePath(`/ops/projects/${s(fd, "projectId")}`);
    return null;
  }, "Document archived.");
}

export async function upsertPaintAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    await upsertPaintItem(actor, id, s(fd, "itemId") || null, {
      siteId: s(fd, "siteId"), location: s(fd, "location"), surface: s(fd, "surface"), manufacturer: s(fd, "manufacturer"), product: s(fd, "product"), colourName: s(fd, "colourName"), colourCode: s(fd, "colourCode"), finish: s(fd, "finish"), coats: s(fd, "coats") as never, notes: s(fd, "notes"), sortOrder: Number(s(fd, "sortOrder") || 0),
    });
    revalidatePath(`/ops/projects/${id}`);
    return null;
  }, "Paint schedule saved.");
}

export async function archivePaintAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await archivePaintItem(actor, s(fd, "projectId"), s(fd, "itemId"));
    revalidatePath(`/ops/projects/${s(fd, "projectId")}`);
    return null;
  }, "Removed.");
}

export async function uploadPhotoAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "projectId");
    const files = fd.getAll("photos").filter((f): f is File => typeof f !== "string" && f.size > 0);
    if (!files.length) throw validation("Choose at least one photo.");
    for (const f of files) await uploadPhoto(actor, { projectId: id, siteId: s(fd, "siteId") || null, caption: s(fd, "caption"), file: { bytes: Buffer.from(await f.arrayBuffer()), filename: f.name } });
    revalidatePath(`/ops/projects/${id}`);
    return { count: files.length };
  }, "Photos uploaded.");
}

export async function photoApprovalAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setPhotoClientApproval(actor, s(fd, "photoId"), s(fd, "approved") === "true");
    revalidatePath(`/ops/projects/${s(fd, "projectId")}`);
    return null;
  });
}

function planPayload(fd: FormData) {
  const tasks = JSON.parse(s(fd, "tasks") || "[]");
  return { siteId: s(fd, "siteId"), notes: s(fd, "notes"), contentLanguage: s(fd, "contentLanguage") || undefined, assigneeIds: fd.getAll("assigneeIds").map(String), documentIds: fd.getAll("documentIds").map(String), tasks };
}

export async function createPlanAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    const plan = await createPlan(actor, s(fd, "projectId"), s(fd, "planDate"), planPayload(fd));
    id = plan.id;
    return plan.id;
  });
  if (r.ok) redirect(`/ops/plans/${id}`);
  return r;
}

export async function updatePlanAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "planId");
    await updatePlan(actor, id, Number(s(fd, "version")), planPayload(fd));
    revalidatePath(`/ops/plans/${id}`);
    return null;
  }, "Plan saved (not yet published).");
}

export async function publishPlanAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "planId");
    const r = await publishPlan(actor, id, s(fd, "changeNote") || s(fd, "reason"));
    revalidatePath(`/ops/plans/${id}`);
    return r;
  }, "Plan published. Assigned employees must acknowledge it.");
}

export async function cancelPlanAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "planId");
    await cancelPlan(actor, id, s(fd, "reason"));
    revalidatePath(`/ops/plans/${id}`);
    return null;
  }, "Plan cancelled.");
}

export async function acknowledgePlanAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const h = await headers();
    await acknowledgePlan(actor, s(fd, "planId"), Number(s(fd, "version")), { ip: await clientIp(), userAgent: h.get("user-agent") });
    revalidatePath("/field");
    revalidatePath(`/field/plan/${s(fd, "planId")}`);
    return null;
  }, "Acknowledged.");
}

/** Called by the device-side report queue. Idempotent by clientSubmissionId. */
export async function submitReportAction(payload: {
  clientSubmissionId: string; projectId: string; siteId?: string; planId?: string; reportDate: string; language: string; workCompleted: string; workRemaining?: string; problems?: string; materialsNeeded?: string; notes?: string;
}): Promise<ActionResult<{ reportId: string; submittedAt: string; duplicate: boolean }>> {
  return withActor(async (actor) => {
    const r = await submitReport(actor, payload);
    revalidatePath("/field");
    return { reportId: r.report.id, submittedAt: r.report.submittedAt.toISOString(), duplicate: r.duplicate };
  });
}

export async function reviseReportAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await reviseReport(actor, s(fd, "reportId"), { workCompleted: s(fd, "workCompleted"), workRemaining: s(fd, "workRemaining"), problems: s(fd, "problems"), materialsNeeded: s(fd, "materialsNeeded"), notes: s(fd, "notes"), language: s(fd, "language"), reason: s(fd, "reason") });
    revalidatePath(`/field/reports/${s(fd, "reportId")}`);
    return null;
  }, "Revision saved. The original is preserved.");
}

export async function addScoreAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await addScore(actor, { userId: s(fd, "userId"), points: Number(s(fd, "points")), reason: s(fd, "reason"), projectId: s(fd, "projectId") || undefined, evidence: await fileFrom(fd, "evidence") });
    revalidatePath("/ops/scores");
    return null;
  }, "Points recorded.");
}

export async function reverseScoreAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await reverseScore(actor, s(fd, "entryId"), s(fd, "reason"));
    revalidatePath("/ops/scores");
    return null;
  }, "Entry reversed.");
}

// ── A ↔ B: client company and client PMs/superintendents (CRM records, read through the CRM interface) ──
export async function setProjectClientAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setProjectClient(actor, s(fd, "projectId"), s(fd, "companyId") || null);
    revalidatePath(`/ops/projects/${s(fd, "projectId")}`);
    return null;
  }, "Client saved.");
}

export async function addProjectContactAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    if (!s(fd, "crmContactId")) throw validation("Choose a contact.");
    await addProjectContact(actor, s(fd, "projectId"), { crmContactId: s(fd, "crmContactId"), role: s(fd, "role") as "PROJECT_MANAGER", overrideReason: s(fd, "overrideReason") });
    revalidatePath(`/ops/projects/${s(fd, "projectId")}`);
    return null;
  }, "Contact linked.");
}

export async function removeProjectContactAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await removeProjectContact(actor, s(fd, "projectId"), s(fd, "linkId"));
    revalidatePath(`/ops/projects/${s(fd, "projectId")}`);
    return null;
  });
}

export async function opsCompanyLookupAction(q: string) {
  return withActor(async (actor) => (await lookupCrmCompanies(actor, q)).map((c) => ({ id: c.id, label: c.name, sub: c.address })));
}

export async function opsContactLookupAction(q: string) {
  return withActor(async (actor) => (await lookupCrmContacts(actor, q)).map((c) => ({ id: c.id, label: c.name, sub: [c.position, c.companyName].filter(Boolean).join(" · ") })));
}

export async function acknowledgeScopeChangeAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await acknowledgeScopeChange(actor, String(fd.get("id") ?? ""));
    revalidatePath(`/ops/projects/${String(fd.get("projectId") ?? "")}`);
    return null;
  }, "Scope change acknowledged.");
}

// --- Employee portal content (OPS amendment V2.1) ---

export async function updateAssignmentDetailsAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await updateAssignmentDetails(actor, s(fd, "assignmentId"), { workStart: s(fd, "workStart"), workEnd: s(fd, "workEnd"), notes: s(fd, "notes"), changeNote: s(fd, "changeNote") });
    revalidatePath("/ops/schedule");
  }, "Assignment updated. The employee sees it marked as changed.");
}

export async function setProjectTranslationAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const kind = s(fd, "kind") === "SITE_INSTRUCTIONS" ? "SITE_INSTRUCTIONS" : "PROJECT_SCOPE";
    await setProjectContentTranslation(actor, kind, s(fd, "entityId"), { language: s(fd, "language"), text: s(fd, "text") });
    revalidatePath(`/ops/projects/${s(fd, "projectId")}`);
  }, "Translation saved.");
}

export async function setPlanTranslationAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "planId");
    const n = Number(s(fd, "taskCount")) || 0;
    const tasks = Array.from({ length: n }, (_, i) => ({ description: s(fd, `task.${i}.description`), workArea: s(fd, `task.${i}.workArea`), expectedOutcome: s(fd, `task.${i}.expectedOutcome`) }));
    await setPlanTranslation(actor, id, { language: s(fd, "language"), notes: s(fd, "notes"), tasks });
    revalidatePath(`/ops/plans/${id}`);
  }, "Translation saved. Publish the plan so employees see it.");
}

// ── Employee portal: messages, announcements, contacts (staff side) ──
export async function staffReplyAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await postMessage(actor, s(fd, "threadId"), s(fd, "body"));
    revalidatePath(`/ops/messages/${s(fd, "threadId")}`);
    return null;
  }, "Reply sent.");
}

export async function closeThreadAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await closeThread(actor, s(fd, "threadId"));
    revalidatePath(`/ops/messages/${s(fd, "threadId")}`);
    return null;
  }, "Conversation closed.");
}

export async function createAnnouncementAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await createAnnouncement(actor, { projectId: s(fd, "projectId"), title: s(fd, "title"), body: s(fd, "body"), language: s(fd, "language"), important: fd.get("important") === "on", expiresAt: s(fd, "expiresAt") });
    revalidatePath("/ops/announcements");
    return null;
  }, "Announcement published.");
}

export async function archiveAnnouncementAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await archiveAnnouncement(actor, s(fd, "id"));
    revalidatePath("/ops/announcements");
    return null;
  }, "Announcement removed from the portal.");
}

export async function setAnnouncementTranslationAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setAnnouncementTranslation(actor, s(fd, "id"), { language: s(fd, "language"), title: s(fd, "title"), body: s(fd, "body") });
    revalidatePath("/ops/announcements");
    return null;
  }, "Translation saved.");
}

export async function addPortalContactAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await addPortalContact(actor, { name: s(fd, "name"), title: s(fd, "title"), phone: s(fd, "phone"), email: s(fd, "email"), sortOrder: Number(s(fd, "sortOrder") || 0) });
    revalidatePath("/ops/portal-contacts");
    return null;
  }, "Contact approved for the employee portal.");
}

export async function archivePortalContactAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await archivePortalContact(actor, s(fd, "id"));
    revalidatePath("/ops/portal-contacts");
    return null;
  }, "Contact removed from the employee portal.");
}

/** Self (or CEO for another user): show my phone number to field employees. */
export async function setContactConsentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const userId = s(fd, "userId") || actor.userId!;
    await setContactConsent(actor, userId, fd.get("sharePhone") === "on");
    revalidatePath("/account");
    revalidatePath(`/admin/users/${userId}`);
    return null;
  }, "Saved.");
}
