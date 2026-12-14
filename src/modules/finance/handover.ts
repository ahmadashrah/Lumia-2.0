import { z } from "zod";
import { db, type Tx } from "@/lib/db";
import { notFound, rule } from "@/lib/errors";
import { toDbAmount } from "@/lib/money";
import { newCorrelationId, type Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { mapModuleRecord } from "@/modules/platform/registry/service";
import { assertIntegrationEnabled, checkAutomationGate, isSwitchOn } from "@/modules/platform/switches/service";
import { enqueueJob, runJob } from "@/modules/platform/jobs/service";
import { financeGuard } from "./access";
import { nextNumber } from "./common";

/**
 * C → D receiver: confirmed award → financial project in SETUP (Finance personnel then establish budgets etc.).
 * Idempotent by source tender / company project. Nothing is invoiced, budgeted or purchased automatically.
 */
const awardInput = z.object({
  sourceTenderId: z.string().min(1),
  companyProjectId: z.string().min(1),
  companyReference: z.string().min(1),
  name: z.string().trim().min(1).max(200),
  clientName: z.string().max(200).nullable(),
  clientCompanyId: z.string().nullable(),
  projectAddress: z.string().max(400).nullable(),
  currency: z.string().length(3),
  awardedValue: z.string().regex(/^\d+(\.\d{1,2})?$/),
  awardSnapshot: z.record(z.string(), z.unknown()),
  clientPo: z.object({ number: z.string().min(1).max(80), date: z.coerce.date().nullable(), fileId: z.string().nullable() }).nullable(),
});

export async function receiveAward(actor: Actor, input: z.input<typeof awardInput>) {
  await assertIntegrationEnabled("integration.c_d.award");
  const d = awardInput.parse(input);
  return db.$transaction(async (tx) => {
    const existing = await tx.finProject.findFirst({ where: { OR: [{ sourceTenderId: d.sourceTenderId }, { companyProjectId: d.companyProjectId }] } });
    if (existing) {
      await mapModuleRecord(tx, actor, d.companyProjectId, "finance", "FinProject", existing.id);
      return { id: existing.id, jobNumber: existing.jobNumber, created: false };
    }
    const jobNumber = await nextNumber(tx, "J");
    const p = await tx.finProject.create({
      data: {
        name: d.name, jobNumber, companyProjectId: d.companyProjectId, companyReference: d.companyReference, clientName: d.clientName, clientCompanyId: d.clientCompanyId,
        projectAddress: d.projectAddress, currency: d.currency, originalContractValue: toDbAmount(d.awardedValue), sourceTenderId: d.sourceTenderId,
        awardSnapshot: d.awardSnapshot as object, createdById: actor.userId ?? actor.name,
      },
    });
    if (d.clientPo) {
      await tx.finClientPo.create({ data: { projectId: p.id, poNumber: d.clientPo.number, issuedDate: d.clientPo.date, amount: null, currency: d.currency, description: "Client PO from the award handover", fileId: d.clientPo.fileId, source: "AWARD", createdById: actor.userId ?? actor.name } });
    }
    await mapModuleRecord(tx, actor, d.companyProjectId, "finance", "FinProject", p.id);
    await recordAudit(tx, actor, { module: "finance", action: "handover.project.create", entityType: "FinProject", entityId: p.id, after: { jobNumber, companyReference: d.companyReference, currency: d.currency, originalContractValue: d.awardedValue, clientPo: d.clientPo?.number ?? null }, result: "SUCCESS" });
    return { id: p.id, jobNumber, created: true };
  });
}

// ─────────────── D → A: approved operational scope changes ───────────────

export const CO_TRANSFER_KIND = "finance.change_order_transfer";
const AUTOMATION = "automation.finance.change_order_transfer";

type CoRow = { id: string; number: number; title: string; operationalScope: string | null; decidedAt: Date | null; projectId: string };

function payloadOf(co: CoRow, companyProjectId: string) {
  return { changeOrderId: co.id, companyProjectId, reference: `CO-${co.number}`, title: co.title, description: co.operationalScope ?? "", approvedAt: (co.decidedAt ?? new Date()).toISOString() };
}

/**
 * Called inside the approval transaction. With the automation ON (and D → A ON) a job is queued (outbox);
 * otherwise the change order is marked NOT_SENT for a manual “Send to Operations”.
 */
export async function onChangeOrderApproved(tx: Tx, co: CoRow, project: { companyProjectId: string | null }, correlationId: string) {
  if (!co.operationalScope?.trim()) return;
  const gate = await checkAutomationGate(AUTOMATION, tx);
  const integrationOn = await isSwitchOn("integration.d_a.change_orders", tx);
  if (gate.allowed && integrationOn && project.companyProjectId) {
    const { job } = await enqueueJob(tx, { kind: CO_TRANSFER_KIND, idempotencyKey: `fin-co:${co.id}:auto`, correlationId, automationKey: AUTOMATION, payload: payloadOf(co, project.companyProjectId), source: { module: "finance", type: "FinChangeOrder", id: co.id } });
    await tx.finChangeOrder.update({ where: { id: co.id }, data: { opsTransferStatus: "QUEUED", opsTransferJobId: job.id } });
  } else {
    await tx.finChangeOrder.update({ where: { id: co.id }, data: { opsTransferStatus: "NOT_SENT" } });
  }
}

/** Manual transfer by an authorized Finance user (automation OFF, or a retry after a failure). */
export async function sendChangeOrderToOps(actor: Actor, changeOrderId: string) {
  const co = await db.finChangeOrder.findUnique({ where: { id: changeOrderId }, include: { project: true } });
  if (!co) throw notFound("Change order");
  await financeGuard(actor, "finance.edit", "change_order.send_to_ops", { type: "FinProject", id: co.projectId });
  await assertIntegrationEnabled("integration.d_a.change_orders");
  if (co.status !== "APPROVED") throw rule("Only approved change orders can be sent to Operations.");
  if (!co.operationalScope?.trim()) throw rule("This change order has no operational scope to send.");
  if (!co.project.companyProjectId) throw rule("This financial project has no permanent company reference, so its Operations project cannot be identified.");
  if (co.opsTransferStatus === "SENT") throw rule("Already received by Operations.");
  if (co.opsTransferStatus === "QUEUED") throw rule("A transfer is already queued.");
  const jobId = await db.$transaction(async (tx) => {
    const { job } = await enqueueJob(tx, { kind: CO_TRANSFER_KIND, idempotencyKey: `fin-co:${co.id}:manual:${Date.now()}`, correlationId: actor.correlationId ?? newCorrelationId(), automationKey: null, requestedById: actor.userId, payload: payloadOf(co, co.project.companyProjectId!), source: { module: "finance", type: "FinChangeOrder", id: co.id } });
    await tx.finChangeOrder.update({ where: { id: co.id }, data: { opsTransferStatus: "QUEUED", opsTransferJobId: job.id } });
    await recordAudit(tx, actor, { module: "finance", action: "change_order.send_to_ops", entityType: "FinProject", entityId: co.projectId, after: { number: co.number, jobId: job.id }, result: "SUCCESS" });
    return job.id;
  });
  return runJob(jobId);
}

/** Mirror of the transfer job state (called by the integration layer). */
export async function recordChangeOrderTransfer(changeOrderId: string, status: "SENT" | "FAILED" | "SUSPENDED" | "QUEUED" | "NOT_SENT") {
  await db.finChangeOrder.update({ where: { id: changeOrderId }, data: { opsTransferStatus: status, ...(status === "SENT" ? { opsTransferredAt: new Date() } : {}) } });
}
