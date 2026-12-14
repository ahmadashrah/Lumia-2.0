"use server";

import { revalidatePath } from "next/cache";
import { withActor, type ActionResult } from "@/lib/server/action";
import { cancelJob, resumeJob, retryJob } from "@/modules/platform/jobs/service";
import { saveProvider, setProviderActive, testProvider } from "@/modules/platform/providers/service";
import { setSetting } from "@/modules/platform/automations/settings";
import { reconcileAndSync, runWorkerCycleNow } from "@/modules/integration/worker";
import type { Reconciliation } from "@/modules/platform/messages/service";
import { validation } from "@/lib/errors";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const all = (fd: FormData, k: string) => fd.getAll(k).map(String).filter(Boolean);

function revalidateJobs(jobId?: string) {
  revalidatePath("/admin/jobs");
  if (jobId) revalidatePath(`/admin/jobs/${jobId}`);
}

export async function jobAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = s(fd, "jobId");
    const op = s(fd, "op");
    if (op === "resume") await resumeJob(actor, id, s(fd, "reason"));
    else if (op === "retry") await retryJob(actor, id, s(fd, "reason"));
    else if (op === "cancel") await cancelJob(actor, id, s(fd, "reason"));
    else throw validation("Unknown action.");
    revalidateJobs(id);
    return null;
  }, "Done.");
}

export async function runQueueNowAction(_p: ActionResult | null, _fd: FormData) {
  return withActor(async (actor) => {
    const r = await runWorkerCycleNow(actor);
    revalidateJobs();
    revalidatePath("/admin/messages");
    return r;
  }, "Queue processed.");
}

const RESOLUTIONS: Reconciliation[] = ["DELIVERED", "NOT_DELIVERED", "RESUME", "RETRY", "CANCEL"];
export async function messageAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const r = s(fd, "resolution") as Reconciliation;
    if (!RESOLUTIONS.includes(r)) throw validation("Unknown action.");
    await reconcileAndSync(actor, s(fd, "messageId"), r, s(fd, "reason"));
    revalidatePath("/admin/messages");
    return null;
  }, "Message updated.");
}

export async function saveProviderAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const config: Record<string, string> = {};
    for (const [k, v] of fd.entries()) if (k.startsWith("config.")) config[k.slice(7)] = String(v);
    await saveProvider(actor, s(fd, "providerId") || null, { name: s(fd, "name"), kind: s(fd, "kind") as "SMTP", config, secret: s(fd, "secret") });
    revalidatePath("/admin/providers");
    return null;
  }, "Provider saved.");
}

export async function providerActiveAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setProviderActive(actor, s(fd, "providerId"), s(fd, "active") === "1");
    revalidatePath("/admin/providers");
    return null;
  }, "Provider updated.");
}

export async function testProviderAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const r = await testProvider(actor, s(fd, "providerId"));
    revalidatePath("/admin/providers");
    return r;
  });
}

export async function saveRecipientsAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const key = s(fd, "key");
    if (key === "handover.notify.recipients") await setSetting(actor, key, { ops: all(fd, "ops"), finance: all(fd, "finance") });
    else if (key === "failure.notify.recipients") await setSetting(actor, key, { users: all(fd, "users") });
    else throw validation("Unknown setting.");
    revalidatePath("/admin/automations");
    return null;
  }, "Recipients saved.");
}
