import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { createCompany } from "@/modules/crm/companies";
import { createTender, setTenderStatus } from "@/modules/tender/tenders";
import { createRevision, saveDraft, finalizeRevision } from "@/modules/tender/estimates";
import { uploadTenderDocuments, listTenderDocuments } from "@/modules/tender/documents";
import { upsertRule } from "@/modules/tender/reminders";
import {
  startAward, uploadAwardDocuments, saveAwardDetails, saveDocumentSelection, runDuplicateCheck, confirmAward, runHandoverOperation, cancelAward, acknowledgeReceipt, handoverReceipts, getAward,
} from "@/modules/tender/awards";
import { dispatchDueReminders } from "@/modules/tender/interface";
import { receiveAwardProject } from "@/modules/ops/interface";
import { createFinProject, activateFinProject, createChangeOrder, decideChangeOrder } from "@/modules/finance/projects";
import { sendChangeOrderToOps } from "@/modules/finance/handover";
import { runJob, resumeJob, retryJob, cancelJob } from "@/modules/platform/jobs/service";
import { queueMessage, sendMessage, reconcileMessage } from "@/modules/platform/messages/service";
import { saveProvider, setProviderActive, listProviders } from "@/modules/platform/providers/service";
import { setSetting } from "@/modules/platform/automations/settings";
import { runWorkerCycle } from "@/modules/integration/worker";
import { ceo, makeUser, resetSwitches, setSwitchRaw, uid } from "./helpers";

const pdf = (s: string) => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);
const DAY = 86_400_000;
const HANDOVER_AUTOMATIONS = ["automation.handover.ops_project", "automation.handover.document_transfer", "automation.handover.crm_registration", "automation.handover.finance_delivery", "automation.handover.notifications"];

