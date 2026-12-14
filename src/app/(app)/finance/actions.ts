"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FinPoStatus } from "@prisma/client";
import { withActor, type ActionResult } from "@/lib/server/action";
import { createFinProject, updateFinProject, activateFinProject, closeoutFinProject, addClientPo, uploadFinDocument, createChangeOrder, decideChangeOrder } from "@/modules/finance/projects";
import { createBudgetRevision, saveBudgetDraft, approveBudgetRevision } from "@/modules/finance/budgets";
import { createInternalPo, setPoStatus, setApprovalLimit, searchSuppliers } from "@/modules/finance/purchasing";
import { createExpenseDoc, updateExpenseDoc, postExpenseDoc, reverseExpenseDoc, upsertOverheadCategory } from "@/modules/finance/expenses";
import { recordClientInvoice, recordPayment, recordCredit, releaseHoldback, voidClientInvoice, reversePayment } from "@/modules/finance/receivables";
import { setPeriodStatus } from "@/modules/finance/periods";
import { validation } from "@/lib/errors";
import { sendChangeOrderToOps } from "@/modules/finance/handover";

const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
async function fileFrom(fd: FormData, k = "file") {
  const f = fd.get(k);
  if (!f || typeof f === "string" || f.size === 0) return null;
  return { bytes: Buffer.from(await f.arrayBuffer()), filename: f.name };
}
const projectPath = (fd: FormData) => `/finance/projects/${s(fd, "projectId")}`;

function projectFields(fd: FormData) {
  return { name: s(fd, "name"), jobNumber: s(fd, "jobNumber"), companyReference: s(fd, "companyReference"), clientName: s(fd, "clientName"), projectAddress: s(fd, "projectAddress"), currency: s(fd, "currency") as "CAD", originalContractValue: s(fd, "originalContractValue"), notes: s(fd, "notes") };
}

export async function createProjectAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    id = (await createFinProject(actor, projectFields(fd))).id;
    return id;
  });
  if (r.ok) redirect(`/finance/projects/${id}`);
  return r;
}

export async function updateProjectAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await updateFinProject(actor, s(fd, "projectId"), Number(s(fd, "version")), projectFields(fd));
    revalidatePath(projectPath(fd));
    return null;
  }, "Project saved.");
}

export async function activateProjectAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await activateFinProject(actor, s(fd, "projectId"));
    revalidatePath(projectPath(fd));
    return null;
  }, "Project activated.");
}

export async function closeoutAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await closeoutFinProject(actor, s(fd, "projectId"), s(fd, "reason"));
    revalidatePath(projectPath(fd));
    return null;
  }, "Project financially closed out.");
}

export async function addClientPoAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await addClientPo(actor, s(fd, "projectId"), { poNumber: s(fd, "poNumber"), issuedDate: s(fd, "issuedDate"), amount: s(fd, "amount"), description: s(fd, "description") }, await fileFrom(fd));
    revalidatePath(projectPath(fd));
    return null;
  }, "Client PO recorded.");
}

export async function uploadDocumentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const file = await fileFrom(fd);
    if (!file) throw validation("Choose a file.");
    await uploadFinDocument(actor, s(fd, "projectId"), { title: s(fd, "title"), category: s(fd, "category") }, file);
    revalidatePath(projectPath(fd));
    return null;
  }, "Document uploaded.");
}

export async function createChangeOrderAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await createChangeOrder(actor, s(fd, "projectId"), { title: s(fd, "title"), description: s(fd, "description"), kind: s(fd, "kind") as "ADDITION", amount: s(fd, "amount"), clientReference: s(fd, "clientReference"), operationalScope: s(fd, "operationalScope") });
    revalidatePath(projectPath(fd));
    return null;
  }, "Change order recorded as draft.");
}

export async function decideChangeOrderAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await decideChangeOrder(actor, s(fd, "changeOrderId"), s(fd, "decision") as "APPROVED", s(fd, "reason"));
    revalidatePath(projectPath(fd));
    return null;
  });
}

export async function createBudgetAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await createBudgetRevision(actor, s(fd, "projectId"));
    revalidatePath(projectPath(fd));
    return null;
  }, "Draft budget revision created.");
}

export async function saveBudgetAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const r = await saveBudgetDraft(actor, s(fd, "revisionId"), Number(s(fd, "version")), JSON.parse(s(fd, "payload") || "{}"));
    revalidatePath(projectPath(fd));
    return { version: r.version };
  }, "Budget draft saved.");
}

export async function approveBudgetAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await approveBudgetRevision(actor, s(fd, "revisionId"), Number(s(fd, "version")));
    revalidatePath(projectPath(fd));
    return null;
  }, "Budget revision approved.");
}

