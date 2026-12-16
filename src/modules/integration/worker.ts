import { recordClientReportDelivery, recordDrawdownDelivery } from "@/modules/ops/interface";
import { db } from "@/lib/db";
import { automationActor, type Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { checkAutomationGate } from "@/modules/platform/switches/service";
import { requirePermission } from "@/modules/platform/permissions/check";
import { runDueJobs } from "@/modules/platform/jobs/service";
import { queueMessage, reconcileMessage, sendDueMessages, type MessageChange, type Reconciliation } from "@/modules/platform/messages/service";
import { getSetting } from "@/modules/platform/automations/settings";
import { getUsersBasic } from "@/modules/platform/users/service";
import { automationVersion } from "@/modules/platform/automations/register";
import { dispatchDueReminders, recordReminderDelivery } from "@/modules/tender/interface";
import { recordPackageDelivery, runSafetyReminders } from "@/modules/safety/interface";
import { registerIntegrationHandlers } from "./handlers";

registerIntegrationHandlers();

/** Keep the owning module's record in step with message outcomes. */
async function syncMessageSources(changes: MessageChange[]) {
  for (const c of changes) {
    if (c.sourceType === "OpsClientReport") {
      await recordClientReportDelivery(c);
      continue;
    }
    if (c.sourceType === "OpsDrawdownRequest") {
      await recordDrawdownDelivery(c);
      continue;
    }
    if (c.sourceType === "SfyPackageSend") {
      await recordPackageDelivery(c);
      continue;
    }
    if (c.sourceType !== "TdrReminder") continue;
    const s = c.status === "SENT" ? "SENT" : c.status === "UNCERTAIN" ? "UNCERTAIN" : c.status === "FAILED" ? "FAILED" : c.status === "QUEUED" ? "QUEUED" : c.status === "CANCELLED" || c.status === "SUSPENDED" ? "SKIPPED" : null;
    if (s) await recordReminderDelivery(c.sourceId, s, c.status === "SUSPENDED" ? `Suspended: ${c.lastError ?? ""}` : c.lastError);
  }
}

const FAILURE_AUTOMATION = "automation.system.failure_notifications";

/** Internal failure notifications (automation, default OFF). Carry no business payload; never notify about themselves. */
async function notifyFailures(items: Array<{ type: "job" | "message"; id: string; kind: string; status: string; error: string | null }>) {
  if (!items.length) return 0;
  const gate = await checkAutomationGate(FAILURE_AUTOMATION);
  if (!gate.allowed) return 0;
  const rec = await getSetting("failure.notify.recipients");
  const users = (await getUsersBasic(rec.users)).filter((u) => u.status === "ACTIVE" && u.email);
  if (!users.length) return 0;
  const actor = automationActor(FAILURE_AUTOMATION, automationVersion(FAILURE_AUTOMATION));
  let n = 0;
  await db.$transaction(async (tx) => {
    for (const it of items) for (const u of users) {
      const { created } = await queueMessage(tx, {
        idempotencyKey: `failure:${it.type}:${it.id}:${it.status}:${u.id}`, correlationId: actor.correlationId, channel: "EMAIL", automationKey: FAILURE_AUTOMATION, toUserId: u.id, toAddress: u.email!,
        subject: `LUMIA ${it.type} ${it.status.toLowerCase()}: ${it.kind}`, body: `An integration ${it.type} (${it.kind}) is ${it.status.toLowerCase()}${it.error ? `: ${it.error.slice(0, 300)}` : ""}. Review it in Administration → ${it.type === "job" ? "Integration jobs" : "Messages"}.`,
        source: { module: "platform", type: "FailureNotice", id: it.id },
      });
      if (created) n++;
    }
  });
  return n;
}

export interface CycleResult { reminders: { queued: number; skipped: number; failed: number }; jobs: Record<string, number>; messages: Record<string, number>; failureNotices: number; safetyNotices: number }

/** One worker cycle: reminders → jobs → messages → mirrors → failure notices. Safe to run concurrently (atomic claims). */
export async function runWorkerCycle(): Promise<CycleResult> {
  // Each step reads the clock itself, so items queued by an earlier step of the same cycle are processed now.
  const reminders = await dispatchDueReminders(new Date());
  // In-app safety reminders (automation.safety.reminders, OFF by default; the gate is checked inside).
  const safety = await runSafetyReminders(new Date()).catch(() => ({ created: 0 }));
  const jobs = await runDueJobs(25, new Date());
  const msgs = await sendDueMessages(50, new Date());
  await syncMessageSources(msgs);
  const failures = [
    ...jobs.filter((j) => j.status === "FAILED").map((j) => ({ type: "job" as const, id: j.id, kind: j.kind, status: j.status, error: j.lastError })),
    ...msgs.filter((m) => (m.status === "FAILED" || m.status === "UNCERTAIN") && m.sourceType !== "FailureNotice").map((m) => ({ type: "message" as const, id: m.id, kind: m.sourceType, status: m.status, error: m.lastError })),
  ];
  const failureNotices = await notifyFailures(failures);
  const count = <T extends { status: string }>(xs: T[]) => xs.reduce<Record<string, number>>((a, x) => ((a[x.status] = (a[x.status] ?? 0) + 1), a), {});
  return { reminders, jobs: count(jobs), messages: count(msgs), failureNotices, safetyNotices: safety.created };
}

/** Manual "process queue now" for administrators (automation gates still apply to every item). */
export async function runWorkerCycleNow(actor: Actor) {
  await requirePermission(actor, "platform.jobs.manage", { module: "platform", action: "worker.run_now" });
  const r = await runWorkerCycle();
  await recordAudit(db, actor, { module: "platform", action: "worker.run_now", after: r, result: "SUCCESS" });
  return r;
}

export async function reconcileAndSync(actor: Actor, messageId: string, resolution: Reconciliation, note: string) {
  const c = await reconcileMessage(actor, messageId, resolution, note);
  await syncMessageSources([c]);
  return c;
}
