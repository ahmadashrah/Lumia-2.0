/**
 * Integration orchestrators: job handlers for award handovers (C → A/B/D) and change-order transfers (D → A).
 * They own no business tables and reach modules only through their interface.ts; the receivers validate permitted
 * fields, check their integration switch and are idempotent.
 */
import { db } from "@/lib/db";
import type { Actor } from "@/modules/platform/context";
import { PermanentFailure, RetryLater, registerJobHandler, type JobContext, type JobOutcome } from "@/modules/platform/jobs/service";
import { queueMessage } from "@/modules/platform/messages/service";
import { getSetting } from "@/modules/platform/automations/settings";
import { getUsersBasic } from "@/modules/platform/users/service";
import { opsProjectForCompanyProject, receiveAwardProject, receiveHandoverDocuments, receiveScopeChange } from "@/modules/ops/interface";
import { registerAward } from "@/modules/crm/interface";
import { CO_TRANSFER_KIND, receiveAward, recordChangeOrderTransfer } from "@/modules/finance/interface";
import { recordHandoverOutcome } from "@/modules/tender/interface";

type P = Record<string, unknown>;
const payload = (j: JobContext) => j.payload as P;
const mirror = async (j: JobContext, o: JobOutcome) => {
  const opId = payload(j).opId;
  if (typeof opId === "string") await recordHandoverOutcome(opId, j.id, o);
};

let registered = false;
export function registerIntegrationHandlers() {
  if (registered) return;
  registered = true;

  registerJobHandler("handover.ops_project", {
    async run(j, actor) {
      const p = payload(j);
      const r = await receiveAwardProject(actor, p as Parameters<typeof receiveAwardProject>[1]);
      return { ref: r.id, label: `${r.code} ${r.created ? "created in Pending Setup" : "associated"}` };
    },
    onOutcome: mirror,
  });

  registerJobHandler("handover.document_transfer", {
    async run(j, actor) {
      const p = payload(j);
      const ops = await opsProjectForCompanyProject(String(p.companyProjectId));
      if (!ops) throw new RetryLater("Waiting for the Operations project to be created (operation “Operations project & site”).");
      const r = await receiveHandoverDocuments(actor, { projectId: ops.id, docs: p.docs as Parameters<typeof receiveHandoverDocuments>[1]["docs"] });
      return { ref: ops.id, label: `${r.created} new of ${r.total} document(s) in ${ops.code}` };
    },
    onOutcome: mirror,
  });

  registerJobHandler("handover.crm_registration", {
    async run(j, actor) {
      const p = payload(j);
      const r = await registerAward(actor, { sourceKey: String(p.sourceKey), companyId: String(p.companyId), tenderId: String(p.tenderId), tenderCode: String(p.tenderCode), projectName: String(p.projectName), companyReference: String(p.companyReference), awardedValue: String(p.awardedValue), currency: String(p.currency), awardedAt: String(p.awardedAt) });
      return { ref: r.companyId, label: r.created ? "Registered on the client company" : "Already registered" };
    },
    onOutcome: mirror,
  });

  registerJobHandler("handover.finance_delivery", {
    async run(j, actor) {
      const r = await receiveAward(actor, payload(j) as Parameters<typeof receiveAward>[1]);
      return { ref: r.id, label: `${r.jobNumber} ${r.created ? "created in Setup" : "already existed"}` };
    },
    onOutcome: mirror,
  });

  registerJobHandler("handover.notifications", {
    async run(j, actor) {
      const p = payload(j);
      const rec = await getSetting("handover.notify.recipients");
      const users = (await getUsersBasic([...new Set([...rec.ops, ...rec.finance])])).filter((u) => u.status === "ACTIVE" && u.email);
      if (!users.length) throw new PermanentFailure("No active designated recipient with an email address.");
      let n = 0;
      await db.$transaction(async (tx) => {
        for (const u of users) {
          const { created } = await queueMessage(tx, {
            idempotencyKey: `award:${String(p.awardId)}:notify:${u.id}`, correlationId: j.correlationId, channel: "EMAIL", automationKey: j.automationKey, toUserId: u.id, toAddress: u.email!,
            subject: `Award confirmed: ${String(p.companyReference)} ${String(p.projectName)}`,
            body: `${u.name}, the award for ${String(p.projectName)} (${String(p.tenderCode)}) was confirmed with permanent reference ${String(p.companyReference)}. Please review the handover in LUMIA and acknowledge receipt where applicable.`,
            source: { module: "tender", type: "TdrAward", id: String(p.awardId) },
          });
          if (created) n++;
        }
      });
      void actor;
      return { label: `${n} notification(s) queued for ${users.length} recipient(s)` };
    },
    onOutcome: mirror,
  });

  registerJobHandler(CO_TRANSFER_KIND, {
    async run(j, actor) {
      const p = payload(j);
      const ops = await opsProjectForCompanyProject(String(p.companyProjectId));
      if (!ops) throw new PermanentFailure("No Operations project carries this company reference yet.");
      const r = await receiveScopeChange(actor, { sourceKey: `fin-co:${String(p.changeOrderId)}`, projectId: ops.id, reference: String(p.reference), title: String(p.title), description: String(p.description), approvedAt: String(p.approvedAt) });
      return { ref: ops.id, label: `${r.created ? "Received" : "Already received"} by ${ops.code}` };
    },
    async onOutcome(j, o) {
      const id = String(payload(j).changeOrderId);
      await recordChangeOrderTransfer(id, o.status === "SUCCEEDED" ? "SENT" : o.status === "RETRYING" ? "QUEUED" : o.status === "CANCELLED" ? "NOT_SENT" : o.status);
    },
  });
}

export type { Actor };