export async function createPoAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await createInternalPo(actor, s(fd, "projectId"), { supplier: s(fd, "supplier"), description: s(fd, "description"), category: s(fd, "category") as "MATERIALS", subtotal: s(fd, "subtotal"), tax: s(fd, "tax") || "0", responsibleUserId: s(fd, "responsibleUserId") }, await fileFrom(fd));
    revalidatePath(projectPath(fd));
    return null;
  }, "Internal PO created as draft.");
}

export async function poStatusAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setPoStatus(actor, s(fd, "poId"), s(fd, "to") as FinPoStatus, s(fd, "reason"));
    revalidatePath(s(fd, "path") || "/finance/purchase-orders");
    return null;
  }, "PO updated.");
}

export async function setApprovalLimitAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setApprovalLimit(actor, { userId: s(fd, "userId"), currency: s(fd, "currency"), maxAmount: s(fd, "maxAmount") || null });
    revalidatePath("/finance/settings");
    return null;
  }, "Approval limit saved.");
}

export async function overheadCategoryAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await upsertOverheadCategory(actor, s(fd, "id") || null, { name: s(fd, "name"), active: s(fd, "active") !== "0" });
    revalidatePath("/finance/settings");
    return null;
  }, "Overhead category saved.");
}

function expensePayload(fd: FormData) {
  return JSON.parse(s(fd, "payload") || "{}");
}

export async function createExpenseAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    id = (await createExpenseDoc(actor, expensePayload(fd), await fileFrom(fd))).id;
    return id;
  });
  if (r.ok) redirect(`/finance/expenses/${id}`);
  return r;
}

export async function updateExpenseAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const r = await updateExpenseDoc(actor, s(fd, "docId"), Number(s(fd, "version")), expensePayload(fd));
    revalidatePath(`/finance/expenses/${s(fd, "docId")}`);
    return { version: r.version };
  }, "Draft saved.");
}

export async function postExpenseAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await postExpenseDoc(actor, s(fd, "docId"), Number(s(fd, "version")));
    revalidatePath(`/finance/expenses/${s(fd, "docId")}`);
    return null;
  }, "Posted to the ledger.");
}

export async function reverseExpenseAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await reverseExpenseDoc(actor, s(fd, "docId"), s(fd, "reason"), s(fd, "periodKey") || undefined);
    revalidatePath(`/finance/expenses/${s(fd, "docId")}`);
    return null;
  }, "Reversed.");
}

export async function recordInvoiceAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await recordClientInvoice(actor, s(fd, "projectId"), { invoiceNumber: s(fd, "invoiceNumber"), issueDate: s(fd, "issueDate"), dueDate: s(fd, "dueDate"), subtotal: s(fd, "subtotal"), tax: s(fd, "tax") || "0", holdbackAmount: s(fd, "holdbackAmount") || "0", description: s(fd, "description") }, await fileFrom(fd));
    revalidatePath(projectPath(fd));
    return null;
  }, "Invoice recorded.");
}

export async function recordPaymentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await recordPayment(actor, s(fd, "invoiceId"), { receivedDate: s(fd, "receivedDate"), amount: s(fd, "amount"), method: s(fd, "method"), reference: s(fd, "reference") });
    revalidatePath(s(fd, "path") || "/finance/invoices");
    return null;
  }, "Payment recorded.");
}

export async function reversePaymentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await reversePayment(actor, s(fd, "paymentId"), s(fd, "reason"));
    revalidatePath(s(fd, "path") || "/finance/invoices");
    return null;
  });
}

export async function recordCreditAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await recordCredit(actor, s(fd, "invoiceId"), { number: s(fd, "number"), issueDate: s(fd, "issueDate"), amount: s(fd, "amount"), reason: s(fd, "reason") });
    revalidatePath(s(fd, "path") || "/finance/invoices");
    return null;
  }, "Credit note recorded.");
}

export async function releaseHoldbackAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await releaseHoldback(actor, s(fd, "invoiceId"), s(fd, "reason"));
    revalidatePath(s(fd, "path") || "/finance/invoices");
    return null;
  });
}

export async function voidInvoiceAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await voidClientInvoice(actor, s(fd, "invoiceId"), s(fd, "reason"));
    revalidatePath(s(fd, "path") || "/finance/invoices");
    return null;
  });
}

export async function periodAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setPeriodStatus(actor, s(fd, "key"), s(fd, "status") as "OPEN", s(fd, "reason"));
    revalidatePath("/finance/periods");
    return null;
  }, "Period updated.");
}

export async function supplierLookupAction(q: string) {
  return withActor(async (actor) => (await searchSuppliers(actor, q)).map((x) => ({ id: x.id, label: x.name })));
}

export async function sendChangeOrderToOpsAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await sendChangeOrderToOps(actor, s(fd, "changeOrderId"));
    revalidatePath(projectPath(fd));
    return null;
  }, "Scope sent to Operations.");
}
