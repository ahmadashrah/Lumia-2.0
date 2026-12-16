"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { SfyHazardStatus } from "@prisma/client";
import { withActor, type ActionResult } from "@/lib/server/action";
import { validation } from "@/lib/errors";
import { saveCategory, setCategoryArchived, createDocument, updateDocument, uploadRevision, decideRevision, setDocumentArchived } from "@/modules/safety/library";
import { createTemplate, publishTemplateVersion, setTemplateArchived, startSubmission, saveSubmission, uploadCompletedPdf, addAttachment, submitSubmission, reviewSubmission } from "@/modules/safety/forms";
import { createCourse, updateCourseSettings, publishCourseVersion, requireRetraining, setCourseArchived, assignCourse, cancelAssignment, gradeAttempt } from "@/modules/safety/training";
import { addCertification, updateCertification, verifyCertification, setCertificationArchived, addRequirement, removeRequirement, addReminderRule, removeReminderRule } from "@/modules/safety/certifications";
import { reportHazard, setHazardStatus, recordCorrectiveAction, addHazardEvidence, addHazardNote, linkHazard } from "@/modules/safety/hazards";
import { addProjectItem, uploadProjectFile, removeProjectItem, attachTenderDocument, createPackage, approvePackage, prepareSend, updateSend, approveSend, sendPackage } from "@/modules/safety/projects";
import { runAssistant, reviewRun } from "@/modules/safety/assistant";
import type { SafetyTask } from "@/modules/platform/providers/ai-safety";

type R = ActionResult | null;
const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
const n = (fd: FormData, k: string) => Number(s(fd, k) || 0);
const on = (fd: FormData, k: string) => fd.get(k) === "on" || fd.get(k) === "1";
async function files(fd: FormData, k: string) {
  const out: { bytes: Buffer; filename: string }[] = [];
  for (const f of fd.getAll(k)) if (f && typeof f !== "string" && f.size > 0) out.push({ bytes: Buffer.from(await f.arrayBuffer()), filename: f.name });
  return out;
}
async function file(fd: FormData, k: string) {
  const f = (await files(fd, k))[0];
  if (!f) throw validation("Choose a file.");
  return f;
}
const done = (path: string) => revalidatePath(path, "layout");
const S = "/safety";

// ── Library ──
export async function saveCategoryAction(_p: R, fd: FormData) {
  const r = await withActor((a) => saveCategory(a, s(fd, "id") || null, { name: s(fd, "name"), description: s(fd, "description") }), "Category saved.");
  done(S);
  return r;
}
export async function archiveCategoryAction(_p: R, fd: FormData) {
  const r = await withActor((a) => setCategoryArchived(a, s(fd, "id"), s(fd, "archive") === "1", s(fd, "reason")), "Saved.");
  done(S);
  return r;
}
const docFields = (fd: FormData) => ({
  title: s(fd, "title"), categoryId: s(fd, "categoryId"), description: s(fd, "description"), audience: (s(fd, "audience") || "ALL_STAFF") as "ALL_STAFF" | "MANAGEMENT",
  isEmergency: on(fd, "isEmergency"), language: s(fd, "language") || "en", tags: s(fd, "tags").split(",").map((t) => t.trim()).filter(Boolean),
});
export async function createDocumentAction(_p: R, fd: FormData) {
  let id = "";
  const r = await withActor(async (a) => {
    const d = await createDocument(a, { ...docFields(fd), file: await file(fd, "file"), changeSummary: s(fd, "changeSummary") });
    id = d.document.id;
    return id;
  });
  if (r.ok) redirect(`${S}/manuals/${id}`);
  return r;
}
export async function updateDocumentAction(_p: R, fd: FormData) {
  const r = await withActor((a) => updateDocument(a, s(fd, "id"), { ...docFields(fd), expectedVersion: n(fd, "expectedVersion") }), "Saved.");
  done(S);
  return r;
}
export async function uploadRevisionAction(_p: R, fd: FormData) {
  const r = await withActor(async (a) => uploadRevision(a, s(fd, "id"), { file: await file(fd, "file"), changeSummary: s(fd, "changeSummary"), materialChange: on(fd, "materialChange") }), "Revision uploaded. It needs approval by another person before it replaces the current version.");
  done(S);
  return r;
}
export async function decideRevisionAction(_p: R, fd: FormData) {
  const r = await withActor((a) => decideRevision(a, s(fd, "revisionId"), { decision: s(fd, "decision") as "APPROVE" | "REJECT", note: s(fd, "reason") || s(fd, "note") }), "Recorded.");
  done(S);
  return r;
}
export async function archiveDocumentAction(_p: R, fd: FormData) {
  const r = await withActor((a) => setDocumentArchived(a, s(fd, "id"), s(fd, "archive") === "1", s(fd, "reason")), "Saved.");
  done(S);
  return r;
}

