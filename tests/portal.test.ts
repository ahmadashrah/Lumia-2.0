import { describe, it, expect, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { todayDateOnly, toDateOnlyString, addDays } from "@/lib/dates";
import en from "@/i18n/locales/en.json";
import ar from "@/i18n/locales/ar.json";
import { fieldDict, PORTAL_LANGUAGES, errorText } from "@/i18n/field";
import { createProject, upsertSite, addMember } from "@/modules/ops/projects";
import { createAssignment } from "@/modules/ops/schedule";
import { createPlan, updatePlan, publishPlan, acknowledgePlan, getMyPlan } from "@/modules/ops/plans";
import { setPlanTranslation } from "@/modules/ops/translations";
import { submitReport, getReport } from "@/modules/ops/reports";
import { uploadPhoto } from "@/modules/ops/documents";
import { addScore, scoreHistory } from "@/modules/ops/scores";
import { fieldHome, localizePlan, myProjectInfo } from "@/modules/ops/field";
import { startThread, postMessage, getThread, myThreads, staffInbox, closeThread, employeeContacts, setContactConsent, addPortalContact, portalBadges } from "@/modules/ops/messages";
import { createAnnouncement, announcementsFor } from "@/modules/ops/announcements";
import { listFinProjects } from "@/modules/finance/projects";
import { setMyLanguage, setUserStatus } from "@/modules/platform/users/service";
import { setSwitch } from "@/modules/platform/switches/service";
import { login, getAuthState } from "@/modules/platform/auth/service";
import { makeUser, ceo, resetSwitches, TEST_PASSWORD } from "./helpers";

const MANAGER_PERMS = ["ops.access", "ops.projects.manage", "ops.schedule.manage", "ops.plans.manage", "ops.reports.read", "ops.scores.manage", "ops.field.use"];
const FIELD_PERMS = ["ops.access", "ops.field.use"];
const today = todayDateOnly();
const d = (n: number) => toDateOnlyString(addDays(today, n))!;
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const LANGS = PORTAL_LANGUAGES.map((l) => l.code);

function keyPaths(o: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keyPaths(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

describe("Employee portal — localisation", () => {
  it("English and Arabic dictionaries have exactly the same keys and no empty strings", () => {
    expect(keyPaths(ar).sort()).toEqual(keyPaths(en).sort());
    for (const dict of [en, ar]) for (const p of keyPaths(dict)) expect(p.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], dict), p).not.toBe("");
  });

  it("Arabic is right-to-left and uses the specified plan buttons", () => {
    expect(fieldDict("ar").dir).toBe("rtl");
    expect(fieldDict("en").dir).toBe("ltr");
    expect(fieldDict("en").ackButton).toBe("I have read and understood the plan.");
    expect(fieldDict("ar").ackButton).toBe("قرأت وفهمت خطة العمل.");
    expect(fieldDict("en").needClarification).toBe("I need clarification.");
    expect(fieldDict("ar").needClarification).toBe("أحتاج إلى توضيح.");
  });

  it("unknown languages fall back to English; error codes are translated", () => {
    expect(fieldDict("xx").ackButton).toBe(en.ackButton);
    expect(errorText(fieldDict("ar"), "FORBIDDEN")).toBe(ar.errors.FORBIDDEN);
    expect(errorText(fieldDict("ar"), "SOMETHING_NEW")).toBe(ar.errors.GENERIC);
  });

  it("language choice persists on the user record and is audited", async () => {
    const w = await makeUser("FIELD", FIELD_PERMS);
    await setMyLanguage(w.actor, "ar", LANGS);
    let u = await db.user.findUniqueOrThrow({ where: { id: w.user.id } });
    expect(u.preferredLanguage).toBe("ar");
    const first = u.languageConfirmedAt;
    expect(first).not.toBeNull();
    await setMyLanguage(w.actor, "en", LANGS);
    u = await db.user.findUniqueOrThrow({ where: { id: w.user.id } });
    expect(u.preferredLanguage).toBe("en");
    expect(u.languageConfirmedAt?.getTime()).toBe(first?.getTime());
    await expect(setMyLanguage(w.actor, "fr", LANGS)).rejects.toThrow();
    expect(await db.auditLog.count({ where: { actorUserId: w.user.id, action: "user.language.set" } })).toBe(2);
  });
});

describe("Employee portal — plans, messages, points, security", () => {
  let mgr: Awaited<ReturnType<typeof makeUser>>;
  let otherMgr: Awaited<ReturnType<typeof makeUser>>;
  let worker: Awaited<ReturnType<typeof makeUser>>;
  let outsider: Awaited<ReturnType<typeof makeUser>>;
  let projectId: string;
  let siteId: string;
  let planId: string;

  beforeAll(async () => {
    await resetSwitches();
    mgr = await makeUser("MANAGER", MANAGER_PERMS, { name: "Site Manager" });
    otherMgr = await makeUser("MANAGER", MANAGER_PERMS);
    worker = await makeUser("FIELD", FIELD_PERMS, { name: "Field Worker" });
    outsider = await makeUser("FIELD", FIELD_PERMS);
    await db.user.update({ where: { id: mgr.user.id }, data: { phone: "+1 555 0100" } });
    const p = await createProject(mgr.actor, { name: "Portal project", plannedStart: d(-2), plannedEnd: d(20) });
    projectId = p.id;
    await db.opsProject.update({ where: { id: projectId }, data: { status: "ACTIVE" } });
    siteId = (await upsertSite(mgr.actor, projectId, null, { name: "North site", addressLine1: "5 Portal Road", city: "Testville" })).id;
    await createAssignment(mgr.actor, { projectId, siteId, userId: worker.user.id, startDate: d(0), endDate: d(3) });
    const plan = await createPlan(mgr.actor, projectId, d(0), {
      siteId,
      assigneeIds: [worker.user.id],
      notes: "Wear a harness on level 3",
      tasks: [
        { description: "Prime the east wall", priority: "HIGH", workArea: "Level 3", assigneeIds: [worker.user.id] },
        { description: "Mask the windows", priority: "MEDIUM", workArea: "Level 3", assigneeIds: [worker.user.id] },
      ],
    });
    planId = plan.id;
  });

  it("manager-entered Arabic translation is shown; untranslated fields show the original, marked", async () => {
    await setPlanTranslation(mgr.actor, planId, { language: "ar", notes: "ارتدِ حزام الأمان في الطابق الثالث", tasks: [{ description: "طلاء أساس للجدار الشرقي", workArea: "", expectedOutcome: "" }, { description: "", workArea: "", expectedOutcome: "" }] });
    await publishPlan(mgr.actor, planId);
    const mine = await getMyPlan(worker.actor, planId);
    const l = localizePlan(mine.snapshot, "ar");
    expect(l.notes).toEqual({ text: "ارتدِ حزام الأمان في الطابق الثالث", missing: false, originalLanguage: "en" });
    expect(l.tasks[0].description.text).toBe("طلاء أساس للجدار الشرقي");
    expect(l.tasks[1].description).toEqual({ text: "Mask the windows", missing: true, originalLanguage: "en" });
    // English readers always get the original, never marked missing.
    expect(localizePlan(mine.snapshot, "en").tasks[1].description.missing).toBe(false);
  });

  it("the plan is reachable from the home screen (one tap) and shows the responsible manager", async () => {
    const home = await fieldHome(worker.actor, today, "ar");
    const w = home.work.find((x) => x.projectId === projectId)!;
    expect(w.plan?.id).toBe(planId);
    expect(home.employeeName).toBe("Field Worker");
    const mine = await getMyPlan(worker.actor, planId);
    expect(mine.responsibleManager?.name).toBe("Site Manager");
    expect((await portalBadges(worker.actor)).plansToConfirm).toBeGreaterThanOrEqual(1);
  });

  it("asking for clarification is NOT an acknowledgement; it reaches the project manager only", async () => {
    const th = await startThread(worker.actor, { category: "PLAN_QUESTION", planId, body: "Which colour for the east wall?" });
    expect(th.planVersion).toBe(1);
    expect(await db.opsPlanAck.count({ where: { planId, userId: worker.user.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { action: "plan.clarification_request", entityId: th.id, actorUserId: worker.user.id } })).toBe(1);
    expect((await getMyPlan(worker.actor, planId)).question?.id).toBe(th.id);
    // Project manager sees and answers it
    expect((await staffInbox(mgr.actor)).some((t) => t.id === th.id)).toBe(true);
    await postMessage(mgr.actor, th.id, "Use SW 7005, see the paint list.");
    expect(await db.auditLog.count({ where: { action: "message.reply", entityId: th.id } })).toBe(1);
    const mineList = await myThreads(worker.actor);
    expect(mineList.find((t) => t.id === th.id)?.unread).toBe(true);
    const view = await getThread(worker.actor, th.id);
    expect(view.messages.map((m) => m.body)).toEqual(["Which colour for the east wall?", "Use SW 7005, see the paint list."]);
    expect((await myThreads(worker.actor)).find((t) => t.id === th.id)?.unread).toBe(false);
    // Unrelated manager and another employee cannot read it
    expect((await staffInbox(otherMgr.actor)).some((t) => t.id === th.id)).toBe(false);
    await expect(getThread(otherMgr.actor, th.id)).rejects.toThrow(/not found/i);
    await expect(getThread(outsider.actor, th.id)).rejects.toThrow(/not found/i);
    await expect(postMessage(outsider.actor, th.id, "hi")).rejects.toThrow(/not found/i);
    // Employees cannot close threads; staff can, and closed threads take no more messages
    await expect(closeThread(worker.actor, th.id)).rejects.toThrow();
    await closeThread(mgr.actor, th.id);
    await expect(postMessage(worker.actor, th.id, "one more")).rejects.toThrow(/closed/);
  });

  it("acknowledgement records identity, time and version; a revision needs a new acknowledgement and invalidates changed translations", async () => {
    await acknowledgePlan(worker.actor, planId, 1, { ip: "10.0.0.1", userAgent: "phone" });
    const ack = await db.opsPlanAck.findFirstOrThrow({ where: { planId, userId: worker.user.id, version: 1 } });
    expect(ack.acknowledgedAt).toBeInstanceOf(Date);
    const plan = await db.opsDailyPlan.findUniqueOrThrow({ where: { id: planId } });
    await updatePlan(mgr.actor, planId, plan.version, {
      siteId,
      assigneeIds: [worker.user.id],
      notes: "Wear a harness on level 3",
      tasks: [
        { description: "Prime the WEST wall", priority: "HIGH", workArea: "Level 3", assigneeIds: [worker.user.id] },
        { description: "Mask the windows", priority: "MEDIUM", workArea: "Level 3", assigneeIds: [worker.user.id] },
      ],
    });
    await publishPlan(mgr.actor, planId, "West wall instead of east");
    const mine = await getMyPlan(worker.actor, planId);
    expect(mine.version).toBe(2);
    expect(mine.acknowledgedAt).toBeNull();
    expect(mine.previouslyAcked).toBe(true);
    const l = localizePlan(mine.snapshot, "ar");
    // The changed task's old Arabic text must not be shown for the new English text.
    expect(l.tasks[0].description).toEqual({ text: "Prime the WEST wall", missing: true, originalLanguage: "en" });
    expect(l.notes.missing).toBe(false);
    await expect(acknowledgePlan(worker.actor, planId, 1)).rejects.toThrow(/revised/);
    await acknowledgePlan(worker.actor, planId, 2);
    expect(await db.opsPlanAck.count({ where: { planId, userId: worker.user.id } })).toBe(2);
  });

  it("other employees cannot open the plan or the project", async () => {
    await expect(getMyPlan(outsider.actor, planId)).rejects.toThrow(/not found/i);
    await expect(myProjectInfo(outsider.actor, projectId)).rejects.toThrow(/not found/i);
    await expect(startThread(outsider.actor, { category: "PLAN_QUESTION", planId, body: "?" })).rejects.toThrow(/not found/i);
  });

  it("Arabic reports are stored verbatim (with materials) and resubmitting the same draft never duplicates it", async () => {
    const clientSubmissionId = randomUUID();
    const input = { clientSubmissionId, projectId, siteId, planId, reportDate: d(0), language: "ar", workCompleted: "تم طلاء الجدار الغربي بالكامل", materialsNeeded: "علبتان من الطلاء الأساسي", problems: "تأخر وصول السقالة" };
    const a = await submitReport(worker.actor, input);
    const b = await submitReport(worker.actor, input);
    expect(b.report.id).toBe(a.report.id);
    expect(await db.opsReport.count({ where: { clientSubmissionId } })).toBe(1);
    const r = await getReport(worker.actor, a.report.id);
    expect(r.language).toBe("ar");
    expect(r.workCompleted).toBe("تم طلاء الجدار الغربي بالكامل");
    expect(r.materialsNeeded).toBe("علبتان من الطلاء الأساسي");
    expect(await db.auditLog.count({ where: { action: "report.submit", entityId: a.report.id } })).toBe(1);
  });

  it("several photos upload once each, even when an interrupted upload is retried", async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of ids) await uploadPhoto(worker.actor, { projectId, siteId, clientUploadId: id, caption: "صورة", file: { bytes: png, filename: "a.png" } });
    await uploadPhoto(worker.actor, { projectId, siteId, clientUploadId: ids[1], caption: "retry", file: { bytes: png, filename: "a.png" } });
    expect(await db.opsPhoto.count({ where: { clientUploadId: { in: ids } } })).toBe(3);
    expect(await db.auditLog.count({ where: { action: "photo.upload", actorUserId: worker.user.id } })).toBeGreaterThanOrEqual(3);
  });

  it("employees ask for photo corrections through management; they cannot do so for others' photos", async () => {
    const photo = await db.opsPhoto.findFirstOrThrow({ where: { uploadedById: worker.user.id } });
    const th = await startThread(worker.actor, { category: "PHOTO_CORRECTION", photoId: photo.id, body: "Wrong project, please remove" });
    expect(await db.auditLog.count({ where: { action: "photo.correction_request", entityId: th.id } })).toBe(1);
    await expect(startThread(outsider.actor, { category: "PHOTO_CORRECTION", photoId: photo.id, body: "x" })).rejects.toThrow(/not found/i);
    expect(await db.opsPhoto.count({ where: { id: photo.id } })).toBe(1);
  });

  it("employees see only their own points with reasons, issuer and project; they cannot change or view others' points", async () => {
    await addScore(mgr.actor, { userId: worker.user.id, points: 5, reason: "Clean site", projectId });
    const minus = await addScore(mgr.actor, { userId: worker.user.id, points: -2, reason: "Late start", projectId });
    const h = await scoreHistory(worker.actor, worker.user.id);
    expect(h.total).toBe(3);
    expect(h.earned).toBe(5);
    expect(h.deducted).toBe(-2);
    const e = h.entries.find((x) => x.reason === "Late start")!;
    expect(e.responsibleName).toBe("Site Manager");
    expect(e.projectName).toBe("Portal project");
    await expect(scoreHistory(worker.actor, outsider.user.id)).rejects.toThrow(/permission/);
    await expect(addScore(worker.actor, { userId: worker.user.id, points: 100, reason: "self" })).rejects.toThrow(/permission/);
    const th = await startThread(worker.actor, { category: "SCORE_CLARIFICATION", scoreEntryId: minus.id, body: "I arrived on time" });
    expect(await db.auditLog.count({ where: { action: "score.clarification_request", entityId: th.id } })).toBe(1);
    expect((await scoreHistory(worker.actor, worker.user.id)).entries.find((x) => x.id === minus.id)?.question?.id).toBe(th.id);
    expect((await staffInbox(mgr.actor)).some((t) => t.id === th.id)).toBe(true);
    await expect(startThread(outsider.actor, { category: "SCORE_CLARIFICATION", scoreEntryId: minus.id, body: "x" })).rejects.toThrow(/not found/i);
  });

  it("manager phone numbers are shown only with that person's consent", async () => {
    let c = await employeeContacts(worker.actor);
    const person = () => c.projects.find((p) => p.projectId === projectId)!.people.find((x) => x.userId === mgr.user.id)!;
    expect(person().phone).toBeNull();
    expect((await fieldHome(worker.actor)).work.find((w) => w.projectId === projectId)!.managers.find((m) => m.userId === mgr.user.id)?.phone ?? null).toBeNull();
    await setContactConsent(mgr.actor, mgr.user.id, true);
    c = await employeeContacts(worker.actor);
    expect(person().phone).toBe("+1 555 0100");
    // Only the person themselves (or the CEO) can decide
    await expect(setContactConsent(otherMgr.actor, mgr.user.id, false)).rejects.toThrow();
    await setContactConsent(mgr.actor, mgr.user.id, false);
  });

  it("superintendents are listed; company contacts need CEO approval", async () => {
    const sup = await makeUser("MANAGER", MANAGER_PERMS, { name: "Super Intendent" });
    await addMember(mgr.actor, projectId, sup.user.id, "SUPERINTENDENT");
    await expect(addPortalContact(mgr.actor, { name: "Office", title: "Dispatch" })).rejects.toThrow();
    const { actor } = await ceo();
    await addPortalContact(actor, { name: "Head office", title: "Operations desk", phone: "+1 555 0199" });
    const c = await employeeContacts(worker.actor);
    expect(c.projects.find((p) => p.projectId === projectId)!.people.some((p) => p.userId === sup.user.id && p.role === "SUPERINTENDENT")).toBe(true);
    expect(c.company.some((x) => x.name === "Head office")).toBe(true);
  });

  it("announcements reach only the intended project's employees", async () => {
    await expect(createAnnouncement(worker.actor, { title: "x", body: "yy", language: "en" })).rejects.toThrow(/permission/);
    const { actor } = await ceo();
    const a = await createAnnouncement(actor, { projectId, title: "Site closed Friday", body: "Inspection day", language: "en" });
    expect((await announcementsFor(worker.actor, [projectId], "ar")).find((x) => x.id === a.id)?.title.missing).toBe(true);
    expect((await announcementsFor(outsider.actor, [], "en")).some((x) => x.id === a.id)).toBe(false);
  });

  it("messages cannot be altered or deleted after they are sent (database trigger)", async () => {
    const m = await db.opsMessage.findFirstOrThrow({ where: { authorId: worker.user.id } });
    await expect(db.opsMessage.update({ where: { id: m.id }, data: { body: "edited" } })).rejects.toThrow();
    await expect(db.opsMessage.delete({ where: { id: m.id } })).rejects.toThrow();
    expect((await db.opsMessage.findUniqueOrThrow({ where: { id: m.id } })).body).toBe(m.body);
  });

  it("field employees cannot reach financial data or other employees' messages", async () => {
    await expect(listFinProjects(worker.actor)).rejects.toThrow();
    const home = await fieldHome(worker.actor);
    const json = JSON.stringify(home);
    for (const word of ["budget", "contractValue", "invoice", "margin"]) expect(json.toLowerCase()).not.toContain(word.toLowerCase());
    await expect(staffInbox(worker.actor)).rejects.toThrow(/permission/);
  });

  it("the OPS switch closes the portal; a suspended account loses its session immediately", async () => {
    const { actor } = await ceo();
    await setSwitch(actor, "module.ops", false, "portal test");
    await expect(fieldHome(worker.actor)).rejects.toThrow(/switched off/);
    await expect(startThread(worker.actor, { category: "OTHER", body: "hello" })).rejects.toThrow(/switched off/);
    await setSwitch(actor, "module.ops", true, "portal test done");
    const temp = await makeUser("FIELD", FIELD_PERMS);
    const r = await login(temp.user.email, TEST_PASSWORD, { ip: `10.8.${Math.floor(Math.random() * 255)}.2` });
    expect(await getAuthState(r.token)).not.toBeNull();
    await setUserStatus(actor, temp.user.id, "SUSPENDED", "portal test");
    // Offline sync re-sends with the session cookie; the server resolves no session, so nothing is accepted.
    expect(await getAuthState(r.token)).toBeNull();
  });
});
