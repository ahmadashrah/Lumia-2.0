import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "@/lib/db";
import { createFinProject, updateFinProject, activateFinProject, closeoutFinProject, getProjectFinancials, createChangeOrder, decideChangeOrder, addClientPo, listFinProjects } from "@/modules/finance/projects";
import { createBudgetRevision, saveBudgetDraft, approveBudgetRevision } from "@/modules/finance/budgets";
import { createInternalPo, setPoStatus, setApprovalLimit } from "@/modules/finance/purchasing";
import { createExpenseDoc, postExpenseDoc, reverseExpenseDoc, upsertOverheadCategory, overheadSummary, updateExpenseDoc } from "@/modules/finance/expenses";
import { recordClientInvoice, recordPayment, recordCredit, releaseHoldback, voidClientInvoice, reversePayment } from "@/modules/finance/receivables";
import { setPeriodStatus } from "@/modules/finance/periods";
import { projectFinancials, invoiceBalance } from "@/modules/finance/calculations";
import { financeSearch, canAccessFinanceFile } from "@/modules/finance/interface";
import { allocateCompanyReference } from "@/modules/platform/registry/service";
import { ceo, makeUser, resetSwitches, setSwitchRaw, uid } from "./helpers";

const pdf = (s: string) => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);
// A unique far-future year per run so period closing never interferes with other runs or the real calendar.
const YEAR = 2100 + Math.floor(Math.random() * 800);
const P = (m: number) => `${YEAR}-${String(m).padStart(2, "0")}`;
const NUM = String(Math.floor(1_000_000 + Math.random() * 8_999_999));
const D = (m: number, d = 15) => `${P(m)}-${String(d).padStart(2, "0")}`;