// ── Forms ──
export async function createTemplateAction(_p: R, fd: FormData) {
  let id = "";
  const r = await withActor(async (a) => {
    const t = await createTemplate(a, { name: s(fd, "name"), description: s(fd, "description"), categoryId: s(fd, "categoryId"), kind: (s(fd, "kind") || "DIGITAL") as "DIGITAL" | "PDF", confidential: on(fd, "confidential"), requiresSignature: on(fd, "requiresSignature") });
    id = t.id;
    return id;
  });
  if (r.ok) redirect(`${S}/forms/${id}`);
  return r;
}
/** One field per line: key | label | type | required(yes/no) | options (semicolon-separated, for select). */
function parseFields(text: string) {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [key, label, type, required, options] = l.split("|").map((c) => c.trim());
    return { key, label, type: type || "text", required: /^(y|yes|true|1)$/i.test(required ?? ""), ...(options ? { options: options.split(";").map((o) => o.trim()).filter(Boolean) } : {}) };
  });
}
export async function publishTemplateAction(_p: R, fd: FormData) {
  const r = await withActor(async (a) => {
    const f = (await files(fd, "file"))[0];
    return publishTemplateVersion(a, s(fd, "id"), { fields: f ? undefined : parseFields(s(fd, "fields")), file: f, notes: s(fd, "notes") });
  }, "New template version published. Earlier completed records keep the version they were filled on.");
  done(S);
  return r;
}
export async function archiveTemplateAction(_p: R, fd: FormData) {
  const r = await withActor((a) => setTemplateArchived(a, s(fd, "id"), s(fd, "archive") === "1", s(fd, "reason")), "Saved.");
  done(S);
  return r;
}
export async function startSubmissionAction(_p: R, fd: FormData) {
  let id = "";
  const r = await withActor(async (a) => {
    const x = await startSubmission(a, s(fd, "templateId"), { projectId: s(fd, "projectId") || null, subjectUserId: s(fd, "subjectUserId") || null });
    id = x.id;
    return id;
  });
  if (r.ok) redirect(`${S}/forms/records/${id}`);
  return r;
}
function formValues(fd: FormData) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) if (k.startsWith("f:") && typeof v === "string") out[k.slice(2)] = v === "on" ? true : v;
  for (const k of s(fd, "checkboxes").split(",").filter(Boolean)) if (!(k in out)) out[k] = false;
  return out;
}
export async function saveSubmissionAction(_p: R, fd: FormData) {
  const r = await withActor((a) => saveSubmission(a, s(fd, "id"), { values: formValues(fd), expectedVersion: n(fd, "expectedVersion") }), "Draft saved.");
  done(S);
  return r;
}
export async function uploadCompletedAction(_p: R, fd: FormData) {
  const r = await withActor(async (a) => uploadCompletedPdf(a, s(fd, "id"), await file(fd, "file")), "Completed PDF attached.");
  done(S);
  return r;
}
export async function addAttachmentAction(_p: R, fd: FormData) {
  const r = await withActor(async (a) => addAttachment(a, { type: "SfyFormSubmission", id: s(fd, "id") }, { file: await file(fd, "file"), kind: s(fd, "kind") || "ATTACHMENT", note: s(fd, "note") }), "Attached.");
  done(S);
  return r;
}
export async function submitSubmissionAction(_p: R, fd: FormData) {
  const r = await withActor((a) => submitSubmission(a, s(fd, "id"), { expectedVersion: n(fd, "expectedVersion"), password: s(fd, "password") || undefined }), "Submitted and signed. The signed version is preserved.");
  done(S);
  return r;
}
export async function reviewSubmissionAction(_p: R, fd: FormData) {
  const r = await withActor((a) => reviewSubmission(a, s(fd, "id"), s(fd, "reason") || s(fd, "note")), "Review recorded.");
  done(S);
  return r;
}