describe("Phase 6 — award handovers, integration jobs, providers, reminders", () => {
  let est: Awaited<ReturnType<typeof makeUser>>;
  let awarder: Awaited<ReturnType<typeof makeUser>>;
  let opsMgr: Awaited<ReturnType<typeof makeUser>>;
  let finUser: Awaited<ReturnType<typeof makeUser>>;
  let jobsAdmin: Awaited<ReturnType<typeof makeUser>>;
  let crmUser: Awaited<ReturnType<typeof makeUser>>;
  let boss: Awaited<ReturnType<typeof ceo>>;
  let sandboxEmailId: string;
  const tag = uid();

  beforeAll(async () => {
    await resetSwitches();
    boss = await ceo();
    est = await makeUser("ESTIMATOR", ["tender.read", "tender.edit", "tender.estimate.edit", "crm.read"]);
    awarder = await makeUser("EXECUTIVE", ["tender.read", "tender.award"]);
    opsMgr = await makeUser("MANAGER", ["ops.access", "ops.projects.manage", "ops.projects.read_all"]);
    finUser = await makeUser("FINANCE", ["finance.read", "finance.edit", "finance.budget.approve"]);
    jobsAdmin = await makeUser("EXECUTIVE", ["platform.jobs.manage"]);
    crmUser = await makeUser("C_AREA", ["crm.read", "crm.edit"]);
    const p = await saveProvider(boss.actor, null, { name: `Sandbox email ${tag}`, kind: "SANDBOX_EMAIL", config: { simulate: "SENT" } });
    sandboxEmailId = p.id;
    await setProviderActive(boss.actor, p.id, true);
  });
  afterAll(async () => {
    await resetSwitches();
  });

  /** A submitted tender with a client company, drawings and a finalized estimate. */
  async function submittedTender(name: string) {
    const company = await createCompany(crmUser.actor, { legalName: `Client ${name} ${tag}` });
    const t = await createTender(est.actor, { closingLocal: new Date(Date.now() + 10 * DAY).toISOString().slice(0, 16), closingTimezone: "UTC", estimatorId: est.user.id, clientCompanyId: company.id, scope: "Interior painting", opportunity: { projectName: `${name} ${tag}`, addressLine1: `${uid()} Harbour Rd`, city: "Toronto" } });
    await uploadTenderDocuments(est.actor, t.id, "DRAWINGS", [{ bytes: pdf(`${name} A-101`), filename: "A-101.pdf" }]);
    await uploadTenderDocuments(est.actor, t.id, "SPECIFICATIONS", [{ bytes: pdf(`${name} spec`), filename: "Spec-09.pdf" }]);
    const r = await createRevision(est.actor, t.id, "CAD");
    await saveDraft(est.actor, r.id, r.version, { currency: "CAD", overheadMode: "PERCENT", overheadValue: "0", markupPercent: "0", manualBidPrice: "250000", lines: [] });
    const fresh = await db.tdrEstimateRevision.findUniqueOrThrow({ where: { id: r.id } });
    await finalizeRevision(est.actor, r.id, fresh.version);
    await setTenderStatus(est.actor, t.id, "SUBMITTED", { revisionId: r.id });
    return { tender: t, company };
  }

  /** Steps 1–4 of the award workflow. */
  async function preparedAward(name: string, opts: { docs?: boolean } = {}) {
    const { tender, company } = await submittedTender(name);
    let a = await startAward(awarder.actor, tender.id);
    if (opts.docs !== false) await uploadAwardDocuments(awarder.actor, a.id, "CLIENT_PO", [{ bytes: pdf(`PO for ${name}`), filename: `PO-${name}.pdf` }]);
    a = await db.tdrAward.findUniqueOrThrow({ where: { id: a.id } });
    a = await saveAwardDetails(awarder.actor, a.id, a.version, { awardedValue: "245000", currency: "CAD", scope: "Interior painting, levels 1-12", clientName: company.legalName, siteName: `${name} ${tag}`, addressLine1: a.addressLine1!, city: "Toronto", clientPoNumber: `PO-${uid()}`, clientPoDate: "2026-12-10" });
    const docs = await listTenderDocuments(est.actor, tender.id);
    a = await saveDocumentSelection(awarder.actor, a.id, a.version, docs.map((d) => d.versions[0].id), null);
    await runDuplicateCheck(awarder.actor, a.id);
    a = await db.tdrAward.findUniqueOrThrow({ where: { id: a.id } });
    return { award: a, tender, company };
  }

  it("missing award documents block confirmation; unauthorized users cannot award", async () => {
    await expect(startAward(est.actor, "x")).rejects.toThrow(/permission/);
    const { award } = await preparedAward("NoDocs", { docs: false });
    await expect(confirmAward(awarder.actor, award.id, award.version, { confirm: true })).rejects.toMatchObject({ code: "VALIDATION", fieldErrors: { documents: expect.stringContaining("client PO") } });
    expect((await db.tdrAward.findUniqueOrThrow({ where: { id: award.id } })).status).toBe("DRAFT");
  });

  it("automations ON: confirmation assigns the reference, queues jobs; the worker hands over to OPS, Finance and CRM exactly once", async () => {
    for (const k of HANDOVER_AUTOMATIONS) await setSwitchRaw(k, true);
    await setSetting(boss.actor, "handover.notify.recipients", { ops: [opsMgr.user.id], finance: [finUser.user.id] });
    const { award, tender, company } = await preparedAward("Auto");
    const r = await confirmAward(awarder.actor, award.id, award.version, { confirm: true });
    expect(r.award.companyReference).toMatch(/^AP-\d{4}-\d{4}$/);
    expect(r.operations.map((o) => o.status)).toEqual(["QUEUED", "QUEUED", "QUEUED", "QUEUED", "QUEUED"]);
    expect((await db.tdrTender.findUniqueOrThrow({ where: { id: tender.id } })).status).toBe("WON");

    // Duplicate confirmation is refused.
    await expect(confirmAward(awarder.actor, award.id, award.version, { confirm: true })).rejects.toMatchObject({ code: "CONFLICT" });

    // Run the queued jobs (worker). DOCUMENT_TRANSFER may run before OPS_PROJECT and is retried, never duplicated.
    for (let i = 0; i < 3; i++) {
      const jobs = await db.integrationJob.findMany({ where: { sourceType: "TdrHandoverOperation", sourceId: { in: r.operations.map((o) => o.id) }, status: "PENDING" } });
      for (const j of jobs) {
        await db.integrationJob.update({ where: { id: j.id }, data: { nextRunAt: new Date() } });
        await runJob(j.id);
      }
    }
    const ops = await db.tdrHandoverOperation.findMany({ where: { awardId: award.id } });
    expect(Object.fromEntries(ops.map((o) => [o.kind, o.status]))).toEqual({ OPS_PROJECT: "SUCCEEDED", DOCUMENT_TRANSFER: "SUCCEEDED", CRM_REGISTRATION: "SUCCEEDED", FINANCE_DELIVERY: "SUCCEEDED", NOTIFICATIONS: "SUCCEEDED" });

    const opsProject = await db.opsProject.findUniqueOrThrow({ where: { sourceTenderId: tender.id }, include: { sites: true, documents: true, members: true, assignments: true, plans: true } });
    expect(opsProject).toMatchObject({ status: "PENDING_SETUP", companyReference: r.award.companyReference });
    expect(opsProject.sites).toHaveLength(1);
    expect(opsProject.documents.map((d) => d.source)).toEqual(["tender-handover", "tender-handover"]);
    expect(opsProject.members.length + opsProject.assignments.length + opsProject.plans.length).toBe(0); // nothing assigned or scheduled automatically
    const fin = await db.finProject.findUniqueOrThrow({ where: { sourceTenderId: tender.id }, include: { clientPos: true, budgets: true } });
    expect(fin).toMatchObject({ status: "SETUP", currency: "CAD", clientCompanyId: company.id, companyReference: r.award.companyReference });
    expect(fin.originalContractValue.toFixed(2)).toBe("245000.00");
    expect(fin.clientPos).toHaveLength(1);
    expect(fin.clientPos[0].fileId).toBeTruthy();
    expect(fin.budgets).toHaveLength(0); // no budgets created automatically
    expect(await db.crmAwardRegistration.count({ where: { sourceKey: `tdr-award:${award.id}` } })).toBe(1);
    const mappings = await db.projectReferenceMapping.findMany({ where: { companyProjectId: r.award.companyProjectId! } });
    expect(mappings.map((m) => m.module).sort()).toEqual(["finance", "ops", "tender"]);
    expect(await db.outboundMessage.count({ where: { sourceType: "TdrAward", sourceId: award.id } })).toBe(2);

    // Duplicate integration event: replaying the OPS receiver creates nothing new.
    const job = await db.integrationJob.findFirstOrThrow({ where: { idempotencyKey: `award:${award.id}:OPS_PROJECT` } });
    const again = await receiveAwardProject(awarder.actor, job.payload as Parameters<typeof receiveAwardProject>[1]);
    expect(again).toMatchObject({ id: opsProject.id, created: false });
    expect(await db.opsProject.count({ where: { sourceTenderId: tender.id } })).toBe(1);

    // Departmental receipts: only the receiving department may acknowledge, once.
    const opsOp = ops.find((o) => o.kind === "OPS_PROJECT")!;
    await expect(acknowledgeReceipt(finUser.actor, opsOp.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await acknowledgeReceipt(opsMgr.actor, opsOp.id, "Received; PM to be assigned");
    await expect(acknowledgeReceipt(opsMgr.actor, opsOp.id)).rejects.toThrow(/already/);
    const receipts = await handoverReceipts(finUser.actor, { department: "FINANCE", companyProjectId: r.award.companyProjectId });
    expect(receipts).toHaveLength(1);
    expect(receipts![0].canAcknowledge).toBe(true);
    for (const k of HANDOVER_AUTOMATIONS) await setSwitchRaw(k, false);
  });

  it("automations OFF: operations wait for a manual run; a partial handover is completed safely in any order", async () => {
    const { award, tender } = await preparedAward("Manual");
    const r = await confirmAward(awarder.actor, award.id, award.version, { confirm: true });
    const byKind = Object.fromEntries(r.operations.map((o) => [o.kind, o]));
    expect(byKind.OPS_PROJECT.status).toBe("WAITING_MANUAL");
    expect(byKind.NOTIFICATIONS.status).toBe("WAITING_MANUAL");
    // Documents before the OPS project exists → fails with a clear reason, nothing created.
    const docOp = await runHandoverOperation(awarder.actor, byKind.DOCUMENT_TRANSFER.id);
    expect(docOp.status).toBe("FAILED");
    expect(docOp.statusReason).toMatch(/Waiting for the Operations project/);
    expect(await db.opsProject.count({ where: { sourceTenderId: tender.id } })).toBe(0);
    expect((await runHandoverOperation(awarder.actor, byKind.OPS_PROJECT.id)).status).toBe("SUCCEEDED");
    expect((await runHandoverOperation(awarder.actor, byKind.DOCUMENT_TRANSFER.id)).status).toBe("SUCCEEDED");
    const opsProject = await db.opsProject.findUniqueOrThrow({ where: { sourceTenderId: tender.id }, include: { documents: true } });
    expect(opsProject.documents).toHaveLength(2);
    // Integration switched off → manual run refused with an explanation; operation stays waiting.
    await setSwitchRaw("integration.c_d.award", false);
    await expect(runHandoverOperation(awarder.actor, byKind.FINANCE_DELIVERY.id)).rejects.toMatchObject({ code: "SWITCH_DISABLED" });
    await setSwitchRaw("integration.c_d.award", true);
    expect((await runHandoverOperation(awarder.actor, byKind.FINANCE_DELIVERY.id)).status).toBe("SUCCEEDED");
    await expect(runHandoverOperation(awarder.actor, byKind.FINANCE_DELIVERY.id)).rejects.toThrow(/succeeded/);
  });

  it("suspended jobs (integration OFF / emergency shutdown) are never replayed silently; an authorized user resumes them", async () => {
    for (const k of HANDOVER_AUTOMATIONS) await setSwitchRaw(k, true);
    const { award } = await preparedAward("Suspend");
    const r = await confirmAward(awarder.actor, award.id, award.version, { confirm: true });
    const finOp = r.operations.find((o) => o.kind === "FINANCE_DELIVERY")!;
    const opsOp = r.operations.find((o) => o.kind === "OPS_PROJECT")!;
    // Integration OFF at run time → suspended.
    await setSwitchRaw("integration.c_d.award", false);
    await runJob(finOp.jobId!);
    expect((await db.integrationJob.findUniqueOrThrow({ where: { id: finOp.jobId! } })).status).toBe("SUSPENDED");
    expect((await db.tdrHandoverOperation.findUniqueOrThrow({ where: { id: finOp.id } })).status).toBe("SUSPENDED");
    // Emergency shutdown during execution → suspended as well.
    await setSwitchRaw("global.automation_shutdown", true);
    await runJob(opsOp.jobId!);
    expect((await db.integrationJob.findUniqueOrThrow({ where: { id: opsOp.jobId! } })).suspendedReason).toMatch(/emergency/i);
    // Reactivation does NOT replay them.
    await setSwitchRaw("global.automation_shutdown", false);
    await setSwitchRaw("integration.c_d.award", true);
    await runWorkerCycle();
    expect((await db.integrationJob.findUniqueOrThrow({ where: { id: finOp.jobId! } })).status).toBe("SUSPENDED");
    // Only an authorized user resumes.
    await expect(resumeJob(est.actor, finOp.jobId!)).rejects.toThrow(/permission/);
    expect((await resumeJob(jobsAdmin.actor, finOp.jobId!))?.status).toBe("SUCCEEDED");
    expect((await db.tdrHandoverOperation.findUniqueOrThrow({ where: { id: finOp.id } })).status).toBe("SUCCEEDED");
    await cancelJob(jobsAdmin.actor, opsOp.jobId!, "Will be run manually");
    expect((await db.tdrHandoverOperation.findUniqueOrThrow({ where: { id: opsOp.id } })).status).toBe("WAITING_MANUAL");
    await expect(retryJob(jobsAdmin.actor, opsOp.jobId!)).rejects.toThrow(/cancelled/);
    for (const k of HANDOVER_AUTOMATIONS) await setSwitchRaw(k, false);
  });

  it("concurrent confirmations: exactly one succeeds; cancelled awards keep their history and allow a new award", async () => {
    const { award, tender } = await preparedAward("Race");
    const results = await Promise.allSettled([confirmAward(awarder.actor, award.id, award.version, { confirm: true }), confirmAward(awarder.actor, award.id, award.version, { confirm: true })]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.companyProject.count({ where: { title: `Race ${tag}` } })).toBe(1);
    const confirmed = await db.tdrAward.findUniqueOrThrow({ where: { id: award.id } });
    await expect(cancelAward(est.actor, award.id, "Client withdrew")).rejects.toThrow(/permission/);
    await cancelAward(awarder.actor, award.id, "Client withdrew the award");
    const after = await getAward(awarder.actor, award.id);
    expect(after.status).toBe("CANCELLED");
    expect(after.companyReference).toBe(confirmed.companyReference); // reference kept (never reused)
    expect(after.operations.every((o) => ["CANCELLED", "SKIPPED"].includes(o.status))).toBe(true);
    expect((await db.tdrTender.findUniqueOrThrow({ where: { id: tender.id } })).status).toBe("SUBMITTED");
    const again = await startAward(awarder.actor, tender.id);
    expect(again.id).not.toBe(award.id);
    expect(await db.tdrAward.count({ where: { tenderId: tender.id } })).toBe(2);
  });

  it("possible duplicates and overlapping awards require an explicit reason", async () => {
    const { award, tender } = await preparedAward("Overlap");
    await confirmAward(awarder.actor, award.id, award.version, { confirm: true });
    // Second contractor on the same opportunity is awarded too → overlap
    const company = await createCompany(crmUser.actor, { legalName: `Other GC ${tag}` });
    const t2 = await createTender(est.actor, { closingLocal: new Date(Date.now() + 9 * DAY).toISOString().slice(0, 16), closingTimezone: "UTC", estimatorId: est.user.id, clientCompanyId: company.id, opportunityId: tender.opportunityId });
    const rev = await createRevision(est.actor, t2.id, "CAD");
    await saveDraft(est.actor, rev.id, rev.version, { currency: "CAD", overheadMode: "PERCENT", overheadValue: "0", markupPercent: "0", manualBidPrice: "1000", lines: [] });
    await finalizeRevision(est.actor, rev.id, (await db.tdrEstimateRevision.findUniqueOrThrow({ where: { id: rev.id } })).version);
    await setTenderStatus(est.actor, t2.id, "SUBMITTED", { revisionId: rev.id });
    let a2 = await startAward(awarder.actor, t2.id);
    await uploadAwardDocuments(awarder.actor, a2.id, "AWARD_LETTER", [{ bytes: pdf("letter"), filename: "letter.pdf" }]);
    a2 = await db.tdrAward.findUniqueOrThrow({ where: { id: a2.id } });
    a2 = await saveAwardDetails(awarder.actor, a2.id, a2.version, { awardedValue: "1000", currency: "CAD", scope: "Exterior package", clientName: company.legalName, addressLine1: award.addressLine1, city: "Toronto" });
    const check = await runDuplicateCheck(awarder.actor, a2.id);
    expect(check.overlappingAwards.map((o) => o.awardId)).toContain(award.id);
    a2 = await db.tdrAward.findUniqueOrThrow({ where: { id: a2.id } });
    await expect(confirmAward(awarder.actor, a2.id, a2.version, { confirm: true })).rejects.toMatchObject({ fieldErrors: { duplicateOverrideReason: expect.any(String) } });
    const ok = await confirmAward(awarder.actor, a2.id, a2.version, { confirm: true, duplicateOverrideReason: "Separate exterior package for a different contractor" });
    expect(ok.award.duplicateOverrideReason).toMatch(/exterior/);
  });

  it("outbound messages: rejected → bounded retries; uncertain → never resent until reconciled; no provider → failed", async () => {
    const mk = async (k: string) => (await db.$transaction((tx) => queueMessage(tx, { idempotencyKey: `test:${tag}:${k}`, correlationId: "c", channel: "EMAIL", automationKey: null, toAddress: "someone@test.local", subject: "s", body: "b", source: { module: "platform", type: "Test", id: k } }))).message;
    // Uncertain
    await saveProvider(boss.actor, sandboxEmailId, { name: `Sandbox email ${tag}`, kind: "SANDBOX_EMAIL", config: { simulate: "UNCERTAIN" } });
    const m1 = await mk("uncertain");
    expect((await sendMessage(m1.id))?.status).toBe("UNCERTAIN");
    expect(await sendMessage(m1.id)).toBeNull(); // not claimable: no blind resend
    await expect(reconcileMessage(jobsAdmin.actor, m1.id, "NOT_DELIVERED", "")).rejects.toThrow(/note|verified/i);
    await saveProvider(boss.actor, sandboxEmailId, { name: `Sandbox email ${tag}`, kind: "SANDBOX_EMAIL", config: { simulate: "SENT" } });
    await reconcileMessage(jobsAdmin.actor, m1.id, "NOT_DELIVERED", "Checked provider log: not received");
    expect((await sendMessage(m1.id))?.status).toBe("SENT");
    expect((await db.outboundMessage.findUniqueOrThrow({ where: { id: m1.id } })).attempts).toBe(2);
    // Duplicate queueing is idempotent
    expect((await db.$transaction((tx) => queueMessage(tx, { idempotencyKey: `test:${tag}:uncertain`, correlationId: "c", channel: "EMAIL", automationKey: null, toAddress: "x@test.local", body: "b", source: { module: "platform", type: "Test", id: "x" } }))).created).toBe(false);
    // Rejected (retryable) → requeued until maxAttempts, then FAILED
    await saveProvider(boss.actor, sandboxEmailId, { name: `Sandbox email ${tag}`, kind: "SANDBOX_EMAIL", config: { simulate: "REJECTED" } });
    const m2 = await mk("rejected");
    for (let i = 0; i < 3; i++) {
      await db.outboundMessage.update({ where: { id: m2.id }, data: { nextAttemptAt: new Date() } });
      await sendMessage(m2.id);
    }
    expect(await db.outboundMessage.findUniqueOrThrow({ where: { id: m2.id } })).toMatchObject({ status: "FAILED", attempts: 3 });
    // No active SMS provider → FAILED with explanation
    const sms = (await db.$transaction((tx) => queueMessage(tx, { idempotencyKey: `test:${tag}:sms`, correlationId: "c", channel: "SMS", automationKey: null, toAddress: "+15555550100", body: "b", source: { module: "platform", type: "Test", id: "s" } }))).message;
    await db.provider.updateMany({ where: { channel: "SMS" }, data: { active: false } });
    expect(await sendMessage(sms.id)).toMatchObject({ status: "FAILED", lastError: expect.stringMatching(/No active sms provider/i) });
    await saveProvider(boss.actor, sandboxEmailId, { name: `Sandbox email ${tag}`, kind: "SANDBOX_EMAIL", config: { simulate: "SENT" } });
  });

  it("provider credentials are encrypted at rest and never returned; only the CEO configures providers", async () => {
    await expect(saveProvider(jobsAdmin.actor, null, { name: "x", kind: "SANDBOX_SMS", config: {} })).rejects.toThrow(/CEO|permission/i);
    await expect(saveProvider(boss.actor, null, { name: `Zoho ${tag}`, kind: "ZOHO_MAIL", config: { username: "a@b.c", fromAddress: "a@b.c" } })).rejects.toMatchObject({ fieldErrors: { secret: expect.any(String) } });
    const p = await saveProvider(boss.actor, null, { name: `Zoho ${tag}`, kind: "ZOHO_MAIL", config: { username: "noreply@ashrah.test", fromAddress: "noreply@ashrah.test" }, secret: "s3cret-app-password" });
    expect(JSON.stringify(p)).not.toContain("s3cret");
    expect(p.hasSecret).toBe(true);
    const row = await db.provider.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.secretEnc).not.toContain("s3cret");
    expect(decryptSecret(row.secretEnc!)).toBe("s3cret-app-password");
    expect(JSON.stringify(await listProviders(jobsAdmin.actor))).not.toContain("s3cret");
    const audit = await db.auditLog.findFirst({ where: { entityId: p.id, action: "provider.create" } });
    expect(JSON.stringify(audit, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain("s3cret");
    // Keeping the secret when the field is left empty
    await saveProvider(boss.actor, p.id, { name: `Zoho ${tag} renamed`, kind: "ZOHO_MAIL", config: { username: "noreply@ashrah.test", fromAddress: "noreply@ashrah.test" } });
    expect(decryptSecret((await db.provider.findUniqueOrThrow({ where: { id: p.id } })).secretEnc!)).toBe("s3cret-app-password");
  });

  it("tender reminders: skipped while the automation is OFF, delivered once when ON, never sent hours late", async () => {
    const rule = await upsertRule(boss.actor, null, { name: `5 min ${tag}`, kind: "SUBMISSION", offsetMinutes: 5, channel: "EMAIL", notifyEstimator: true, extraUserIds: [] });
    try {
      const mkDue = async (minutesAgo: number) => {
        const t = await createTender(est.actor, { closingLocal: new Date(Date.now() + 3 * DAY).toISOString().slice(0, 16), closingTimezone: "UTC", estimatorId: est.user.id, opportunity: { projectName: `Reminder ${uid()} ${tag}` } });
        const r = await db.tdrReminder.findFirstOrThrow({ where: { tenderId: t.id, ruleId: rule.id } });
        await db.tdrReminder.update({ where: { id: r.id }, data: { dueAt: new Date(Date.now() - minutesAgo * 60_000) } });
        return r.id;
      };
      const off = await mkDue(1);
      await dispatchDueReminders();
      expect(await db.tdrReminder.findUniqueOrThrow({ where: { id: off } })).toMatchObject({ status: "SKIPPED", statusReason: expect.stringMatching(/switched off/) });
      await setSwitchRaw("automation.tender.deadline_reminders", true);
      const on = await mkDue(1);
      const stale = await mkDue(7 * 60);
      await runWorkerCycle();
      expect((await db.tdrReminder.findUniqueOrThrow({ where: { id: on } })).status).toBe("SENT");
      expect((await db.tdrReminder.findUniqueOrThrow({ where: { id: stale } })).status).toBe("SKIPPED");
      await runWorkerCycle();
      expect(await db.outboundMessage.count({ where: { sourceType: "TdrReminder", sourceId: on } })).toBe(1);
    } finally {
      await setSwitchRaw("automation.tender.deadline_reminders", false);
      await upsertRule(boss.actor, rule.id, { name: `5 min ${tag}`, kind: "SUBMISSION", offsetMinutes: 5, channel: "EMAIL", notifyEstimator: true, extraUserIds: [], active: false });
    }
  });

  it("D → A: approved operational scope reaches OPS by automation or manual send, exactly once", async () => {
    const { award, tender } = await preparedAward("Scope");
    const r = await confirmAward(awarder.actor, award.id, award.version, { confirm: true });
    await runHandoverOperation(awarder.actor, r.operations.find((o) => o.kind === "OPS_PROJECT")!.id);
    await runHandoverOperation(awarder.actor, r.operations.find((o) => o.kind === "FINANCE_DELIVERY")!.id);
    const fin = await db.finProject.findUniqueOrThrow({ where: { sourceTenderId: tender.id } });
    await activateFinProject(finUser.actor, fin.id);
    // Automation OFF → NOT_SENT, manual send
    const co1 = await createChangeOrder(finUser.actor, fin.id, { title: "Extra stairwell", kind: "ADDITION", amount: "5000", operationalScope: "Paint stairwell C, levels 1-4" });
    await decideChangeOrder(boss.actor, co1.id, "APPROVED");
    expect((await db.finChangeOrder.findUniqueOrThrow({ where: { id: co1.id } })).opsTransferStatus).toBe("NOT_SENT");
    await sendChangeOrderToOps(finUser.actor, co1.id);
    expect((await db.finChangeOrder.findUniqueOrThrow({ where: { id: co1.id } })).opsTransferStatus).toBe("SENT");
    await expect(sendChangeOrderToOps(finUser.actor, co1.id)).rejects.toThrow(/Already received/);
    // Automation ON → queued and delivered by the worker
    await setSwitchRaw("automation.finance.change_order_transfer", true);
    const co2 = await createChangeOrder(finUser.actor, fin.id, { title: "Deduct level 12", kind: "DEDUCTION", amount: "2000", operationalScope: "Level 12 removed from scope" });
    await decideChangeOrder(boss.actor, co2.id, "APPROVED");
    const c2 = await db.finChangeOrder.findUniqueOrThrow({ where: { id: co2.id } });
    expect(c2.opsTransferStatus).toBe("QUEUED");
    await runJob(c2.opsTransferJobId!);
    await setSwitchRaw("automation.finance.change_order_transfer", false);
    const ops = await db.opsProject.findUniqueOrThrow({ where: { sourceTenderId: tender.id }, include: { scopeChanges: true } });
    expect(ops.scopeChanges.map((s) => s.reference).sort()).toEqual(["CO-1", "CO-2"]);
    expect(JSON.stringify(ops.scopeChanges)).not.toMatch(/5000|2000/); // amounts never cross to OPS
    // A financial project without a company reference cannot send
    const loose = await createFinProject(finUser.actor, { name: `Loose ${tag}`, currency: "CAD", originalContractValue: "100" });
    await activateFinProject(finUser.actor, loose.id);
    const co3 = await createChangeOrder(finUser.actor, loose.id, { title: "x scope", kind: "ADDITION", amount: "1", operationalScope: "Something" });
    await decideChangeOrder(boss.actor, co3.id, "APPROVED");
    await expect(sendChangeOrderToOps(finUser.actor, co3.id)).rejects.toThrow(/permanent company reference/);
  });
});
