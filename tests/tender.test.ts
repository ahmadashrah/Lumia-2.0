import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "@/lib/db";
import { createCompany } from "@/modules/crm/companies";
import { createContact } from "@/modules/crm/contacts";
import { tendersForCompany } from "@/modules/crm/related";
import { createTender, updateTender, setTenderStatus, getTender, listTenders } from "@/modules/tender/tenders";
import { upsertRule, listReminders } from "@/modules/tender/reminders";
import { createRevision, saveDraft, finalizeRevision, getEstimate } from "@/modules/tender/estimates";
import { uploadTenderDocuments, listTenderDocuments } from "@/modules/tender/documents";
import { calendarEvents, deadlineBoard, countdown } from "@/modules/tender/calendar";
import { calculateEstimate } from "@/modules/tender/calc";
import { tenderSearch, canAccessTenderFile } from "@/modules/tender/interface";
import { makeUser, resetSwitches, setSwitchRaw, uid } from "./helpers";

const pdf = (s: string) => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);
const DAY = 86_400_000;
/** "YYYY-MM-DDTHH:mm" wall-clock in UTC — used with timezone "UTC" so expectations are exact. */
const utcLocal = (d: Date) => d.toISOString().slice(0, 16);

describe("Tender & Estimating — System C", () => {
  let est: Awaited<ReturnType<typeof makeUser>>;
  let editor: Awaited<ReturnType<typeof makeUser>>;
  let reader: Awaited<ReturnType<typeof makeUser>>;
  let admin: Awaited<ReturnType<typeof makeUser>>;
  let crm: Awaited<ReturnType<typeof makeUser>>;
  const tag = uid();
  let ruleId: string;

  beforeAll(async () => {
    await resetSwitches();
    est = await makeUser("ESTIMATOR", ["tender.read", "tender.edit", "tender.estimate.edit", "crm.read"]);
    editor = await makeUser("MANAGER", ["tender.read", "tender.edit"]);
    reader = await makeUser("FINANCE", ["tender.read"]);
    admin = await makeUser("EXECUTIVE", ["tender.read", "tender.reminders.manage"]);
    crm = await makeUser("C_AREA", ["crm.read", "crm.edit"]);
    const rule = await upsertRule(admin.actor, null, { name: `24h before ${tag}`, kind: "SUBMISSION", offsetMinutes: 1440, channel: "EMAIL", notifyEstimator: true, extraUserIds: [] });
    ruleId = rule.id;
  });
  afterAll(async () => {
    if (ruleId) await upsertRule(admin.actor, ruleId, { name: `24h before ${tag}`, kind: "SUBMISSION", offsetMinutes: 1440, channel: "EMAIL", notifyEstimator: true, extraUserIds: [], active: false });
    await resetSwitches();
  });

  const base = (closing: Date, extra: Record<string, unknown> = {}) => ({ closingLocal: utcLocal(closing), closingTimezone: "UTC", estimatorId: est.user.id, ...extra });

  it("deny by default: reader cannot create, users without tender access cannot list; denial audited", async () => {
    await expect(createTender(reader.actor, { ...base(new Date(Date.now() + 5 * DAY)), opportunity: { projectName: `Nope ${tag}` } })).rejects.toThrow(/permission/);
    const field = await makeUser("FIELD", ["ops.field.use"]);
    await expect(listTenders(field.actor)).rejects.toThrow(/permission/);
    expect(await db.auditLog.count({ where: { actorUserId: field.user.id, module: "tender", result: "DENIED" } })).toBe(1);
    await expect(createRevision(editor.actor, "x", "CAD")).rejects.toThrow(/permission/);
  });

  it("multiple contractors bid on one project: separate tenders, documents and pricing; duplicates need a reason", async () => {
    const gc1 = await createCompany(crm.actor, { legalName: `Alpha General ${tag}` });
    const gc2 = await createCompany(crm.actor, { legalName: `Bravo Builders ${tag}` });
    const close = new Date(Date.now() + 10 * DAY);
    const t1 = await createTender(est.actor, { ...base(close), clientCompanyId: gc1.id, opportunity: { projectName: `Harbour Tower ${tag}`, addressLine1: `${tag} Main St`, city: "Vancouver" } });
    expect(t1.code).toMatch(/^T-\d{4}-\d{4}$/);
    // Same project described again → flagged as possibly existing
    await expect(createTender(est.actor, { ...base(close), clientCompanyId: gc2.id, opportunity: { projectName: `harbour  tower ${tag}`, addressLine1: `${tag} Main St.`, city: "Vancouver" } })).rejects.toMatchObject({ code: "CONFLICT", fieldErrors: { opportunityOverrideReason: expect.stringContaining(t1.code) } });
    // Second contractor on the existing opportunity
    const t2 = await createTender(est.actor, { ...base(close), clientCompanyId: gc2.id, opportunityId: t1.opportunityId });
    expect(t2.opportunityId).toBe(t1.opportunityId);
    expect(t2.code).not.toBe(t1.code);
    // Same contractor twice → needs reason
    await expect(createTender(est.actor, { ...base(close), clientCompanyId: gc1.id, opportunityId: t1.opportunityId })).rejects.toMatchObject({ code: "CONFLICT", fieldErrors: { duplicateOverrideReason: expect.stringContaining(t1.code) } });
    const t3 = await createTender(est.actor, { ...base(close), clientCompanyId: gc1.id, opportunityId: t1.opportunityId, duplicateOverrideReason: "Separate scope package: exterior coatings" });
    expect((await db.auditLog.findFirst({ where: { entityId: t3.id, action: "tender.create" } }))?.reason).toMatch(/Second invitation/);

    // Documents are kept per tender
    await uploadTenderDocuments(est.actor, t1.id, "DRAWINGS", [{ bytes: pdf("A-101 rev0"), filename: "A-101.pdf" }]);
    const up = await uploadTenderDocuments(est.actor, t1.id, "DRAWINGS", [{ bytes: pdf("A-101 rev1"), filename: "A-101.pdf" }, { bytes: Buffer.from("MZ binary"), filename: "virus.exe" }]);
    expect(up[0]).toMatchObject({ ok: true, version: 2 });
    expect(up[1].ok).toBe(false); // bad file reported, good file kept
    await uploadTenderDocuments(est.actor, t2.id, "DRAWINGS", [{ bytes: pdf("Bravo set"), filename: "A-101.pdf" }]);
    const d1 = await listTenderDocuments(reader.actor, t1.id);
    const d2 = await listTenderDocuments(reader.actor, t2.id);
    expect(d1).toHaveLength(1);
    expect(d1[0].versions.map((v) => v.version)).toEqual([2, 1]);
    expect(d2[0].versions).toHaveLength(1);
    expect(await canAccessTenderFile(reader.actor, d1[0].versions[0].fileId)).toBe(true);
    const outsider = await makeUser("FIELD", ["ops.field.use"]);
    expect(await canAccessTenderFile(outsider.actor, d1[0].versions[0].fileId)).toBe(false);

    // Pricing kept separate per contractor
    const r1 = await createRevision(est.actor, t1.id, "CAD");
    await saveDraft(est.actor, r1.id, r1.version, { currency: "CAD", overheadMode: "PERCENT", overheadValue: "0", markupPercent: "0", manualBidPrice: "1000", lines: [] });
    const r2 = await createRevision(est.actor, t2.id, "CAD");
    await saveDraft(est.actor, r2.id, r2.version, { currency: "CAD", overheadMode: "PERCENT", overheadValue: "0", markupPercent: "0", manualBidPrice: "1200", lines: [] });
    const v = await getTender(reader.actor, t1.id);
    expect(v.estimates).toHaveLength(1);
    expect(v.opportunity.tenders.map((x) => x.id).sort()).toEqual([t1.id, t2.id, t3.id].sort());

    // CRM company page shows the tenders through the C → B interface; unavailable (null) when switched off
    expect((await tendersForCompany(crm.actor, gc1.id))!.map((t) => t.id).sort()).toEqual([t1.id, t3.id].sort());
    await setSwitchRaw("integration.b_c.award_info", false);
    expect(await tendersForCompany(crm.actor, gc1.id)).toBeNull();
    await setSwitchRaw("integration.b_c.award_info", true);
    expect((await tenderSearch(reader.actor, `Harbour Tower ${tag}`)).length).toBe(3);
    expect(await tenderSearch(outsider.actor, `Harbour Tower ${tag}`)).toEqual([]);
  });

  it("client estimator must work for the client company; CRM lookup OFF blocks client changes but not the tender", async () => {
    const gc = await createCompany(crm.actor, { legalName: `Charlie Const ${tag}` });
    const other = await createCompany(crm.actor, { legalName: `Delta Const ${tag}` });
    const person = await createContact(crm.actor, { firstName: "Est", lastName: `Imator${tag}`, companyId: other.id });
    const close = new Date(Date.now() + 7 * DAY);
    await expect(createTender(est.actor, { ...base(close), clientCompanyId: gc.id, clientContactId: person.id, opportunity: { projectName: `Mismatch ${tag}` } })).rejects.toMatchObject({ fieldErrors: { clientContactId: expect.stringContaining("works for") } });
    await setSwitchRaw("integration.b_c.client_lookup", false);
    await expect(createTender(est.actor, { ...base(close), clientCompanyId: gc.id, opportunity: { projectName: `Lookup off ${tag}` } })).rejects.toThrow(/switched off/);
    const t = await createTender(est.actor, { ...base(close), opportunity: { projectName: `No client yet ${tag}` } });
    const v = await getTender(reader.actor, t.id);
    expect(v.crmAvailable).toBe(false);
    await setSwitchRaw("integration.b_c.client_lookup", true);
    // Estimator must hold tender access
    const noAccess = await makeUser("MANAGER", ["ops.access"]);
    await expect(createTender(est.actor, { ...base(close), estimatorId: noAccess.user.id, opportunity: { projectName: `Bad est ${tag}` } })).rejects.toMatchObject({ fieldErrors: { estimatorId: expect.any(String) } });
  });

  it("ambiguous, non-existent and invalid timezone values are rejected with a clear choice; resolved instants are exact", async () => {
    const opp = { projectName: `TZ project ${tag}` };
    // 2026-11-01 01:30 happens twice in Toronto (EDT −4, then EST −5)
    await expect(createTender(est.actor, { closingLocal: "2026-11-01T01:30", closingTimezone: "America/Toronto", opportunity: opp })).rejects.toMatchObject({ code: "VALIDATION", fieldErrors: { closingAmbiguity: expect.stringContaining("happens twice") } });
    // 2026-03-08 02:30 does not exist in Toronto
    await expect(createTender(est.actor, { closingLocal: "2026-03-08T02:30", closingTimezone: "America/Toronto", opportunity: opp })).rejects.toMatchObject({ fieldErrors: { closingLocal: expect.stringContaining("does not exist") } });
    await expect(createTender(est.actor, { closingLocal: "2026-12-20T14:00", closingTimezone: "Mars/Olympus", opportunity: opp })).rejects.toMatchObject({ fieldErrors: { closingTimezone: expect.any(String) } });
    const later = await createTender(est.actor, { closingLocal: "2026-11-01T01:30", closingTimezone: "America/Toronto", closingAmbiguity: "LATER", opportunity: opp, opportunityOverrideReason: "test" + tag });
    expect(later.closingAt.toISOString()).toBe("2026-11-01T06:30:00.000Z");
    const t = await createTender(est.actor, { closingLocal: "2027-01-15T14:00", closingTimezone: "America/Toronto", opportunityId: later.opportunityId });
    expect(t.closingAt.toISOString()).toBe("2027-01-15T19:00:00.000Z");
    expect(t.closingLocal).toBe("2027-01-15T14:00");
  });

  it("changed deadlines cancel obsolete reminders and schedule recalculated ones; terminal statuses cancel all", async () => {
    const close = new Date(Math.floor((Date.now() + 10 * DAY) / 60_000) * 60_000);
    const t = await createTender(est.actor, { ...base(close), opportunity: { projectName: `Reminders ${tag}` } });
    const mine = async () => (await listReminders(reader.actor, t.id)).filter((r) => r.ruleId === ruleId);
    let rs = await mine();
    expect(rs.filter((r) => r.status === "SCHEDULED")).toHaveLength(1);
    expect(rs[0].dueAt.getTime()).toBe(close.getTime() - DAY);
    expect(rs[0].recipientUserId).toBe(est.user.id);

    const newClose = new Date(close.getTime() + 2 * DAY);
    const updated = await updateTender(editor.actor, t.id, t.version, base(newClose));
    rs = await mine();
    expect(rs.find((r) => r.status === "CANCELLED")?.statusReason).toBe("Deadline changed");
    expect(rs.filter((r) => r.status === "SCHEDULED").map((r) => r.dueAt.getTime())).toEqual([newClose.getTime() - DAY]);
    expect(await db.auditLog.count({ where: { entityId: t.id, action: "tender.deadline_change" } })).toBe(1);
    // Stale edit rejected
    await expect(updateTender(editor.actor, t.id, t.version, base(close))).rejects.toThrow(/changed by someone else/);
    // Unchanged deadline → no churn
    await updateTender(editor.actor, t.id, updated.version, base(newClose, { notes: "Bid bond required" }));
    expect((await mine()).filter((r) => r.status === "SCHEDULED")).toHaveLength(1);
    expect((await mine())).toHaveLength(2);

    // Deadline within the reminder window → nothing to schedule (no reminders in the past)
    const soon = await createTender(est.actor, { ...base(new Date(Date.now() + 3600_000)), opportunityId: t.opportunityId, duplicateOverrideReason: undefined });
    expect((await listReminders(reader.actor, soon.id)).filter((r) => r.ruleId === ruleId)).toHaveLength(0);

    await expect(setTenderStatus(editor.actor, t.id, "DECLINED")).rejects.toMatchObject({ fieldErrors: { reason: expect.any(String) } });
    await setTenderStatus(editor.actor, t.id, "DECLINED", { reason: "Schedule conflict" });
    rs = await mine();
    expect(rs.every((r) => r.status === "CANCELLED")).toBe(true);
    expect(rs.find((r) => r.statusReason?.startsWith("Tender declined"))).toBeTruthy();
    await expect(setTenderStatus(editor.actor, t.id, "IN_PROGRESS", { reason: "x" })).rejects.toThrow(/cannot be moved/);
    await expect(updateTender(editor.actor, t.id, 99, base(newClose))).rejects.toThrow(/no longer be edited/);
  });

  it("estimates: revisions, calculation incl. zero values, FINAL immutability, submission records the submitted price", async () => {
    const t = await createTender(est.actor, { ...base(new Date(Date.now() + 9 * DAY)), opportunity: { projectName: `Estimate ${tag}` } });
    await expect(createRevision(est.actor, t.id)).rejects.toMatchObject({ fieldErrors: { currency: "Required" } });
    const r1 = await createRevision(est.actor, t.id, "CAD");
    expect((await getTender(reader.actor, t.id)).status).toBe("IN_PROGRESS"); // estimate started
    await expect(finalizeRevision(est.actor, r1.id, r1.version)).rejects.toThrow(/Add estimate lines/);
    await expect(saveDraft(est.actor, r1.id, r1.version, { currency: "CAD", overheadMode: "PERCENT", overheadValue: "10", markupPercent: "abc", lines: [] })).rejects.toThrow(/Markup/);
    await expect(saveDraft(est.actor, r1.id, r1.version, { currency: "CAD", overheadMode: "PERCENT", overheadValue: "10", markupPercent: "5", lines: [{ category: "LABOUR", description: "x", quantity: "-1", unitCost: "1" }] })).rejects.toThrow(/Quantity/);
    const saved = await saveDraft(est.actor, r1.id, r1.version, {
      currency: "CAD", overheadMode: "PERCENT", overheadValue: "10", markupPercent: "15",
      lines: [
        { category: "LABOUR", description: "Painters", quantity: "120", unit: "h", unitCost: "65.50" },
        { category: "MATERIALS", description: "Primer", quantity: "33.333", unit: "gal", unitCost: "41.99" },
        { category: "EQUIPMENT", description: "Lift", quantity: "0", unit: "day", unitCost: "350" },
        { category: "SUBCONTRACTOR", description: "Caulking", quantity: "1", unitCost: "2500" },
      ],
    });
    await expect(saveDraft(est.actor, r1.id, r1.version, { currency: "CAD", overheadMode: "PERCENT", overheadValue: "0", markupPercent: "0", lines: [] })).rejects.toThrow(/changed by someone else/);
    const fin = await finalizeRevision(est.actor, r1.id, saved.version);
    // 7860.00 + 1399.65 (33.333×41.99 = 1399.65267) + 0 + 2500 = 11759.65; overhead 10% = 1175.965 → 1175.96 (half-even)
    const expected = calculateEstimate({ lines: [{ category: "LABOUR", quantity: "120", unitCost: "65.50" }, { category: "MATERIALS", quantity: "33.333", unitCost: "41.99" }, { category: "EQUIPMENT", quantity: "0", unitCost: "350" }, { category: "SUBCONTRACTOR", quantity: "1", unitCost: "2500" }], overheadMode: "PERCENT", overheadValue: "10", markupPercent: "15" });
    expect(fin.directCost?.toFixed(2)).toBe("11759.65");
    expect(fin.directCost?.toFixed(2)).toBe(expected.directCost.toFixed(2));
    expect(fin.overheadAmount?.toFixed(2)).toBe("1175.96"); // 1175.965 rounds half-to-even
    expect(fin.totalCost?.toFixed(2)).toBe("12935.61");
    expect(fin.bidPrice?.toFixed(2)).toBe(expected.bidPrice.toFixed(2));
    expect(fin.status).toBe("FINAL");
    await expect(saveDraft(est.actor, r1.id, fin.version, { currency: "CAD", overheadMode: "PERCENT", overheadValue: "0", markupPercent: "0", lines: [] })).rejects.toThrow(/finalized/);

    // New revision copies the lines; old revision untouched
    const r2 = await createRevision(est.actor, t.id);
    const e2 = await getEstimate(reader.actor, r2.id);
    expect(e2.revision).toBe(2);
    expect(e2.lines).toHaveLength(4);
    expect(e2.currency).toBe("CAD");

    // Zero values: margin is n/a, never a division error
    const zero = calculateEstimate({ lines: [], overheadMode: "FIXED", overheadValue: "0", markupPercent: "0", manualBidPrice: "0" });
    expect(zero.bidPrice.toFixed(2)).toBe("0.00");
    expect(zero.marginPercent).toBeNull();
    expect(zero.effectiveMarkupPercent).toBeNull();

    // Submission: needs a FINAL revision and estimate permission; WON only through award workflow
    await expect(setTenderStatus(est.actor, t.id, "SUBMITTED", { revisionId: r2.id })).rejects.toThrow(/finalized/);
    await expect(setTenderStatus(editor.actor, t.id, "SUBMITTED", { revisionId: r1.id })).rejects.toThrow(/estimate permission/);
    const sub = await setTenderStatus(est.actor, t.id, "SUBMITTED", { revisionId: r1.id });
    expect(sub.submittedPrice?.toFixed(2)).toBe(fin.bidPrice?.toFixed(2));
    expect(sub.submittedCurrency).toBe("CAD");
    await expect(setTenderStatus(est.actor, t.id, "WON")).rejects.toThrow(/award workflow/);
    await expect(setTenderStatus(est.actor, t.id, "LOST")).rejects.toMatchObject({ fieldErrors: { reason: expect.any(String) } });
    await setTenderStatus(est.actor, t.id, "LOST", { reason: "Price — 4% above low bid" });
    await expect(createRevision(est.actor, t.id)).rejects.toThrow(/only be revised/);
    const log = await db.tdrStatusChange.findMany({ where: { tenderId: t.id }, orderBy: { changedAt: "asc" } });
    expect(log.map((l) => l.toStatus)).toEqual(["IN_PROGRESS", "SUBMITTED", "LOST"]);
  });

  it("calendar: closings and site visits in range, overdue open tenders, countdown text", async () => {
    const now = new Date();
    const past = await createTender(est.actor, { ...base(new Date(now.getTime() - 2 * DAY)), siteVisitLocal: utcLocal(new Date(now.getTime() - 4 * DAY)), opportunity: { projectName: `Overdue ${tag}` } });
    const ev = await calendarEvents(reader.actor, new Date(now.getTime() - 5 * DAY), new Date(now.getTime() + DAY), now);
    const mine = ev.filter((e) => e.tenderId === past.id);
    expect(mine.map((e) => e.kind).sort()).toEqual(["CLOSING", "SITE_VISIT"]);
    expect(mine.find((e) => e.kind === "CLOSING")?.overdue).toBe(true);
    const board = await deadlineBoard(reader.actor, now);
    expect(board.overdue.some((r) => r.id === past.id)).toBe(true);
    expect(countdown(2 * DAY + 4 * 3600_000 + 5)).toBe("2d 4h");
    expect(countdown(-(3 * 3600_000 + 12 * 60_000))).toBe("overdue by 3h 12m");
  });

  it("module switch OFF blocks every tender entry point", async () => {
    await setSwitchRaw("module.tender", false);
    try {
      await expect(listTenders(reader.actor)).rejects.toThrow(/switched off|disabled/i);
      expect(await tenderSearch(reader.actor, "Harbour")).toEqual([]);
    } finally {
      await setSwitchRaw("module.tender", true);
    }
  });
});