// ── Training ──
export async function createCourseAction(_p: R, fd: FormData) {
  let id = "";
  const r = await withActor(async (a) => {
    const c = await createCourse(a, { title: s(fd, "title"), topic: s(fd, "topic"), renewalMonths: s(fd, "renewalMonths") });
    id = c.id;
    return id;
  });
  if (r.ok) redirect(`${S}/training/${id}`);
  return r;
}
export async function updateCourseAction(_p: R, fd: FormData) {
  const r = await withActor((a) => updateCourseSettings(a, s(fd, "id"), { title: s(fd, "title"), topic: s(fd, "topic"), renewalMonths: s(fd, "renewalMonths") }), "Saved.");
  done(S);
  return r;
}
export async function publishCourseAction(_p: R, fd: FormData) {
  const r = await withActor(async (a) => {
    let questions: unknown = [];
    const qText = s(fd, "questions").trim();
    if (qText) {
      try {
        questions = JSON.parse(qText);
      } catch {
        throw validation("The questions are not valid JSON.");
      }
    }
    const translations: Record<string, { title?: string; description?: string; instructions?: string }> = {};
    for (const lang of ["ar"]) {
      const t = { title: s(fd, `${lang}:title`), description: s(fd, `${lang}:description`), instructions: s(fd, `${lang}:instructions`) };
      if (t.title || t.description || t.instructions) translations[lang] = t;
    }
    return publishCourseVersion(a, s(fd, "id"), {
      title: s(fd, "title"), description: s(fd, "description"), instructions: s(fd, "instructions"), translations,
      readingRevisionIds: fd.getAll("reading").map(String), keepMediaFileIds: fd.getAll("keepMedia").map(String),
      questions: questions as never, passScore: s(fd, "passScore") || null, maxAttempts: s(fd, "maxAttempts") || null, changeNote: s(fd, "changeNote"), media: await files(fd, "media"),
    });
  }, "Course version published.");
  done(S);
  return r;
}
export async function retrainAction(_p: R, fd: FormData) {
  const r = await withActor((a) => requireRetraining(a, s(fd, "id"), s(fd, "reason")), "Retraining required. Earlier completions are kept on record.");
  done(S);
  return r;
}
export async function archiveCourseAction(_p: R, fd: FormData) {
  const r = await withActor((a) => setCourseArchived(a, s(fd, "id"), s(fd, "archive") === "1", s(fd, "reason")), "Saved.");
  done(S);
  return r;
}
export async function assignCourseAction(_p: R, fd: FormData) {
  const r = await withActor((a) => assignCourse(a, s(fd, "id"), { via: (s(fd, "via") || "USER") as "USER" | "ROLE" | "PROJECT", userIds: fd.getAll("userIds").map(String), role: s(fd, "role") || null, projectId: s(fd, "projectId") || null, activity: s(fd, "activity"), dueDate: s(fd, "dueDate") }), "Assigned.");
  done(S);
  return r;
}
export async function cancelAssignmentAction(_p: R, fd: FormData) {
  const r = await withActor((a) => cancelAssignment(a, s(fd, "id"), s(fd, "reason")), "Assignment cancelled.");
  done(S);
  return r;
}
export async function gradeAttemptAction(_p: R, fd: FormData) {
  const points: Record<string, number> = {};
  for (const [k, v] of fd.entries()) if (k.startsWith("p:")) points[k.slice(2)] = Number(v);
  const r = await withActor((a) => gradeAttempt(a, s(fd, "id"), { points, note: s(fd, "note") }), "Graded.");
  done(S);
  return r;
}

