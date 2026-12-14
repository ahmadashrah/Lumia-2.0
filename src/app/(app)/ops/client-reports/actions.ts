"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withActor, type ActionResult } from "@/lib/server/action";
import { createClientReport, draftWithAi, updateClientReport, approveClientReport, sendClientReport, cancelClientReport } from "@/modules/ops/client-reports";
import { rule } from "@/lib/errors";

const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
const all = (fd: FormData, k: string) => fd.getAll(k).filter((v): v is string => typeof v === "string" && v.length > 0);

export async function createClientReportAction(_p: ActionResult | null, fd: FormData) {
  let target = "";
  const r = await withActor(async (actor) => {
    const created = await createClientReport(actor, {
      projectId: s(fd, "projectId"), date: s(fd, "date"), selections: all(fd, "selection"), photoIds: all(fd, "photoId"), mode: s(fd, "mode") === "AI" ? "AI" : "MANUAL",
    });
    target = `/ops/client-reports/${created.id}${created.aiError ? "?ai=failed" : ""}`;
    return created.id;
  });
  if (r.ok) redirect(target);
  return r;
}

export async function rewriteWithAiAction(_p: ActionResult | null, fd: FormData) {
  const id = s(fd, "id");
  return withActor(async (actor) => {
    const res = await draftWithAi(actor, id);
    revalidatePath(`/ops/client-reports/${id}`);
    if (!res.applied) throw rule(`The AI draft was not applied: ${res.error ?? "unknown error"}. The current text is unchanged.`);
    return null;
  }, "AI draft applied. Review every line against the original before approving.");
}

export async function updateClientReportAction(_p: ActionResult | null, fd: FormData) {
  const id = s(fd, "id");
  return withActor(async (actor) => {
    await updateClientReport(actor, id, Number(s(fd, "version")), { subject: s(fd, "subject"), body: s(fd, "body"), recipientContactIds: all(fd, "recipient"), photoIds: all(fd, "photoId") });
    revalidatePath(`/ops/client-reports/${id}`);
    return null;
  }, "Saved. Any approval was cleared; the report must be approved again.");
}

export async function approveClientReportAction(_p: ActionResult | null, fd: FormData) {
  const id = s(fd, "id");
  return withActor(async (actor) => {
    await approveClientReport(actor, id, Number(s(fd, "version")));
    revalidatePath(`/ops/client-reports/${id}`);
    return null;
  }, "Approved. Send it when ready.");
}

export async function sendClientReportAction(_p: ActionResult | null, fd: FormData) {
  const id = s(fd, "id");
  return withActor(async (actor) => {
    const r = await sendClientReport(actor, id, Number(s(fd, "version")), s(fd, "hash"));
    revalidatePath(`/ops/client-reports/${id}`);
    revalidatePath("/ops/client-reports");
    if (r.status === "FAILED") throw rule(`Sending failed: ${r.sendError ?? "unknown error"}. Nothing was delivered; you may edit and approve again.`);
    return null;
  }, "Sent (or handed to the provider). Check the delivery status below.");
}

export async function cancelClientReportAction(_p: ActionResult | null, fd: FormData) {
  const id = s(fd, "id");
  return withActor(async (actor) => {
    await cancelClientReport(actor, id, s(fd, "reason"));
    revalidatePath(`/ops/client-reports/${id}`);
    revalidatePath("/ops/client-reports");
    return null;
  }, "Client report cancelled.");
}
