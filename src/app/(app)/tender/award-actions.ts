"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withActor, type ActionResult } from "@/lib/server/action";
import { validation } from "@/lib/errors";
import {
  AWARD_DOC_KINDS, acknowledgeReceipt, cancelAward, confirmAward, opsAssociationOptions, removeAwardDocument, runDuplicateCheck, runHandoverOperation, saveAwardDetails, saveDocumentSelection, startAward, uploadAwardDocuments,
} from "@/modules/tender/awards";

const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
const awardPath = (fd: FormData) => `/tender/${s(fd, "tenderId")}/award`;

export async function startAwardAction(_p: ActionResult | null, fd: FormData) {
  const r = await withActor(async (actor) => (await startAward(actor, s(fd, "tenderId"))).id);
  if (r.ok) redirect(awardPath(fd));
  return r;
}

export async function uploadAwardDocsAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const files = await Promise.all(fd.getAll("files").filter((f): f is File => typeof f !== "string" && f.size > 0).map(async (f) => ({ bytes: Buffer.from(await f.arrayBuffer()), filename: f.name })));
    if (!files.length) throw validation("Choose one or more files.", { files: "Required" });
    await uploadAwardDocuments(actor, s(fd, "awardId"), s(fd, "kind") as keyof typeof AWARD_DOC_KINDS, files);
    revalidatePath(awardPath(fd));
    return null;
  }, "Award documents uploaded.");
}

export async function removeAwardDocAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await removeAwardDocument(actor, s(fd, "documentId"));
    revalidatePath(awardPath(fd));
    return null;
  }, "Removed.");
}

export async function saveAwardDetailsAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const f = (k: string) => s(fd, k);
    await saveAwardDetails(actor, f("awardId"), Number(f("version")), {
      awardedValue: f("awardedValue"), currency: f("currency"), scope: f("scope"), clientName: f("clientName"), siteName: f("siteName"), addressLine1: f("addressLine1"), addressLine2: f("addressLine2"),
      city: f("city"), region: f("region"), postalCode: f("postalCode"), clientPoNumber: f("clientPoNumber"), clientPoDate: f("clientPoDate"),
    });
    revalidatePath(awardPath(fd));
    return null;
  }, "Award details confirmed. Re-run the duplicate check before handing over.");
}

export async function saveSelectionAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await saveDocumentSelection(actor, s(fd, "awardId"), Number(s(fd, "version")), fd.getAll("versionIds").map(String), s(fd, "associateOpsProjectId") || null);
    revalidatePath(awardPath(fd));
    return null;
  }, "Selection saved. Re-run the duplicate check before handing over.");
}

export async function duplicateCheckAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await runDuplicateCheck(actor, s(fd, "awardId"));
    revalidatePath(awardPath(fd));
    return null;
  }, "Check completed.");
}

export async function confirmAwardAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await confirmAward(actor, s(fd, "awardId"), Number(s(fd, "version")), { confirm: s(fd, "confirm") === "on", duplicateOverrideReason: s(fd, "duplicateOverrideReason") });
    revalidatePath(awardPath(fd));
    revalidatePath(`/tender/${s(fd, "tenderId")}`);
    return null;
  }, "Handover confirmed. The permanent company reference has been assigned.");
}

export async function runOperationAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const op = await runHandoverOperation(actor, s(fd, "opId"));
    revalidatePath(awardPath(fd));
    if (op.status === "FAILED") throw validation(`The operation failed: ${op.statusReason ?? "see the job history"}`);
    if (op.status === "SUSPENDED") throw validation(`The operation was suspended: ${op.statusReason ?? ""}`);
    return null;
  }, "Operation completed.");
}

export async function cancelAwardAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await cancelAward(actor, s(fd, "awardId"), s(fd, "reason"));
    revalidatePath(awardPath(fd));
    revalidatePath(`/tender/${s(fd, "tenderId")}`);
    return null;
  }, "Award cancelled. Its history is kept.");
}

export async function acknowledgeReceiptAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await acknowledgeReceipt(actor, s(fd, "opId"), s(fd, "note"));
    const path = s(fd, "path");
    if (path.startsWith("/")) revalidatePath(path);
    return null;
  }, "Receipt acknowledged.");
}

export async function opsLookupAction(q: string) {
  return withActor(async (actor) => (await opsAssociationOptions(actor, q)).map((o) => ({ id: o.id, label: o.label })));
}
