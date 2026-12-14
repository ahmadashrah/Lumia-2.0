import { describe, it, expect, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { todayDateOnly, toDateOnlyString, addDays } from "@/lib/dates";
import { createProject, getProject, listProjects, upsertSite, upsertPhase, setPhaseProgress, setProjectStatus, addMember } from "@/modules/ops/projects";
import { createAssignment, cancelAssignment } from "@/modules/ops/schedule";
import { createPlan, updatePlan, publishPlan, acknowledgePlan, getPlan, myPlans, getMyPlan } from "@/modules/ops/plans";
import { submitReport, reviseReport, getReport, missingReports } from "@/modules/ops/reports";
import { uploadPhoto, createDocument } from "@/modules/ops/documents";
import { addScore, reverseScore, scoreHistory } from "@/modules/ops/scores";
import { fieldHome } from "@/modules/ops/field";
import { setSwitch } from "@/modules/platform/switches/service";
import { setUserStatus } from "@/modules/platform/users/service";
import { login, getAuthState } from "@/modules/platform/auth/service";
import { makeUser, ceo, resetSwitches, TEST_PASSWORD } from "./helpers";

const MANAGER_PERMS = ["ops.access", "ops.projects.manage", "ops.schedule.manage", "ops.plans.manage", "ops.reports.read", "ops.scores.manage", "ops.client_reports.prepare", "ops.field.use"];
const FIELD_PERMS = ["ops.access", "ops.field.use"];
const today = todayDateOnly();
const d = (n: number) => toDateOnlyString(addDays(today, n))!;
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const pdf = Buffer.from("%PDF-1.4\n%%EOF");

describe("OPS — projects, scope, scheduling", () => {
  let mgr: Awaited<ReturnType<typeof makeUser>>;
  let other: Awaited<ReturnType<typeof makeUser>>;
  let worker: Awaited<ReturnType<typeof makeUser>>;
  let projectId: string;
  let siteId: string;

  beforeAll(async () => {
    await resetSwitches();
    mgr = await makeUser("MANAGER", MANAGER_PERMS);
    other = await makeUser("MANAGER", MANAGER_PERMS);
    worker = await makeUser("FIELD", FIELD_PERMS);
    const p = await createProject(mgr.actor, { name: "Tower A repaint", plannedStart: d(-5), plannedEnd: d(30) });
    projectId = p.id;
    siteId = (await upsertSite(mgr.actor, projectId, null, { name: "Main site", addressLine1: "1 Test Street", city: "Testville", instructions: "Sign in at the gate" })).id;
  });

  it("creates projects with an OPS code in Pending Setup, creator as manager", async () => {
    const p = await getProject(mgr.actor, projectId);
    expect(p.code).toMatch(/^OPS-\d{4}$/);
    expect(p.status).toBe("PENDING_SETUP");
    expect(p.sites[0].isPrimary).toBe(true);
  });

  it("managers without read_all cannot see projects they are not assigned to (unauthorized project access)", async () => {
    await expect(getProject(other.actor, projectId)).rejects.toThrow(/not found/i);
    const list = await listProjects(other.actor);
    expect(list.find((p) => p.id === projectId)).toBeUndefined();
    const denied = await db.auditLog.count({ where: { actorUserId: other.actor.userId, result: "DENIED", entityId: projectId } });
    expect(denied).toBeGreaterThan(0);
  });

  it("field employees cannot manage projects", async () => {
    await expect(createProject(worker.actor, { name: "Nope" })).rejects.toThrow(/permission/);
  });

  it("detects conflicting employee assignments and requires a documented override", async () => {
    const p2 = await createProject(mgr.actor, { name: "Mall B" });
    await createAssignment(mgr.actor, { projectId, siteId, userId: worker.user.id, startDate: d(0), endDate: d(5) });
    await expect(createAssignment(mgr.actor, { projectId: p2.id, userId: worker.user.id, startDate: d(3), endDate: d(8) })).rejects.toThrow(/overlapping/);
    const r = await createAssignment(mgr.actor, { projectId: p2.id, userId: worker.user.id, startDate: d(3), endDate: d(8), overrideReason: "Half day at each site, approved by PM" });
    expect(r.conflicts).toHaveLength(1);
    expect(r.assignment.overrideById).toBe(mgr.user.id);
    const audit = await db.auditLog.findFirst({ where: { action: "assignment.create.override", entityId: r.assignment.id } });
    expect(audit?.reason).toContain("Half day");
    await cancelAssignment(mgr.actor, r.assignment.id, "Changed plan");
    // After cancellation no conflict remains
    const again = await createAssignment(mgr.actor, { projectId: p2.id, userId: worker.user.id, startDate: d(6), endDate: d(8) });
    expect(again.conflicts).toHaveLength(0);
  });

  it("assigned field employee gains read access to the project only", async () => {
    const p = await getProject(worker.actor, projectId);
    expect(p.id).toBe(projectId);
    const outsider = await makeUser("FIELD", FIELD_PERMS);
    await expect(getProject(outsider.actor, projectId)).rejects.toThrow(/not found/i);
  });

  it("phases use manually entered progress; completing a project with incomplete phases requires authorized override", async () => {
    const ph = await upsertPhase(mgr.actor, projectId, null, { name: "Prime walls", plannedStart: d(-5), plannedEnd: d(-1) });
    await setPhaseProgress(mgr.actor, projectId, ph.id, 40, "Level 1 done");
    await setProjectStatus(mgr.actor, projectId, "ACTIVE");
    await expect(setProjectStatus(mgr.actor, projectId, "COMPLETED")).rejects.toThrow(/incomplete/);
    const limited = await makeUser("MANAGER", ["ops.access", "ops.projects.manage"]);
    await addMember(mgr.actor, projectId, limited.user.id, "MANAGER");
    await expect(setProjectStatus(limited.actor, projectId, "COMPLETED", "client accepted")).rejects.toThrow(/permission/);
    await setPhaseProgress(mgr.actor, projectId, ph.id, 100);
    const p = await getProject(mgr.actor, projectId);
    expect(p.phases[0].status).toBe("COMPLETE");
    expect(p.phases[0].progressLog.length).toBe(2);
  });

  it("module switch OFF blocks OPS operations without affecting other modules", async () => {
    const { actor } = await ceo();
    await setSwitch(actor, "module.ops", false, "test");
    await expect(getProject(mgr.actor, projectId)).rejects.toThrow(/switched off/);
    await setSwitch(actor, "module.ops", true, "test done");
    expect((await getProject(mgr.actor, projectId)).id).toBe(projectId);
  });

  describe("daily plans & acknowledgements", () => {
    let planId: string;
    it("publishes a plan; employee sees only published content and acknowledges version 1", async () => {
      const plan = await createPlan(mgr.actor, projectId, d(0), { siteId, assigneeIds: [worker.user.id], tasks: [{ description: "Cut in level 2 corridors", priority: "HIGH", workArea: "L2", assigneeIds: [worker.user.id] }] });
      planId = plan.id;
      expect(await myPlans(worker.actor, today)).toHaveLength(0); // draft invisible
      const { version } = await publishPlan(mgr.actor, planId);
      expect(version).toBe(1);
      const mine = await myPlans(worker.actor, today);
      expect(mine[0].snapshot.tasks[0].description).toBe("Cut in level 2 corridors");
      expect(mine[0].acknowledged).toBe(false);
      expect((await getPlan(mgr.actor, planId)).missingAcks.map((m) => m.id)).toEqual([worker.user.id]);
      await acknowledgePlan(worker.actor, planId, 1, { ip: "1.2.3.4", userAgent: "phone" });
      await acknowledgePlan(worker.actor, planId, 1); // idempotent
      const ack = await db.opsPlanAck.findMany({ where: { planId, userId: worker.user.id } });
      expect(ack).toHaveLength(1);
      expect(ack[0].statement).toBe("I have read and understood this daily work plan.");
      expect((await getPlan(mgr.actor, planId)).missingAcks).toHaveLength(0);
    });

    it("revised published plans require new acknowledgement; old version refused", async () => {
      const p = await db.opsDailyPlan.findUniqueOrThrow({ where: { id: planId } });
      await updatePlan(mgr.actor, planId, p.version, { siteId, assigneeIds: [worker.user.id], tasks: [{ description: "Cut in level 3 instead", priority: "HIGH", assigneeIds: [worker.user.id] }] });
      // Employees still see v1 until re-published
      expect((await myPlans(worker.actor, today))[0].snapshot.tasks[0].description).toBe("Cut in level 2 corridors");
      await expect(publishPlan(mgr.actor, planId)).rejects.toThrow(/Describe what changed/);
      await publishPlan(mgr.actor, planId, "Moved to level 3");
      const mine = await myPlans(worker.actor, today);
      expect(mine[0].version).toBe(2);
      expect(mine[0].acknowledged).toBe(false);
      await expect(acknowledgePlan(worker.actor, planId, 1)).rejects.toThrow(/revised/);
      const fieldView = await getMyPlan(worker.actor, planId);
      expect(fieldView.previouslyAcked).toBe(true);
      expect(fieldView.acknowledgedAt).toBeNull();
      expect(fieldView.changeNote).toBe("Moved to level 3");
      expect((await getPlan(mgr.actor, planId)).missingAcks).toHaveLength(1);
      await acknowledgePlan(worker.actor, planId, 2);
      expect((await getPlan(mgr.actor, planId)).missingAcks).toHaveLength(0);
    });

    it("non-assigned employees cannot acknowledge", async () => {
      const outsider = await makeUser("FIELD", FIELD_PERMS);
      await createAssignment(mgr.actor, { projectId, userId: outsider.user.id, startDate: d(20), endDate: d(21) });
      await expect(acknowledgePlan(outsider.actor, planId, 2)).rejects.toThrow(/not assigned/);
      // Field view hides plans the employee is not named in (reported as not found).
      await expect(getMyPlan(outsider.actor, planId)).rejects.toThrow(/not found/i);
    });
  });

  describe("employee reports (offline & duplicates)", () => {
    it("is idempotent for retried offline submissions and preserves original + revisions", async () => {
      const key = randomUUID();
      const input = { clientSubmissionId: key, projectId, siteId, reportDate: d(0), language: "ar", workCompleted: "تم دهان الممر", problems: "نقص في الطلاء" };
      const a = await submitReport(worker.actor, input);
      const b = await submitReport(worker.actor, input); // device retry after lost response
      expect(b.duplicate).toBe(true);
      expect(b.report.id).toBe(a.report.id);
      expect(await db.opsReport.count({ where: { clientSubmissionId: key } })).toBe(1);
      await reviseReport(worker.actor, a.report.id, { workCompleted: "تم دهان الممر والدرج", reason: "Forgot stairs" });
      const r = await getReport(mgr.actor, a.report.id);
      expect(r.revisions).toHaveLength(2);
      expect(r.revisions[0].workCompleted).toBe("تم دهان الممر");
      expect(r.revisions[0].language).toBe("ar");
      await expect(reviseReport(mgr.actor, a.report.id, { workCompleted: "x", reason: "edit" })).rejects.toThrow(/author/);
    });

    it("photo uploads are idempotent and photo-only; failed (invalid) uploads leave no record", async () => {
      const report = (await db.opsReport.findFirstOrThrow({ where: { authorId: worker.user.id } })).id;
      const k = randomUUID();
      const p1 = await uploadPhoto(worker.actor, { projectId, reportId: report, clientUploadId: k, file: { bytes: png, filename: "IMG_1.png" } });
      const p2 = await uploadPhoto(worker.actor, { projectId, reportId: report, clientUploadId: k, file: { bytes: png, filename: "IMG_1.png" } });
      expect(p2.duplicate).toBe(true);
      expect(p2.photo.id).toBe(p1.photo.id);
      const before = await db.opsPhoto.count();
      await expect(uploadPhoto(worker.actor, { projectId, clientUploadId: randomUUID(), file: { bytes: pdf, filename: "x.pdf" } })).rejects.toThrow(/Only photos/);
      expect(await db.opsPhoto.count()).toBe(before);
    });

    it("lists employees with missing reports", async () => {
      const lazy = await makeUser("FIELD", FIELD_PERMS);
      await createAssignment(mgr.actor, { projectId, userId: lazy.user.id, startDate: d(0), endDate: d(0) });
      const missing = await missingReports(mgr.actor, today);
      expect(missing.some((m) => m.userId === lazy.user.id)).toBe(true);
      expect(missing.some((m) => m.userId === worker.user.id && m.projectId === projectId)).toBe(false);
    });
  });

  it("field home pre-populates today's project, site, manager, plan and score", async () => {
    await createDocument(mgr.actor, projectId, { title: "A-101 Floor plan", category: "DRAWING", file: { bytes: pdf, filename: "A101.pdf" } });
    const home = await fieldHome(worker.actor, today);
    const w = home.work.find((x) => x.projectId === projectId)!;
    expect(w.site?.address).toContain("1 Test Street");
    expect(w.managers.map((m) => m.name)).toContain(mgr.user.name);
    expect(w.plan?.version).toBe(2);
    expect(w.drawings).toBe(1);
    expect(w.reportSubmitted).not.toBeNull();
  });

  it("scoreboard: manual points with reason, reversal, no self-scoring, employee sees own score", async () => {
    await expect(addScore(mgr.actor, { userId: worker.user.id, points: 5, reason: "" })).rejects.toThrow();
    await expect(addScore(mgr.actor, { userId: mgr.user.id, points: 5, reason: "self" })).rejects.toThrow(/own score/);
    await expect(addScore(worker.actor, { userId: worker.user.id, points: 5, reason: "self" })).rejects.toThrow(/permission/);
    const e = await addScore(mgr.actor, { userId: worker.user.id, points: 10, reason: "Excellent prep work" });
    await addScore(mgr.actor, { userId: worker.user.id, points: -3, reason: "Late start" });
    await reverseScore(mgr.actor, e.id, "Entered on wrong employee");
    await expect(reverseScore(mgr.actor, e.id, "again")).rejects.toThrow(/already/);
    const mine = await scoreHistory(worker.actor, worker.user.id);
    expect(mine.total).toBe(-3);
    expect(mine.entries).toHaveLength(3);
    const outsider = await makeUser("FIELD", FIELD_PERMS);
    await expect(scoreHistory(outsider.actor, worker.user.id)).rejects.toThrow(/permission/);
  });

  it("terminated employee loses access immediately", async () => {
    const { actor } = await ceo();
    const temp = await makeUser("FIELD", FIELD_PERMS);
    const r = await login(temp.user.email, TEST_PASSWORD, { ip: `10.9.${Math.floor(Math.random() * 255)}.1` });
    expect(await getAuthState(r.token)).not.toBeNull();
    await setUserStatus(actor, temp.user.id, "TERMINATED", "left company");
    expect(await getAuthState(r.token)).toBeNull();
  });
});
