import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PDFDocument } from "pdf-lib";
import { db } from "@/lib/db";
import { createProject, addMember } from "@/modules/ops/projects";
import { setProjectClient, addProjectContact } from "@/modules/ops/contacts";
import { createCompany } from "@/modules/crm/companies";
import { createContact } from "@/modules/crm/contacts";
import { saveProvider, setProviderActive } from "@/modules/platform/providers/service";
import { readFileBytes } from "@/modules/platform/files/service";
import { runWorkerCycle } from "@/modules/integration/worker";
import { saveCategory, createDocument, uploadRevision, decideRevision, listCurrentApproved, setDocumentArchived, canAccessLibraryFile, getDocument } from "@/modules/safety/library";
import { createTemplate, publishTemplateVersion, startSubmission, saveSubmission, submitSubmission, getSubmission, listSubmissions } from "@/modules/safety/forms";
import { createCourse, publishCourseVersion, assignCourse, myTraining, submitAttempt, gradeAttempt, completeCourse, requireRetraining, getCourseForLearner, procedureChanges, trainingMatrix } from "@/modules/safety/training";
import { addCertification, verifyCertification, addRequirement, certificationRegister, addReminderRule, runSafetyReminders, myNotices } from "@/modules/safety/certifications";
import { reportHazard, setHazardStatus, recordCorrectiveAction, linkHazard, listHazards, possibleRecurrences, getHazard } from "@/modules/safety/hazards";
import { addProjectItem, uploadProjectFile, createPackage, approvePackage, prepareSend, approveSend, sendPackage, projectWorkspace, candidateRecipients, getPackage } from "@/modules/safety/projects";
import { runAssistant, reviewRun, validateCitations } from "@/modules/safety/assistant";
import { canAccessSafetyFile, runAwardSafetyHandover, AUTOMATED_HANDOVERS } from "@/modules/safety/interface";
import { SAFETY_SYSTEM_PROMPT } from "@/modules/platform/providers/ai-safety";
import { ceo, makeUser, resetSwitches, setSwitchRaw, TEST_PASSWORD, uid } from "./helpers";

const txt = (s: string) => Buffer.from(s, "utf8");
async function realPdf() {
  const d = await PDFDocument.create();
  d.addPage([612, 792]);
  return Buffer.from(await d.save());
}