describe("Finance — System D", () => {
  let fin: Awaited<ReturnType<typeof makeUser>>;
  let fin2: Awaited<ReturnType<typeof makeUser>>;
  let approver: Awaited<ReturnType<typeof makeUser>>;
  let reader: Awaited<ReturnType<typeof makeUser>>;
  let boss: Awaited<ReturnType<typeof ceo>>;
  const tag = uid();
  let projectId: string;
  let ohId: string;

  beforeAll(async () => {
    await resetSwitches();
    fin = await makeUser("FINANCE", ["finance.read", "finance.edit", "finance.period.close", "finance.closeout"]);
    fin2 = await makeUser("FINANCE", ["finance.read", "finance.edit", "finance.budget.approve"]);
    approver = await makeUser("MANAGER", ["finance.read", "finance.po.approve"]);
    reader = await makeUser("EXECUTIVE", ["finance.read"]);
    boss = await ceo();
    const p = await createFinProject(fin.actor, { name: `Tower ${tag}`, currency: "CAD", originalContractValue: "100000.00", clientName: "Client Co" });
    projectId = p.id;
    ohId = (await upsertOverheadCategory(fin.actor, null, { name: `Office rent ${tag}`, active: true })).id;
  });
  afterAll(resetSwitches);

  it("deny by default; module OFF blocks; read-only users cannot write", async () => {
    await expect(createFinProject(reader.actor, { name: "x", currency: "CAD", originalContractValue: "1" })).rejects.toThrow(/permission/);
    const field = await makeUser("FIELD", ["ops.field.use"]);
    await expect(listFinProjects(field.actor)).rejects.toThrow(/permission/);
    expect(await db.auditLog.count({ where: { actorUserId: field.user.id, module: "finance", result: "DENIED" } })).toBe(1);
    expect(await financeSearch(field.actor, `Tower ${tag}`)).toEqual([]);
    await setSwitchRaw("module.finance", false);
    try {
      await expect(listFinProjects(fin.actor)).rejects.toThrow(/switched off|disabled/i);
    } finally {
      await setSwitchRaw("module.finance", true);
    }
  });

  it("project setup: permanent reference link, unique job number, contract value locked once active", async () => {
    const cp = await db.$transaction((tx) => allocateCompanyReference(tx, boss.actor, `Ref ${tag}`));
    const p = await createFinProject(fin.actor, { name: `Linked ${tag}`, jobNumber: `JOB-${tag}`, companyReference: cp.reference, currency: "USD", originalContractValue: "5000" });
    expect(p.companyReference).toBe(cp.reference);
    expect(p.jobNumber).toBe(`JOB-${tag}`);
    await expect(createFinProject(fin.actor, { name: "Dup", companyReference: cp.reference, currency: "USD", originalContractValue: "1" })).rejects.toThrow(/already has a financial project/);
    await expect(createFinProject(fin.actor, { name: "Dup job", jobNumber: `JOB-${tag}`, currency: "USD", originalContractValue: "1" })).rejects.toMatchObject({ fieldErrors: { jobNumber: expect.any(String) } });
    await expect(createFinProject(fin.actor, { name: "Bad ref", companyReference: "AP-1999-9999", currency: "USD", originalContractValue: "1" })).rejects.toMatchObject({ fieldErrors: { companyReference: expect.any(String) } });
    const auto = await createFinProject(fin.actor, { name: `Auto ${tag}`, currency: "USD", originalContractValue: "0" });
    expect(auto.jobNumber).toMatch(/^J-\d{4}-\d{4}$/);
    await activateFinProject(fin.actor, p.id);
    await expect(updateFinProject(fin.actor, p.id, 1, { name: p.name, currency: "USD", originalContractValue: "6000", companyReference: cp.reference })).rejects.toThrow(/locked/);
    await expect(updateFinProject(fin.actor, p.id, 0, { name: "stale", currency: "USD", originalContractValue: "5000", companyReference: cp.reference })).rejects.toThrow(/changed by someone else/);
    // Client PO (from the client) is distinct from internal POs
    await addClientPo(fin.actor, p.id, { poNumber: "CPO-778", amount: "5000.00" }, { bytes: pdf("client po"), filename: "cpo.pdf" });
    await expect(addClientPo(fin.actor, p.id, { poNumber: "CPO-778" })).rejects.toThrow(/already recorded/);
    const file = await db.finClientPo.findFirst({ where: { projectId: p.id } });
    expect(await canAccessFinanceFile(reader.actor, file!.fileId!)).toBe(true);
    const ops = await makeUser("MANAGER", ["ops.access"]);
    expect(await canAccessFinanceFile(ops.actor, file!.fileId!)).toBe(false);
  });

  it("change orders: only approved ones change the revised contract value; self-approval blocked; void keeps history", async () => {
    const add = await createChangeOrder(fin.actor, projectId, { title: "Extra floor", kind: "ADDITION", amount: "12500.50" });
    const ded = await createChangeOrder(fin.actor, projectId, { title: "Remove stairwell", kind: "DEDUCTION", amount: "2000" });
    await createChangeOrder(fin.actor, projectId, { title: "Pending", kind: "ADDITION", amount: "999" });
    await expect(createChangeOrder(fin.actor, projectId, { title: "Zero", kind: "ADDITION", amount: "0" })).rejects.toThrow(/cannot be zero/);
    const self = await createChangeOrder(fin2.actor, projectId, { title: "Mine", kind: "ADDITION", amount: "1" });
    await expect(decideChangeOrder(fin2.actor, self.id, "APPROVED")).rejects.toThrow(/created/);
    await expect(decideChangeOrder(fin.actor, add.id, "APPROVED")).rejects.toThrow(/permission/);
    await decideChangeOrder(fin2.actor, add.id, "APPROVED");
    await decideChangeOrder(fin2.actor, ded.id, "APPROVED");
    let f = await getProjectFinancials(projectId);
    expect(f.approvedAdditions.toFixed(2)).toBe("12500.50");
    expect(f.approvedDeductions.toFixed(2)).toBe("2000.00");
    expect(f.revisedContractValue.toFixed(2)).toBe("110500.50");
    await expect(decideChangeOrder(fin2.actor, ded.id, "VOID")).rejects.toThrow(/reason/);
    await decideChangeOrder(fin2.actor, ded.id, "VOID", "Client withdrew the deduction");
    f = await getProjectFinancials(projectId);
    expect(f.revisedContractValue.toFixed(2)).toBe("112500.50");
    expect(await db.finChangeOrder.count({ where: { projectId } })).toBe(4);
  });

  it("budget revisions: original preserved, approval supersedes, approved revisions immutable, separation of duties", async () => {
    const r1 = await createBudgetRevision(fin.actor, projectId);
    await expect(createBudgetRevision(fin.actor, projectId)).rejects.toThrow(/draft budget revision already exists/);
    const s1 = await saveBudgetDraft(fin.actor, r1.id, r1.version, { lines: [{ category: "LABOUR", amount: "40000" }, { category: "MATERIALS", amount: "20000" }, { category: "OVERHEAD_ALLOCATION", amount: "5000" }] });
    await expect(approveBudgetRevision(fin.actor, r1.id, s1.version)).rejects.toThrow(/permission/);
    await approveBudgetRevision(fin2.actor, r1.id, s1.version);
    await expect(saveBudgetDraft(fin.actor, r1.id, s1.version + 1, { lines: [] })).rejects.toThrow(/cannot be changed/);
    let f = await getProjectFinancials(projectId);
    expect(f.budget!.toFixed(2)).toBe("65000.00");
    expect(f.budgetedDirect!.toFixed(2)).toBe("60000.00");
    const r2 = await createBudgetRevision(fin.actor, projectId);
    const s2 = await saveBudgetDraft(fin.actor, r2.id, r2.version, { notes: "Added scaffolding", lines: [{ category: "LABOUR", amount: "40000" }, { category: "MATERIALS", amount: "20000" }, { category: "EQUIPMENT", amount: "3000" }, { category: "OVERHEAD_ALLOCATION", amount: "5000" }] });
    f = await getProjectFinancials(projectId);
    expect(f.budget!.toFixed(2)).toBe("65000.00"); // draft revision does not count
    await approveBudgetRevision(fin2.actor, r2.id, s2.version);
    f = await getProjectFinancials(projectId);
    expect(f.budget!.toFixed(2)).toBe("68000.00");
    const revs = await db.finBudgetRevision.findMany({ where: { projectId }, orderBy: { revision: "asc" } });
    expect(revs.map((r) => r.status)).toEqual(["SUPERSEDED", "APPROVED"]);
    expect(await db.finBudgetLine.count({ where: { revisionId: r1.id } })).toBe(3);
  });

  it("internal POs: approval limits (CEO-only until configured), commitments consumed by expenses, overruns separate", async () => {
    await activateFinProject(fin.actor, projectId);
    const po = await createInternalPo(fin.actor, projectId, { supplier: `Paint Supply ${tag} Ltd`, description: "Primer + topcoat", category: "MATERIALS", subtotal: "10000.00", tax: "500.00" });
    expect(po.number).toMatch(/^PO-\d{4}-\d{4}$/);
    expect(po.total.toFixed(2)).toBe("10500.00");
    await setPoStatus(fin.actor, po.id, "PENDING_APPROVAL");
    // No limit configured → only the CEO can approve
    await expect(setPoStatus(approver.actor, po.id, "APPROVED")).rejects.toThrow(/No CAD approval limit/);
    await expect(setApprovalLimit(fin.actor, { userId: approver.user.id, currency: "CAD", maxAmount: "5000" })).rejects.toThrow(/CEO|permission/);
    await setApprovalLimit(boss.actor, { userId: approver.user.id, currency: "CAD", maxAmount: "5000" });
    await expect(setPoStatus(approver.actor, po.id, "APPROVED")).rejects.toThrow(/exceeds your CAD approval limit/);
    await setApprovalLimit(boss.actor, { userId: approver.user.id, currency: "CAD", maxAmount: "20000" });
    await setPoStatus(approver.actor, po.id, "APPROVED");
    let f = await getProjectFinancials(projectId);
    expect(f.commitments.toFixed(2)).toBe("10000.00"); // pre-tax commitment
    expect(f.actual.toFixed(2)).toBe("0.00");

    // Expense against the PO consumes the commitment (no double counting)
    const inv = await createExpenseDoc(fin.actor, { type: "SUPPLIER_INVOICE", supplier: `paint supply ${tag} limited`, documentNumber: `INV-00${NUM}`, documentDate: D(3), currency: "CAD", subtotal: "6000.00", tax: "300.00", allocations: [{ projectId, category: "MATERIALS", internalPoId: po.id, amount: "6000.00", tax: "300.00" }] });
    await postExpenseDoc(fin.actor, inv.id, inv.version);
    f = await getProjectFinancials(projectId);
    expect(f.actual.toFixed(2)).toBe("6000.00");
    expect(f.commitments.toFixed(2)).toBe("4000.00");
    expect(f.remainingUncommitted!.toFixed(2)).toBe("58000.00"); // 68000 − 6000 − 4000
    // Overrun: further 5000 against the 10000 PO → remaining 0 (never negative), overrun 1000 shown separately
    const inv2 = await createExpenseDoc(fin.actor, { type: "SUPPLIER_INVOICE", supplier: `Paint Supply ${tag} Inc.`, documentNumber: `INV-${tag}2`, documentDate: D(3, 20), currency: "CAD", subtotal: "5000.00", tax: "0", allocations: [{ projectId, category: "MATERIALS", internalPoId: po.id, amount: "5000.00", tax: "0" }] });
    await postExpenseDoc(fin.actor, inv2.id, inv2.version);
    f = await getProjectFinancials(projectId);
    expect(f.commitments.toFixed(2)).toBe("0.00");
    expect(f.overruns.toFixed(2)).toBe("1000.00");
    expect(f.actual.toFixed(2)).toBe("11000.00");
    // An approved PO with expenses cannot be cancelled; it is closed
    await expect(setPoStatus(fin.actor, po.id, "CANCELLED", "no longer needed")).rejects.toThrow(/Close it instead/);
  });

  it("duplicate supplier invoices are blocked (normalized supplier + number); same date+total needs confirmation", async () => {
    await expect(createExpenseDoc(fin.actor, { type: "SUPPLIER_INVOICE", supplier: `PAINT SUPPLY ${tag}`, documentNumber: `inv ${NUM}`, documentDate: D(4), currency: "CAD", subtotal: "1", tax: "0", allocations: [] })).rejects.toMatchObject({ code: "CONFLICT", fieldErrors: { documentNumber: expect.any(String) } });
    await expect(createExpenseDoc(fin.actor, { type: "SUPPLIER_INVOICE", supplier: `Paint Supply ${tag}`, documentNumber: `NEW-${tag}`, documentDate: D(3, 20), currency: "CAD", subtotal: "5000.00", tax: "0", allocations: [] })).rejects.toMatchObject({ code: "CONFLICT", fieldErrors: { duplicateOverrideReason: expect.any(String) } });
    const ok = await createExpenseDoc(fin.actor, { type: "SUPPLIER_INVOICE", supplier: `Paint Supply ${tag}`, documentNumber: `NEW-${tag}`, documentDate: D(3, 20), currency: "CAD", subtotal: "5000.00", tax: "0", allocations: [], duplicateOverrideReason: "Separate delivery, confirmed with supplier" });
    expect(ok.status).toBe("DRAFT");
    expect((await db.auditLog.findFirst({ where: { entityId: ok.id, action: "expense.create" } }))?.reason).toMatch(/Possible duplicate confirmed/);
  });

  it("split allocations across projects and company overhead must reconcile exactly; currencies never mixed", async () => {
    const other = await createFinProject(fin.actor, { name: `Second ${tag}`, currency: "CAD", originalContractValue: "50000" });
    const usd = await createFinProject(fin.actor, { name: `US job ${tag}`, currency: "USD", originalContractValue: "1000" });
    const base = { type: "SUPPLIER_INVOICE" as const, supplier: `Rentals ${tag}`, documentDate: D(5), currency: "CAD" as const, subtotal: "1000.00", tax: "50.00" };
    // Wrong currency target rejected
    await expect(createExpenseDoc(fin.actor, { ...base, documentNumber: `R-${tag}-0`, allocations: [{ projectId: usd.id, category: "EQUIPMENT", amount: "1000", tax: "50" }] })).rejects.toMatchObject({ fieldErrors: { "allocations.0": expect.stringContaining("never mixed") } });
    // Both project and overhead on one line rejected
    await expect(createExpenseDoc(fin.actor, { ...base, documentNumber: `R-${tag}-0`, allocations: [{ projectId, overheadCategoryId: ohId, category: "EQUIPMENT", amount: "1000", tax: "50" }] })).rejects.toThrow(/allocations/);
    const doc = await createExpenseDoc(fin.actor, {
      ...base, documentNumber: `R-${tag}-1`,
      allocations: [
        { projectId, category: "EQUIPMENT", amount: "400.00", tax: "20.00" },
        { projectId: other.id, category: "EQUIPMENT", amount: "333.33", tax: "16.67" },
        { overheadCategoryId: ohId, amount: "266.66", tax: "13.33" },
      ],
    });
    await expect(postExpenseDoc(fin.actor, doc.id, doc.version)).rejects.toThrow(/do not reconcile.*amount difference 0.01, tax difference 0.00/);
    const fixed = await updateExpenseDoc(fin.actor, doc.id, doc.version, {
      ...base, documentNumber: `R-${tag}-1`,
      allocations: [
        { projectId, category: "EQUIPMENT", amount: "400.00", tax: "20.00" },
        { projectId: other.id, category: "EQUIPMENT", amount: "333.34", tax: "16.67" },
        { overheadCategoryId: ohId, amount: "266.66", tax: "13.33" },
      ],
    });
    await postExpenseDoc(fin.actor, doc.id, fixed.version);
    expect((await getProjectFinancials(other.id)).actual.toFixed(2)).toBe("333.34");
    const oh = await overheadSummary(fin.actor, P(1), P(12));
    expect(oh.rows.find((r) => r.id === ohId)?.totals.get("CAD")?.toFixed(2)).toBe("266.66");
    // Overhead is not a project cost
    expect((await getProjectFinancials(projectId)).actual.toFixed(2)).toBe("11400.00");
    await expect(updateExpenseDoc(fin.actor, doc.id, fixed.version + 1, { ...base, documentNumber: `R-${tag}-1`, allocations: [] })).rejects.toThrow(/never edited/);
  });

  it("corrections by reversal: ledger is append-only; reversal posts negating entries; re-entry linked", async () => {
    const doc = await createExpenseDoc(fin.actor, { type: "SUPPLIER_INVOICE", supplier: `Lumber ${tag}`, documentNumber: `L-${tag}`, documentDate: D(6), currency: "CAD", subtotal: "700.00", tax: "35.00", allocations: [{ projectId, category: "SUPPLIES", amount: "700.00", tax: "35.00" }] });
    await postExpenseDoc(fin.actor, doc.id, doc.version);
    const entry = await db.finExpenseEntry.findFirstOrThrow({ where: { docId: doc.id } });
    await expect(db.finExpenseEntry.update({ where: { id: entry.id }, data: { amount: "1.00" } })).rejects.toThrow(/append-only/);
    await expect(db.finExpenseEntry.delete({ where: { id: entry.id } })).rejects.toThrow(/append-only/);
    const before = (await getProjectFinancials(projectId)).actual;
    await expect(reverseExpenseDoc(fin.actor, doc.id, "x")).rejects.toThrow();
    await reverseExpenseDoc(fin.actor, doc.id, "Wrong amount on invoice", P(7));
    const after = (await getProjectFinancials(projectId)).actual;
    expect(before.minus(after).toFixed(2)).toBe("700.00");
    const entries = await db.finExpenseEntry.findMany({ where: { docId: doc.id }, orderBy: { createdAt: "asc" } });
    expect(entries.map((e) => [e.kind, e.amount.toFixed(2), e.periodKey])).toEqual([["POST", "700.00", P(6)], ["REVERSAL", "-700.00", P(7)]]);
    const re = await createExpenseDoc(fin.actor, { type: "SUPPLIER_INVOICE", supplier: `Lumber ${tag}`, documentNumber: `L-${tag}`, documentDate: D(6), currency: "CAD", subtotal: "650.00", tax: "32.50", allocations: [{ projectId, category: "SUPPLIES", amount: "650.00", tax: "32.50" }] });
    expect(re.correctsId).toBe(doc.id);
  });

  it("closed periods reject postings; reopening needs a reason and later postings are flagged as adjustments", async () => {
    await setPeriodStatus(fin.actor, P(8), "CLOSED");
    await expect(setPeriodStatus(reader.actor, P(8), "OPEN", "x")).rejects.toThrow(/permission/);
    const doc = await createExpenseDoc(fin.actor, { type: "RECEIPT", documentDate: D(8), currency: "CAD", subtotal: "50.00", tax: "0", allocations: [{ projectId, category: "OTHER_DIRECT", amount: "50.00", tax: "0" }] });
    await expect(postExpenseDoc(fin.actor, doc.id, doc.version)).rejects.toThrow(/closed/);
    await expect(recordClientInvoice(fin.actor, projectId, { invoiceNumber: `CI-${tag}-closed`, issueDate: D(8), subtotal: "1", tax: "0", holdbackAmount: "0" })).rejects.toThrow(/closed/);
    // Reversal into a closed period is rejected too
    const posted = await db.finExpenseDoc.findFirstOrThrow({ where: { documentNumber: `R-${tag}-1` } });
    await expect(reverseExpenseDoc(fin.actor, posted.id, "Test reversal into closed", P(8))).rejects.toThrow(/closed/);
    await expect(setPeriodStatus(fin.actor, P(8), "OPEN")).rejects.toThrow(/reason/);
    await setPeriodStatus(fin.actor, P(8), "OPEN", "Late supplier receipt");
    await postExpenseDoc(fin.actor, doc.id, doc.version);
    expect((await db.auditLog.findFirst({ where: { entityId: doc.id, action: "expense.post", result: "SUCCESS" } }))?.reason).toMatch(/Historical adjustment/);
  });

  it("client invoices: partial payments, credits, holdbacks, over-application rejected, void rules", async () => {
    const inv = await recordClientInvoice(fin.actor, projectId, { invoiceNumber: `CI-${tag}-1`, issueDate: D(9), dueDate: D(10), subtotal: "20000.00", tax: "1000.00", holdbackAmount: "2000.00" }, { bytes: pdf("invoice"), filename: "ci.pdf" });
    await expect(recordClientInvoice(fin.actor, projectId, { invoiceNumber: `CI-${tag}-1`, issueDate: D(9), subtotal: "1", tax: "0", holdbackAmount: "0" })).rejects.toThrow(/already recorded/);
    await expect(recordClientInvoice(fin.actor, projectId, { invoiceNumber: `CI-${tag}-x`, issueDate: D(9), subtotal: "10", tax: "0", holdbackAmount: "11" })).rejects.toThrow(/Holdback/);
    await recordPayment(fin.actor, inv.id, { receivedDate: D(10), amount: "10000.00", reference: "EFT 1" });
    await recordCredit(fin.actor, inv.id, { number: `CN-${tag}-1`, issueDate: D(10), amount: "500.00", reason: "Touch-up deficiency" });
    await expect(recordPayment(fin.actor, inv.id, { receivedDate: D(10), amount: "10500.01" })).rejects.toThrow(/exceeds the open balance \(10500.00/);
    let f = await getProjectFinancials(projectId);
    expect(f.invoicedTotal.toFixed(2)).toBe("21000.00");
    expect(f.invoicedSubtotal.toFixed(2)).toBe("20000.00");
    expect(f.paymentsReceived.toFixed(2)).toBe("10000.00");
    expect(f.creditsIssued.toFixed(2)).toBe("500.00");
    expect(f.outstandingReceivable.toFixed(2)).toBe("10500.00");
    expect(f.holdbackHeld.toFixed(2)).toBe("2000.00");
    expect(f.dueNow.toFixed(2)).toBe("8500.00");
    expect(f.bookedSales.toFixed(2)).toBe("112500.50"); // separate from invoiced and received
    await releaseHoldback(fin.actor, inv.id, "Substantial completion certificate received");
    f = await getProjectFinancials(projectId);
    expect(f.holdbackHeld.toFixed(2)).toBe("0.00");
    expect(f.dueNow.toFixed(2)).toBe("10500.00");
    await expect(voidClientInvoice(fin.actor, inv.id, "Entered in error")).rejects.toThrow(/Payments or credits/);
    const pay = await db.finPayment.findFirstOrThrow({ where: { invoiceId: inv.id } });
    await reversePayment(fin.actor, pay.id, "Bounced cheque");
    expect((await getProjectFinancials(projectId)).outstandingReceivable.toFixed(2)).toBe("20500.00");
    const inv2 = await recordClientInvoice(fin.actor, projectId, { invoiceNumber: `CI-${tag}-2`, issueDate: D(9), subtotal: "100", tax: "0", holdbackAmount: "0" });
    await voidClientInvoice(fin.actor, inv2.id, "Duplicate entry of CI-1");
    await expect(recordPayment(fin.actor, inv2.id, { receivedDate: D(9), amount: "1" })).rejects.toThrow(/void/);
    expect((await getProjectFinancials(projectId)).invoicedTotal.toFixed(2)).toBe("21000.00");
  });

  it("zero-value and edge calculations: n/a instead of division by zero; projected (not realized) profit", () => {
    const f = projectFinancials({ originalContractValue: "0", changeOrders: [], approvedBudget: [], expenses: [], internalPos: [], invoices: [] });
    expect(f.budget!.toFixed(2)).toBe("0.00");
    expect(f.utilizationPct).toBeNull();
    expect(f.budgetedMarginPct).toBeNull();
    expect(f.projectedMarginPct).toBeNull();
    const none = projectFinancials({ originalContractValue: "100", changeOrders: [], approvedBudget: null, expenses: [{ category: "LABOUR", internalPoId: null, amount: "40" }], internalPos: [], invoices: [] });
    expect(none.budget).toBeNull(); // no approved budget → unavailable, not zero
    expect(none.budgetVariance).toBeNull();
    expect(none.projectedGrossProfit.toFixed(2)).toBe("60.00");
    expect(none.projectedMarginPct!.toFixed(1)).toBe("60.0");
    // Negative adjustment can push revised value below zero without crashing
    const neg = projectFinancials({ originalContractValue: "100", changeOrders: [{ status: "APPROVED", amount: "-150" }, { status: "DRAFT", amount: "1000" }], approvedBudget: null, expenses: [], internalPos: [], invoices: [] });
    expect(neg.revisedContractValue.toFixed(2)).toBe("-50.00");
    expect(invoiceBalance({ total: "0.30", payments: ["0.10", "0.20"], credits: [] }).balance.toFixed(2)).toBe("0.00");
  });

  it("closeout requires authorization and no open items; closed projects are read-only", async () => {
    const p = await createFinProject(fin.actor, { name: `Closeout ${tag}`, currency: "CAD", originalContractValue: "1000" });
    await activateFinProject(fin.actor, p.id);
    const po = await createInternalPo(fin.actor, p.id, { supplier: `Closer ${tag}`, description: "Sundries", category: "SUPPLIES", subtotal: "10", tax: "0" });
    await expect(closeoutFinProject(fin2.actor, p.id, "Final review done")).rejects.toThrow(/permission/);
    await expect(closeoutFinProject(fin.actor, p.id, "Final review done")).rejects.toThrow(/in draft or awaiting approval/);
    await setPoStatus(fin.actor, po.id, "CANCELLED", "Not needed");
    await closeoutFinProject(fin.actor, p.id, "Final review done; all costs in");
    await expect(createChangeOrder(fin.actor, p.id, { title: "late", kind: "ADDITION", amount: "1" })).rejects.toThrow(/closed out/);
    await expect(createExpenseDoc(fin.actor, { type: "RECEIPT", documentDate: D(11), currency: "CAD", subtotal: "1", tax: "0", allocations: [{ projectId: p.id, category: "SUPPLIES", amount: "1", tax: "0" }] })).rejects.toMatchObject({ fieldErrors: { "allocations.0": expect.stringContaining("closed out") } });
    const log = await db.auditLog.findFirst({ where: { entityId: p.id, action: "project.closeout", result: "SUCCESS" } });
    expect(log?.reason).toMatch(/Final review/);
  });
});