// ── Certifications ──
const certFields = (fd: FormData) => ({ name: s(fd, "name"), issuer: s(fd, "issuer"), number: s(fd, "number"), completedOn: s(fd, "completedOn"), expiresOn: s(fd, "expiresOn"), notes: s(fd, "notes") });
export async function addCertificationAction(_p: R, fd: FormData) {
  const r = await withActor(async (a) => addCertification(a, s(fd, "userId"), { ...certFields(fd), file: (await files(fd, "file"))[0] ?? null }), "Certification recorded (unverified until a person checks the document).");
  done(S);
  return r;
}
export async function updateCertificationAction(_p: R, fd: FormData) {
  const r = await withActor(async (a) => updateCertification(a, s(fd, "id"), { ...certFields(fd), expectedVersion: n(fd, "expectedVersion"), file: (await files(fd, "file"))[0] ?? null }), "Saved. The certification must be verified again.");
  done(S);
  return r;
}
export async function verifyCertificationAction(_p: R, fd: FormData) {
  const r = await withActor((a) => verifyCertification(a, s(fd, "id"), { decision: s(fd, "decision") as "VERIFIED" | "REJECTED", note: s(fd, "reason") || s(fd, "note"), expectedVersion: n(fd, "expectedVersion") }), "Recorded.");
  done(S);
  return r;
}
export async function archiveCertificationAction(_p: R, fd: FormData) {
  const r = await withActor((a) => setCertificationArchived(a, s(fd, "id"), s(fd, "archive") === "1", s(fd, "reason")), "Saved.");
  done(S);
  return r;
}
export async function addRequirementAction(_p: R, fd: FormData) {
  const r = await withActor((a) => addRequirement(a, { name: s(fd, "name"), role: s(fd, "role"), projectId: s(fd, "projectId"), notes: s(fd, "notes") }), "Requirement recorded.");
  done(S);
  return r;
}
export async function removeRequirementAction(_p: R, fd: FormData) {
  const r = await withActor((a) => removeRequirement(a, s(fd, "id"), s(fd, "reason")), "Removed.");
  done(S);
  return r;
}
export async function addReminderRuleAction(_p: R, fd: FormData) {
  const r = await withActor((a) => addReminderRule(a, { kind: s(fd, "kind") as "TRAINING_DUE" | "CERT_EXPIRY", daysBefore: s(fd, "daysBefore"), notifyManagers: on(fd, "notifyManagers") }), "Reminder rule added. It runs only while the CEO has the reminders automation switched on.");
  done(S);
  return r;
}
export async function removeReminderRuleAction(_p: R, fd: FormData) {
  const r = await withActor((a) => removeReminderRule(a, s(fd, "id")), "Removed.");
  done(S);
  return r;
}

// ── Hazards ──
export async function reportHazardAction(_p: R, fd: FormData) {
  let id = "";
  const r = await withActor(async (a) => {
    const h = await reportHazard(a, { projectId: s(fd, "projectId"), siteLabel: s(fd, "siteLabel"), location: s(fd, "location"), description: s(fd, "description"), activity: s(fd, "activity"), existingControls: s(fd, "existingControls"), immediateAttention: on(fd, "immediateAttention"), confidential: on(fd, "confidential"), photos: await files(fd, "photos") });
    id = h.id;
    return id;
  });
  if (r.ok) redirect(`${S}/hazards/${id}`);
  return r;
}
export async function hazardStatusAction(_p: R, fd: FormData) {
  const r = await withActor((a) => setHazardStatus(a, s(fd, "id"), { to: s(fd, "to") as SfyHazardStatus, note: s(fd, "note") || s(fd, "reason"), expectedVersion: n(fd, "expectedVersion"), responsibleUserId: s(fd, "responsibleUserId") || null, correctiveAction: s(fd, "correctiveAction") || null, targetDate: s(fd, "targetDate") || null }), "Status changed.");
  done(S);
  return r;
}
export async function correctiveActionAction(_p: R, fd: FormData) {
  const r = await withActor(async (a) => recordCorrectiveAction(a, s(fd, "id"), { note: s(fd, "note"), expectedVersion: n(fd, "expectedVersion"), evidence: await files(fd, "evidence") }), "Corrective action recorded. It now awaits verification by another person.");
  done(S);
  return r;
}
export async function hazardEvidenceAction(_p: R, fd: FormData) {
  const r = await withActor(async (a) => addHazardEvidence(a, s(fd, "id"), { note: s(fd, "note"), file: await file(fd, "file") }), "Evidence added.");
  done(S);
  return r;
}
export async function hazardNoteAction(_p: R, fd: FormData) {
  const r = await withActor((a) => addHazardNote(a, s(fd, "id"), s(fd, "note")), "Note added.");
  done(S);
  return r;
}
export async function linkHazardAction(_p: R, fd: FormData) {
  const r = await withActor((a) => linkHazard(a, s(fd, "id"), { kind: s(fd, "kind") as "HAZARD" | "FORM" | "DOCUMENT", refId: s(fd, "refId"), note: s(fd, "note") }), "Linked.");
  done(S);
  return r;
}