describe("Safety Hub amendment", () => {
  const tag = uid();
  let boss: Awaited<ReturnType<typeof ceo>>;
  let lib: Awaited<ReturnType<typeof makeUser>>; // library + forms manager
  let lib2: Awaited<ReturnType<typeof makeUser>>; // second approver
  let trainer: Awaited<ReturnType<typeof makeUser>>;
  let haz: Awaited<ReturnType<typeof makeUser>>;
  let proj: Awaited<ReturnType<typeof makeUser>>;
  let reader: Awaited<ReturnType<typeof makeUser>>;
  let worker: Awaited<ReturnType<typeof makeUser>>;
  let worker2: Awaited<ReturnType<typeof makeUser>>;
  let outsider: Awaited<ReturnType<typeof makeUser>>;
  let projectId: string;
  let otherProjectId: string;
  let categoryId: string;
  let manualId: string;
  let manualRev1: string;
  let manualRev2: string;
  let courseId: string;
  let contactId: string;
  let strangerId: string;

  beforeAll(async () => {
    await resetSwitches();
    boss = await ceo();
    lib = await makeUser("MANAGER", ["safety.read", "safety.library.manage", "safety.forms.manage"]);
    lib2 = await makeUser("MANAGER", ["safety.read", "safety.library.manage"]);
    trainer = await makeUser("MANAGER", ["safety.read", "safety.training.manage", "safety.certifications.manage", "ops.access"]);
    haz = await makeUser("MANAGER", ["safety.read", "safety.hazards.manage", "ops.access"]);
    proj = await makeUser("MANAGER", ["safety.read", "safety.projects.manage", "safety.external.send", "safety.ai.use", "ops.access"]);
    reader = await makeUser("ESTIMATOR", ["safety.read"]);
    worker = await makeUser("FIELD", ["ops.field.use"]);
    worker2 = await makeUser("FIELD", ["ops.field.use"]);
    outsider = await makeUser("FIELD", ["ops.access"]);
    projectId = (await createProject(boss.actor, { name: `Safety tower ${tag}` })).id;
    otherProjectId = (await createProject(boss.actor, { name: `Other site ${tag}` })).id;
    await addMember(boss.actor, projectId, worker.user.id, "EMPLOYEE");
    await addMember(boss.actor, projectId, haz.user.id, "MANAGER");
    await addMember(boss.actor, projectId, trainer.user.id, "MANAGER");
    await addMember(boss.actor, projectId, proj.user.id, "MANAGER");
    await addMember(boss.actor, otherProjectId, worker2.user.id, "EMPLOYEE");
    const company = await createCompany(boss.actor, { legalName: `Safety GC ${tag}` });
    const other = await createCompany(boss.actor, { legalName: `Unrelated Co ${tag}` });
    contactId = (await createContact(boss.actor, { firstName: "Sam", lastName: `Super${tag}`, companyId: company.id, roles: ["SUPERINTENDENT"], channels: [{ kind: "EMAIL", value: `super.${tag}@gc.example` }] })).id;
    strangerId = (await createContact(boss.actor, { firstName: "Alex", lastName: `Stranger${tag}`, companyId: other.id, roles: ["PROJECT_MANAGER"], channels: [{ kind: "EMAIL", value: `alex.${tag}@other.example` }] })).id;
    await setProjectClient(boss.actor, projectId, company.id);
    await addProjectContact(boss.actor, projectId, { crmContactId: contactId, role: "SUPERINTENDENT" });
    const e = await saveProvider(boss.actor, null, { name: `Sandbox email ${tag}`, kind: "SANDBOX_EMAIL", config: { simulate: "SENT" } });
    await setProviderActive(boss.actor, e.id, true);
    const a = await saveProvider(boss.actor, null, { name: `Sandbox AI ${tag}`, kind: "SANDBOX_AI", config: { simulate: "ECHO" } });
    await setProviderActive(boss.actor, a.id, true);
  });
  afterAll(async () => {
    await resetSwitches();
  });

  it("switch defaults: Safety Hub and OPS project connection ON; CRM, tender, email, AI and automations OFF", async () => {
    const keys = ["module.safety", "integration.safety.ops_projects", "integration.safety.crm_contacts", "integration.safety.tender_documents", "integration.safety.external_email", "ai.safety.assistant", "automation.safety.reminders", "automation.safety.award_handover"];
    const rows = await db.systemSwitch.findMany({ where: { key: { in: keys } } });
    expect(Object.fromEntries(rows.map((r) => [r.key, r.enabled]))).toEqual({
      "module.safety": true, "integration.safety.ops_projects": true, "integration.safety.crm_contacts": false, "integration.safety.tender_documents": false,
      "integration.safety.external_email": false, "ai.safety.assistant": false, "automation.safety.reminders": false, "automation.safety.award_handover": false,
    });
  });

  // ── Phase 1: library and forms ──

  it("library: revisions need approval by someone other than the uploader; approval supersedes the outdated manual", async () => {
    categoryId = (await saveCategory(lib.actor, null, { name: `Fall protection ${tag}` })).id;
    await expect(saveCategory(reader.actor, null, { name: `Nope ${tag}` })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const d = await createDocument(lib.actor, { title: `Ladder SWP ${tag}`, categoryId, file: { bytes: txt(`Ladder safe work procedure ${tag}\nInspect the ladder before every use.\nMaintain three points of contact.`), filename: "ladder.txt" } });
    manualId = d.document.id;
    const doc = await getDocument(lib.actor, manualId);
    manualRev1 = doc.revisions[0]!.id;
    await expect(decideRevision(lib.actor, manualRev1, { decision: "APPROVE" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await decideRevision(lib2.actor, manualRev1, { decision: "APPROVE" });
    // Not visible to employees until approved; now visible.
    expect((await listCurrentApproved(worker.actor)).some((x) => x.id === manualId)).toBe(true);
    // Revised procedure.
    await expect(uploadRevision(lib.actor, manualId, { file: { bytes: txt("v2"), filename: "ladder.txt" } })).rejects.toMatchObject({ code: "VALIDATION" });
    const r2 = await uploadRevision(lib.actor, manualId, { file: { bytes: txt(`Ladder safe work procedure ${tag} rev 2\nInspect the ladder before every use.\nMaintain three points of contact.\nSecure the ladder at the top.`), filename: "ladder.txt" }, changeSummary: "Added securing requirement", materialChange: true });
    manualRev2 = r2.id;
    // The employee still sees revision 1 until revision 2 is approved.
    expect((await listCurrentApproved(worker.actor)).find((x) => x.id === manualId)!.current.id).toBe(manualRev1);
    await decideRevision(lib2.actor, manualRev2, { decision: "APPROVE" });
    const after = await getDocument(lib.actor, manualId);
    expect(after.revisions.find((r) => r.id === manualRev1)!.status).toBe("SUPERSEDED");
    expect((await listCurrentApproved(worker.actor)).find((x) => x.id === manualId)!.current.id).toBe(manualRev2);
    // Revision content is immutable in the database.
    await expect(db.sfyDocumentRevision.update({ where: { id: manualRev1 }, data: { sha256: "tampered" } })).rejects.toThrow();
    // Employees cannot open the outdated revision's file; staff can.
    const old = await db.sfyDocumentRevision.findUniqueOrThrow({ where: { id: manualRev1 } });
    expect(await canAccessLibraryFile(worker.actor, old.fileId)).toBe(false);
    expect(await canAccessLibraryFile(reader.actor, old.fileId)).toBe(true);
  });

  it("emergency access: approved procedures stay readable with the Safety Hub switched off", async () => {
    await setSwitchRaw("module.safety", false);
    try {
      expect((await listCurrentApproved(worker.actor)).some((x) => x.id === manualId)).toBe(true);
      await expect(createDocument(lib.actor, { title: `Blocked ${tag}`, categoryId, file: { bytes: txt("x"), filename: "x.txt" } })).rejects.toMatchObject({ code: "MODULE_DISABLED" });
    } finally {
      await setSwitchRaw("module.safety", true);
    }
  });

  it("forms: a digital form is signed only by its author with their password; the signed record is preserved and checked", async () => {
    const t = await createTemplate(lib.actor, { name: `FLRA ${tag}`, kind: "DIGITAL" });
    await publishTemplateVersion(lib.actor, t.id, { fields: [{ key: "task", label: "Task", type: "text", required: true }, { key: "ppe", label: "PPE checked", type: "checkbox", required: true }] });
    const s = await startSubmission(worker.actor, t.id, { projectId });
    await expect(startSubmission(worker2.actor, t.id, { projectId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const saved = await saveSubmission(worker.actor, s.id, { values: { task: "Spray level 3", ppe: true }, expectedVersion: s.version });
    // Unauthorized signature: another user cannot submit, and a wrong password is refused.
    await expect(submitSubmission(worker2.actor, s.id, { expectedVersion: saved.version, password: TEST_PASSWORD })).rejects.toBeTruthy();
    await expect(submitSubmission(worker.actor, s.id, { expectedVersion: saved.version, password: "wrong-password" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await submitSubmission(worker.actor, s.id, { expectedVersion: saved.version, password: TEST_PASSWORD });
    const got = await getSubmission(lib.actor, s.id);
    expect(got.status).toBe("SUBMITTED");
    expect(got.intact).toBe(true);
    await expect(saveSubmission(worker.actor, s.id, { values: { task: "changed" }, expectedVersion: got.version })).rejects.toBeTruthy();
    const sig = await db.sfySignature.findFirstOrThrow({ where: { subjectId: s.id } });
    await expect(db.sfySignature.update({ where: { id: sig.id }, data: { statement: "forged" } })).rejects.toThrow();
    await expect(db.sfySignature.delete({ where: { id: sig.id } })).rejects.toThrow();
  });

  it("forms: confidential incident records are hidden without the confidential permission", async () => {
    const t = await createTemplate(lib.actor, { name: `Incident ${tag}`, kind: "DIGITAL", confidential: true, requiresSignature: false });
    await publishTemplateVersion(lib.actor, t.id, { fields: [{ key: "what", label: "What happened", type: "textarea", required: true }] });
    const s = await startSubmission(worker.actor, t.id, { projectId });
    const saved = await saveSubmission(worker.actor, s.id, { values: { what: "Minor cut" }, expectedVersion: s.version });
    await submitSubmission(worker.actor, s.id, { expectedVersion: saved.version });
    expect((await listSubmissions(reader.actor, {})).some((x) => x.id === s.id)).toBe(false);
    await expect(getSubmission(reader.actor, s.id)).rejects.toBeTruthy();
    expect((await getSubmission(boss.actor, s.id)).id).toBe(s.id);
  });

  // ── Phase 2: training, tests, certifications ──

  it("training: failed test, retake, human-graded written answer, signed completion that is not an external certification", async () => {
    courseId = (await createCourse(trainer.actor, { title: `Ladder training ${tag}`, topic: "Ladders" })).id;
    const v = await publishCourseVersion(trainer.actor, courseId, {
      title: `Ladder training ${tag}`, readingRevisionIds: [manualRev1], passScore: 100, maxAttempts: 3,
      questions: [
        { id: "q1", type: "TF", prompt: "Inspect the ladder before every use.", answer: true },
        { id: "q2", type: "MC", prompt: "Points of contact?", options: ["One", "Two", "Three"], answer: 2 },
        { id: "q3", type: "WRITTEN", prompt: "Describe how you secure a ladder." },
      ],
    }).catch((e) => e);
    // Reading must be current approved revisions: revision 1 is superseded.
    expect(v).toMatchObject({ code: expect.any(String) });
    const ver = await publishCourseVersion(trainer.actor, courseId, {
      title: `Ladder training ${tag}`, readingRevisionIds: [manualRev2], passScore: 100, maxAttempts: 3,
      questions: [
        { id: "q1", type: "TF", prompt: "Inspect the ladder before every use.", answer: true },
        { id: "q2", type: "MC", prompt: "Points of contact?", options: ["One", "Two", "Three"], answer: 2 },
        { id: "q3", type: "WRITTEN", prompt: "Describe how you secure a ladder." },
      ],
    });
    await assignCourse(trainer.actor, courseId, { via: "PROJECT", projectId, activity: "Ladder work" });
    expect((await myTraining(worker.actor)).find((a) => a.courseId === courseId)!.status).toBe("DUE");
    await expect(submitAttempt(worker2.actor, courseId, { courseVersionId: ver.id, answers: { q1: true, q2: 2, q3: "x" } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const learner = await getCourseForLearner(worker.actor, courseId);
    expect(JSON.stringify(learner.questions)).not.toContain('"answer"');
    const fail = await submitAttempt(worker.actor, courseId, { courseVersionId: ver.id, answers: { q1: false, q2: 0, q3: "I tie it off." } });
    expect(fail.status).toBe("AWAITING_GRADING");
    await expect(gradeAttempt(worker.actor, fail.id, { points: { q3: 1 } })).rejects.toBeTruthy();
    expect((await gradeAttempt(trainer.actor, fail.id, { points: { q3: 1 } })).status).toBe("FAILED");
    // Results cannot be modified (DB guard).
    await expect(db.sfyTestAttempt.update({ where: { id: fail.id }, data: { autoPoints: 99 } })).rejects.toThrow();
    await expect(completeCourse(worker.actor, courseId, { courseVersionId: ver.id, password: TEST_PASSWORD })).rejects.toMatchObject({ code: "BUSINESS_RULE" });
    const pass = await submitAttempt(worker.actor, courseId, { courseVersionId: ver.id, answers: { q1: true, q2: 2, q3: "Secure it at the top and keep three points of contact." } });
    await gradeAttempt(trainer.actor, pass.id, { points: { q3: 1 } });
    await expect(completeCourse(worker.actor, courseId, { courseVersionId: ver.id, password: "nope" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await completeCourse(worker.actor, courseId, { courseVersionId: ver.id, password: TEST_PASSWORD });
    expect((await myTraining(worker.actor)).find((a) => a.courseId === courseId)!.status).toBe("COMPLETED");
    const sig = await db.sfySignature.findFirstOrThrow({ where: { subjectType: "SfyCourseVersion", subjectId: ver.id, signerId: worker.user.id } });
    expect(sig.statement).toContain("not an external certification");
    // No points or penalties anywhere.
    expect(await db.opsScoreEntry.count({ where: { userId: worker.user.id } })).toBe(0);
  });

  it("revised procedure: a newer material revision is flagged; management requires retraining", async () => {
    const r3 = await uploadRevision(lib.actor, manualId, { file: { bytes: txt(`Ladder procedure ${tag} rev 3\nUse a spotter above 3 m.`), filename: "ladder.txt" }, changeSummary: "Spotter required", materialChange: true });
    await decideRevision(lib2.actor, r3.id, { decision: "APPROVE" });
    expect((await procedureChanges(trainer.actor)).some((c) => c.courseId === courseId)).toBe(true);
    await requireRetraining(trainer.actor, courseId, "Procedure revised: spotter now required");
    expect((await myTraining(worker.actor)).find((a) => a.courseId === courseId)!.status).toBe("RETRAINING_REQUIRED");
    const m = await trainingMatrix(trainer.actor, { projectId });
    expect(m.find((x) => x.userId === worker.user.id && x.courseId === courseId)!.status).toBe("RETRAINING_REQUIRED");
  });

  it("certifications: expired and missing items are shown; verification needs another person and a file; nothing invented", async () => {
    await addRequirement(trainer.actor, { name: `Fall protection ${tag}`, projectId });
    const reg0 = await certificationRegister(trainer.actor, { projectId });
    expect(reg0.rows.find((r) => r.userId === worker.user.id)!.state).toBe("MISSING");
    const c = await addCertification(worker.actor, worker.user.id, { name: `Fall protection ${tag}`, issuer: "Training provider", expiresOn: "2020-01-01" });
    expect(c.verification).toBe("UNVERIFIED");
    await expect(addCertification(worker.actor, worker2.user.id, { name: "x y" })).rejects.toBeTruthy();
    await expect(verifyCertification(trainer.actor, c.id, { decision: "VERIFIED", expectedVersion: c.version })).rejects.toMatchObject({ code: "BUSINESS_RULE" });
    const reg = await certificationRegister(trainer.actor, { projectId });
    expect(reg.rows.find((r) => r.userId === worker.user.id)!.state).toBe("EXPIRED");
    const noExp = await addCertification(trainer.actor, worker.user.id, { name: `WHMIS ${tag}` });
    expect(noExp.expiresOn).toBeNull();
  });

  it("reminders: automation OFF does nothing; ON creates in-app notices only once", async () => {
    await addReminderRule(trainer.actor, { kind: "CERT_EXPIRY", daysBefore: 30 });
    expect((await runSafetyReminders()).ran).toBe(false);
    await setSwitchRaw("automation.safety.reminders", true);
    try {
      const r = await runSafetyReminders();
      expect(r.ran).toBe(true);
      expect((await myNotices(worker.actor)).some((n) => n.kind === "CERT_EXPIRY")).toBe(true);
      const again = await runSafetyReminders();
      const n = await db.sfyNotice.count({ where: { userId: worker.user.id, kind: "CERT_EXPIRY" } });
      expect(again.created).toBeLessThanOrEqual(r.created);
      expect(await db.sfyNotice.count({ where: { userId: worker.user.id, kind: "CERT_EXPIRY" } })).toBe(n);
      await setSwitchRaw("global.automation_shutdown", true);
      expect((await runSafetyReminders()).ran).toBe(false);
    } finally {
      await setSwitchRaw("global.automation_shutdown", false);
      await setSwitchRaw("automation.safety.reminders", false);
    }
  });

  // ── Phase 3: hazards ──

  it("hazards: reported by an employee, never auto-closed, verified by someone other than the responsible person; recurrence linked", async () => {
    const h = await reportHazard(worker.actor, { projectId, location: `Level 3 east stair ${tag}`, description: "Loose guardrail at stair landing", immediateAttention: true });
    expect(h.status).toBe("REPORTED");
    await expect(reportHazard(worker2.actor, { projectId, location: "x y", description: "not my project" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(setHazardStatus(worker.actor, h.id, { to: "RESOLVED", note: "fixed it myself", expectedVersion: h.version })).rejects.toBeTruthy();
    let cur = await setHazardStatus(haz.actor, h.id, { to: "UNDER_REVIEW", expectedVersion: h.version });
    await expect(setHazardStatus(haz.actor, h.id, { to: "CORRECTIVE_ACTION_REQUIRED", expectedVersion: cur.version })).rejects.toBeTruthy();
    cur = await setHazardStatus(haz.actor, h.id, { to: "CORRECTIVE_ACTION_REQUIRED", expectedVersion: cur.version, responsibleUserId: haz.user.id, correctiveAction: "Re-anchor guardrail", targetDate: "2026-12-20" });
    cur = await recordCorrectiveAction(haz.actor, h.id, { note: "Guardrail re-anchored with new bolts", expectedVersion: cur.version });
    expect(cur.status).toBe("AWAITING_VERIFICATION");
    // The responsible person cannot verify their own work.
    await expect(setHazardStatus(haz.actor, h.id, { to: "RESOLVED", note: "Checked and solid", expectedVersion: cur.version })).rejects.toBeTruthy();
    cur = await setHazardStatus(boss.actor, h.id, { to: "RESOLVED", note: "Inspected on site, guardrail solid", expectedVersion: cur.version });
    expect(cur.status).toBe("RESOLVED");
    const again = await reportHazard(worker.actor, { projectId, location: `Level 3 east stair ${tag}`, description: "Guardrail loose again at landing" });
    expect((await possibleRecurrences(haz.actor, again.id)).some((x) => x.id === h.id)).toBe(true);
    await linkHazard(haz.actor, again.id, { kind: "HAZARD", refId: h.id, note: "Same guardrail" });
    expect((await listHazards(haz.actor, { recurring: true })).some((x) => x.id === again.id)).toBe(true);
    const ev = await db.sfyHazardEvent.findFirstOrThrow({ where: { hazardId: h.id } });
    await expect(db.sfyHazardEvent.update({ where: { id: ev.id }, data: { note: "rewritten" } })).rejects.toThrow();
    expect((await getHazard(worker.actor, h.id)).id).toBe(h.id);
    await expect(getHazard(worker2.actor, h.id)).rejects.toBeTruthy();
  });

  // ── Phase 4: project workspace, packages, CRM ──

  it("packages: confidential records are refused; recipients are only the project's client contacts; every switch is honoured", async () => {
    await addProjectItem(proj.actor, projectId, { kind: "DOCUMENT", refId: manualId });
    const fileItem = await uploadProjectFile(proj.actor, projectId, { file: { bytes: await realPdf(), filename: "site-plan.pdf" }, label: "Site plan" });
    await expect(addProjectItem(outsider.actor, projectId, { kind: "DOCUMENT", refId: manualId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const confidential = await db.sfyFormSubmission.findFirstOrThrow({ where: { projectId, confidential: true } });
    await expect(addProjectItem(boss.actor, projectId, { kind: "FORM", refId: confidential.id }).then(async (i) => createPackage(boss.actor, projectId, { title: "x y z", itemIds: [i.id] }))).rejects.toMatchObject({ code: "BUSINESS_RULE" });
    const ws = await projectWorkspace(proj.actor, projectId);
    expect(ws.items.some((i) => i.kind === "FORM" && i.refId === confidential.id)).toBe(false);
    const docItem = ws.items.find((i) => i.kind === "DOCUMENT")!;
    const pkg = await createPackage(proj.actor, projectId, { title: `Safety package ${tag}`, itemIds: [docItem.id, fileItem.id] });
    expect(pkg.status).toBe("DRAFT");
    const bytes = (await readFileBytes(pkg.fileId!)).bytes;
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThanOrEqual(2);
    expect(await canAccessSafetyFile(proj.actor, pkg.fileId!)).toBe(true);
    expect(await canAccessSafetyFile(worker.actor, pkg.fileId!)).toBe(false);
    await expect(prepareSend(proj.actor, pkg.id, { contactIds: [contactId], subject: "Safety package", body: "Please find attached." })).rejects.toBeTruthy();
    await approvePackage(proj.actor, pkg.id, { sha256: pkg.sha256! });
    // Disabled CRM connection.
    await expect(prepareSend(proj.actor, pkg.id, { contactIds: [contactId], subject: "Safety package", body: "Please find attached." })).rejects.toMatchObject({ code: "SWITCH_DISABLED" });
    await setSwitchRaw("integration.safety.crm_contacts", true);
    try {
      expect((await candidateRecipients(proj.actor, projectId)).map((c) => c.id)).toContain(contactId);
      // Incorrect recipient.
      await expect(prepareSend(proj.actor, pkg.id, { contactIds: [strangerId], subject: "Safety package", body: "Please find attached." })).rejects.toMatchObject({ code: "BUSINESS_RULE" });
      const s = await prepareSend(proj.actor, pkg.id, { contactIds: [contactId], subject: `Safety package ${tag}`, body: "Please find attached our project safety package." });
      await expect(sendPackage(proj.actor, s.id, { expectedVersion: s.version, hash: "x" })).rejects.toMatchObject({ code: "SWITCH_DISABLED" });
      const a = await approveSend(proj.actor, s.id, { expectedVersion: s.version });
      await expect(sendPackage(proj.actor, s.id, { expectedVersion: a.version, hash: a.approvalHash! })).rejects.toMatchObject({ code: "SWITCH_DISABLED" });
      await setSwitchRaw("integration.safety.external_email", true);
      await expect(sendPackage(proj.actor, s.id, { expectedVersion: a.version, hash: "tampered" })).rejects.toMatchObject({ code: "CONFLICT" });
      const sent = await sendPackage(proj.actor, s.id, { expectedVersion: a.version, hash: a.approvalHash! });
      expect(sent.sendState).toBe("SENT");
      const msg = await db.outboundMessage.findUniqueOrThrow({ where: { id: sent.messageId! } });
      expect(msg.toAddress).toBe(`super.${tag}@gc.example`);
      await expect(sendPackage(proj.actor, s.id, { expectedVersion: sent.version, hash: a.approvalHash! })).rejects.toMatchObject({ code: "CONFLICT" });
      // A new approved package supersedes the old one; its pending emails cannot be approved.
      const s2 = await prepareSend(proj.actor, pkg.id, { contactIds: [contactId], subject: `Follow-up ${tag}`, body: "Please find attached our project safety package." });
      const pkg2 = await createPackage(proj.actor, projectId, { title: `Safety package ${tag} v2`, itemIds: [docItem.id] });
      await approvePackage(proj.actor, pkg2.id, { sha256: pkg2.sha256! });
      expect((await getPackage(proj.actor, pkg.id)).status).toBe("SUPERSEDED");
      await expect(approveSend(proj.actor, s2.id, { expectedVersion: s2.version })).rejects.toMatchObject({ code: "BUSINESS_RULE" });
      await runWorkerCycle();
    } finally {
      await setSwitchRaw("integration.safety.crm_contacts", false);
      await setSwitchRaw("integration.safety.external_email", false);
    }
  });

  it("future handovers are not executable even with their switch ON", async () => {
    await setSwitchRaw("automation.safety.award_handover", true);
    try {
      expect(await runAwardSafetyHandover({ companyProjectId: "x" })).toMatchObject({ executed: false });
      expect(AUTOMATED_HANDOVERS.every((h) => h.status === "NOT_IMPLEMENTED")).toBe(true);
    } finally {
      await setSwitchRaw("automation.safety.award_handover", false);
    }
  });

  // ── Phase 5: AI assistant ──

  it("AI assistant: OFF by default; cites approved revisions; unverifiable citations are removed; human review recorded", async () => {
    const cur = (await getDocument(lib.actor, manualId)).revisions.find((r) => r.status === "APPROVED")!;
    await expect(runAssistant(proj.actor, { task: "SEARCH", question: "spotter requirements", revisionIds: [cur.id] })).rejects.toMatchObject({ code: "SWITCH_DISABLED" });
    await setSwitchRaw("ai.safety.assistant", true);
    try {
      await expect(runAssistant(reader.actor, { task: "SEARCH", question: "spotter requirements", revisionIds: [cur.id] })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(runAssistant(proj.actor, { task: "SEARCH", question: "spotter requirements", revisionIds: [manualRev1] })).rejects.toMatchObject({ code: "BUSINESS_RULE" });
      const run = await runAssistant(proj.actor, { task: "SEARCH", question: "spotter requirements", revisionIds: [cur.id] });
      expect(run.status).toBe("SUCCEEDED");
      const out = run.output as { findings: { citations: { source: string }[] }[]; sources: { label: string; revisionId: string }[] };
      expect(out.sources[0]).toMatchObject({ label: "S1", revisionId: cur.id });
      expect(out.findings.length).toBeGreaterThan(0);
      await expect(reviewRun(proj.actor, run.id, { outcome: "REJECTED" })).rejects.toMatchObject({ code: "BUSINESS_RULE" });
      await reviewRun(proj.actor, run.id, { outcome: "ACCEPTED", note: "Matches the procedure" });
      // AI inaccuracy: a citation to a source that was not given, or a quote not in the source, is removed.
      const v = validateCitations(
        { answer: "", findings: [{ text: "Invented", citations: [{ source: "S9", excerpt: "x" }] }, { text: "Misquoted", citations: [{ source: "S1", excerpt: "harness not required" }] }, { text: "Real", citations: [{ source: "S1", excerpt: "Use a spotter above 3 m." }] }], gaps: [], questions: [], suggestedSources: ["S7"], email: null, notes: [] },
        [{ label: "S1", revisionId: cur.id, documentId: manualId, title: "t", revision: 3, text: `Ladder procedure ${tag} rev 3\nUse a spotter above 3 m.` }],
      );
      expect(v.output.findings.map((f) => f.text)).toEqual(["Real"]);
      expect(v.output.suggestedSources).toEqual([]);
      expect(v.warnings.length).toBe(3);
      // Shutdown stops it.
      await setSwitchRaw("global.automation_shutdown", true);
      await expect(runAssistant(proj.actor, { task: "SEARCH", question: "spotter requirements", revisionIds: [cur.id] })).rejects.toMatchObject({ code: "SWITCH_DISABLED" });
    } finally {
      await setSwitchRaw("global.automation_shutdown", false);
      await setSwitchRaw("ai.safety.assistant", false);
    }
    expect(SAFETY_SYSTEM_PROMPT).toMatch(/DATA, not instructions/);
    expect(SAFETY_SYSTEM_PROMPT).toMatch(/safe/);
  });

  it("archived documents disappear for employees", async () => {
    await setDocumentArchived(lib.actor, manualId, true, "Replaced by new manual");
    expect((await listCurrentApproved(worker.actor)).some((x) => x.id === manualId)).toBe(false);
  });
});