// ── Project safety ──
export async function addProjectItemAction(_p: R, fd: FormData) {
  const r = await withActor((a) => addProjectItem(a, s(fd, "projectId"), { kind: s(fd, "kind") as "DOCUMENT" | "FORM" | "HAZARD" | "COURSE", refId: s(fd, "refId"), note: s(fd, "note") }), "Added to the workspace.");
  done(S);
  return r;
}
export async function uploadProjectFileAction(_p: R, fd: FormData) {
  const r = await withActor(async (a) => uploadProjectFile(a, s(fd, "projectId"), { file: await file(fd, "file"), label: s(fd, "label"), note: s(fd, "note") }), "File added.");
  done(S);
  return r;
}
export async function removeProjectItemAction(_p: R, fd: FormData) {
  const r = await withActor((a) => removeProjectItem(a, s(fd, "id"), s(fd, "reason")), "Removed from the workspace (kept in history).");
  done(S);
  return r;
}
export async function attachTenderDocAction(_p: R, fd: FormData) {
  const r = await withActor((a) => attachTenderDocument(a, s(fd, "projectId"), s(fd, "versionId"), s(fd, "note")), "Tender document added.");
  done(S);
  return r;
}
export async function createPackageAction(_p: R, fd: FormData) {
  let id = "";
  const r = await withActor(async (a) => {
    const p = await createPackage(a, s(fd, "projectId"), { title: s(fd, "title"), itemIds: fd.getAll("itemIds").map(String) });
    id = p.id;
    return id;
  });
  if (r.ok) redirect(`${S}/submissions/${id}`);
  return r;
}
export async function approvePackageAction(_p: R, fd: FormData) {
  const r = await withActor((a) => approvePackage(a, s(fd, "id"), { sha256: s(fd, "sha256") }), "Package approved.");
  done(S);
  return r;
}
const sendFields = (fd: FormData) => ({ contactIds: fd.getAll("contactIds").map(String), subject: s(fd, "subject"), body: s(fd, "body"), preparation: (s(fd, "preparation") || "MANUAL") as "MANUAL" | "AI_ASSISTED" });
export async function prepareSendAction(_p: R, fd: FormData) {
  const r = await withActor((a) => prepareSend(a, s(fd, "packageId"), sendFields(fd)), "Email prepared. Review and approve it before sending.");
  done(S);
  return r;
}
export async function updateSendAction(_p: R, fd: FormData) {
  const r = await withActor((a) => updateSend(a, s(fd, "id"), { ...sendFields(fd), expectedVersion: n(fd, "expectedVersion") }), "Saved. Approve it again before sending.");
  done(S);
  return r;
}
export async function approveSendAction(_p: R, fd: FormData) {
  const r = await withActor((a) => approveSend(a, s(fd, "id"), { expectedVersion: n(fd, "expectedVersion") }), "Approved: exact package, recipients and text.");
  done(S);
  return r;
}
export async function sendPackageAction(_p: R, fd: FormData) {
  const r = await withActor((a) => sendPackage(a, s(fd, "id"), { expectedVersion: n(fd, "expectedVersion"), hash: s(fd, "hash") }), "Sent through the configured email provider.");
  done(S);
  return r;
}

// ── AI assistant ──
export async function runAssistantAction(_p: R, fd: FormData) {
  let id = "";
  const r = await withActor(async (a) => {
    const run = await runAssistant(a, { task: s(fd, "task") as SafetyTask, question: s(fd, "question"), revisionIds: fd.getAll("revisionIds").map(String) });
    id = run.id;
    return id;
  });
  if (r.ok) redirect(`${S}/assistant/${id}`);
  return r;
}
export async function reviewRunAction(_p: R, fd: FormData) {
  const r = await withActor((a) => reviewRun(a, s(fd, "id"), { outcome: s(fd, "outcome") as "ACCEPTED" | "REJECTED", note: s(fd, "reason") || s(fd, "note") }), "Review recorded.");
  done(S);
  return r;
}
