"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { OpsDrawdownStatus } from "@prisma/client";
import { withActor, type ActionResult } from "@/lib/server/action";
import {
  createMaterial, updateMaterial, setMaterialArchived, uploadMaterialDocuments, bulkUploadDocuments, setMaterialDocumentArchived, importMaterialsCsv,
  linkMaterialToProject, unlinkMaterialFromProject, createManufacturer, updateManufacturer, setManufacturerArchived,
} from "@/modules/ops/materials";
import { selectSourceDocument, removeSourceDocument, addManualItem, updateItem, reviewItem, setDrawdownRequirement, approveSchedule, recheckSchedule } from "@/modules/ops/paint-schedules";
import { requestExtraction } from "@/modules/ops/extraction";
import { uploadTemplate, saveMapping, setTemplateArchived, type MappingEntry } from "@/modules/ops/pdf-templates";
import { saveSupplierContact, setSupplierContactArchived } from "@/modules/ops/suppliers";
import {
  createDrawdown, updateDrawdownDetails, generateDrawdownPdf, uploadCompletedPdf, saveDrawdownEmail, requestDrawdownEmailDraft, submitDrawdownForReview, approveDrawdown, sendDrawdown,
  markDrawdownSentOutside, setDrawdownStatus, addDrawdownAttachment, addDrawdownNote,
} from "@/modules/ops/drawdowns";
import { validation } from "@/lib/errors";

const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
const n = (fd: FormData, k: string) => Number(s(fd, k) || 0);
async function files(fd: FormData, k: string) {
  const out: { bytes: Buffer; filename: string }[] = [];
  for (const f of fd.getAll(k)) if (f && typeof f !== "string" && f.size > 0) out.push({ bytes: Buffer.from(await f.arrayBuffer()), filename: f.name });
  return out;
}
const LIB = "/ops/materials";
function itemFields(fd: FormData) {
  return {
    reference: s(fd, "reference"), manufacturer: s(fd, "manufacturer"), product: s(fd, "product"), colourName: s(fd, "colourName"), colourCode: s(fd, "colourCode"), finish: s(fd, "finish"),
    surfaceType: s(fd, "surfaceType"), location: s(fd, "location"), sourceDocumentId: s(fd, "sourceDocumentId"), sheetOrPage: s(fd, "sheetOrPage"), specSection: s(fd, "specSection"),
    documentRevision: s(fd, "documentRevision"), sourceExcerpt: s(fd, "sourceExcerpt"), isSubstitution: fd.get("isSubstitution") === "on",
  };
}

// ── Library ──
export async function createMaterialAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    const m = await createMaterial(actor, { manufacturerId: s(fd, "manufacturerId"), manufacturerName: s(fd, "manufacturerName"), productName: s(fd, "productName"), productCode: s(fd, "productCode"), category: s(fd, "category"), description: s(fd, "description"), finishes: s(fd, "finishes"), notes: s(fd, "notes") });
    id = m.id;
    const docs = await files(fd, "files");
    if (docs.length) await uploadMaterialDocuments(actor, m.id, { type: s(fd, "docType") || "TDS", files: docs });
    return m.id;
  });
  if (r.ok) redirect(`${LIB}/${id}`);
  return r;
}

export async function updateMaterialAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await updateMaterial(actor, s(fd, "id"), { manufacturerId: s(fd, "manufacturerId"), manufacturerName: s(fd, "manufacturerName"), productName: s(fd, "productName"), productCode: s(fd, "productCode"), category: s(fd, "category"), description: s(fd, "description"), finishes: s(fd, "finishes"), notes: s(fd, "notes"), expectedVersion: n(fd, "version") });
    revalidatePath(`${LIB}/${s(fd, "id")}`);
    return null;
  }, "Material saved.");
}

export async function archiveMaterialAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setMaterialArchived(actor, s(fd, "id"), s(fd, "archive") === "1", s(fd, "reason"));
    revalidatePath(`${LIB}/${s(fd, "id")}`);
    revalidatePath(LIB);
    return null;
  }, s(fd, "archive") === "1" ? "Material archived." : "Material restored.");
}

export async function uploadDocsAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const fl = await files(fd, "files");
    const results = s(fd, "mode") === "bulk" ? await bulkUploadDocuments(actor, { type: s(fd, "docType"), label: s(fd, "label"), files: fl }) : await uploadMaterialDocuments(actor, s(fd, "materialId"), { type: s(fd, "docType"), title: s(fd, "title"), label: s(fd, "label"), notes: s(fd, "notes"), files: fl });
    revalidatePath(LIB);
    if (s(fd, "materialId")) revalidatePath(`${LIB}/${s(fd, "materialId")}`);
    return results;
  });
}

export async function archiveDocAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setMaterialDocumentArchived(actor, s(fd, "id"), s(fd, "archive") === "1", s(fd, "reason"));
    revalidatePath(`${LIB}/${s(fd, "materialId")}`);
    return null;
  }, "Document updated.");
}

export async function importCsvAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const [f] = await files(fd, "file");
    if (!f) throw validation("Choose a CSV file.");
    const res = await importMaterialsCsv(actor, f.bytes.toString("utf8"));
    revalidatePath(LIB);
    return res;
  });
}

export async function linkProjectAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await linkMaterialToProject(actor, s(fd, "projectId"), s(fd, "materialId"), s(fd, "notes"));
    revalidatePath(`${LIB}/${s(fd, "materialId")}`);
    return null;
  }, "Material approved for the project.");
}

export async function unlinkProjectAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await unlinkMaterialFromProject(actor, s(fd, "projectId"), s(fd, "materialId"), s(fd, "reason"));
    revalidatePath(`${LIB}/${s(fd, "materialId")}`);
    return null;
  }, "Association removed.");
}

export async function saveManufacturerAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const input = { name: s(fd, "name"), website: s(fd, "website"), notes: s(fd, "notes") };
    if (s(fd, "id")) await updateManufacturer(actor, s(fd, "id"), input);
    else await createManufacturer(actor, input);
    revalidatePath(`${LIB}/manufacturers`);
    return null;
  }, "Manufacturer saved.");
}

export async function archiveManufacturerAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setManufacturerArchived(actor, s(fd, "id"), s(fd, "archive") === "1", s(fd, "reason"));
    revalidatePath(`${LIB}/manufacturers`);
    return null;
  }, "Manufacturer updated.");
}

// ── Paint schedules ──
const sched = (projectId: string) => `${LIB}/schedules/${projectId}`;

export async function selectSourceAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await selectSourceDocument(actor, s(fd, "projectId"), { origin: s(fd, "origin") as "TENDER" | "OPS", versionRef: s(fd, "versionRef"), docType: s(fd, "docType") as "OTHER" });
    revalidatePath(sched(s(fd, "projectId")));
    return null;
  }, "Document selected.");
}

export async function removeSourceAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await removeSourceDocument(actor, s(fd, "id"), s(fd, "reason"));
    revalidatePath(sched(s(fd, "projectId")));
    return null;
  }, "Document removed from the selection.");
}

export async function addItemAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await addManualItem(actor, s(fd, "projectId"), itemFields(fd));
    revalidatePath(sched(s(fd, "projectId")));
    return null;
  }, "Entry added for review.");
}

export async function updateItemAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await updateItem(actor, s(fd, "id"), { ...itemFields(fd), expectedVersion: n(fd, "version"), note: s(fd, "note") });
    revalidatePath(sched(s(fd, "projectId")));
    return null;
  }, "Correction saved.");
}

export async function reviewItemAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await reviewItem(actor, s(fd, "id"), { decision: s(fd, "decision") as "ACCEPT", note: s(fd, "note") || s(fd, "reason"), expectedVersion: n(fd, "version") });
    revalidatePath(sched(s(fd, "projectId")));
    return null;
  }, "Saved.");
}

export async function drawdownSelectionAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setDrawdownRequirement(actor, s(fd, "id"), { requiresDrawdown: fd.get("requiresDrawdown") === "on", sampleQuantity: s(fd, "sampleQuantity"), expectedVersion: n(fd, "version") });
    revalidatePath(sched(s(fd, "projectId")));
    return null;
  }, "Drawdown selection saved.");
}

export async function approveScheduleAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await approveSchedule(actor, s(fd, "projectId"), { expectedVersion: n(fd, "version"), note: s(fd, "note") });
    revalidatePath(sched(s(fd, "projectId")));
    return null;
  }, "Paint schedule approved.");
}

export async function recheckScheduleAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await recheckSchedule(actor, s(fd, "projectId"));
    revalidatePath(sched(s(fd, "projectId")));
    return null;
  }, "Checks re-run.");
}

export async function requestExtractionAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const ids = fd.getAll("sourceIds").filter((x): x is string => typeof x === "string");
    const { run, skipped } = await requestExtraction(actor, s(fd, "projectId"), { sourceIds: ids });
    revalidatePath(sched(s(fd, "projectId")));
    revalidatePath(`${LIB}/extraction`);
    if (run.status !== "SUCCEEDED") throw validation(`${run.error ?? "The extraction did not succeed."} Nothing was added; continue manually or try again.`);
    return { items: run.itemCount, skipped };
  });
}

// ── Templates ──
export async function uploadTemplateAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    const [f] = await files(fd, "file");
    if (!f) throw validation("Choose the supplier's PDF form.");
    const v = await uploadTemplate(actor, { templateId: s(fd, "templateId") || undefined, name: s(fd, "name"), supplier: s(fd, "supplier"), file: f });
    id = v.id;
    return v.id;
  });
  if (r.ok) redirect(`${LIB}/templates/${id}`);
  return r;
}

export async function saveMappingAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const count = n(fd, "count");
    const entries: MappingEntry[] = [];
    for (let i = 0; i < count; i++) {
      const src = s(fd, `e${i}.source`);
      if (!src || src === "BLANK") continue;
      const target = s(fd, `e${i}.target`).trim();
      if (!target) continue;
      const page = s(fd, `e${i}.page`);
      entries.push({
        target,
        source: src as MappingEntry["source"],
        key: src === "DATA" ? s(fd, `e${i}.key`) : undefined,
        label: src === "MANUAL" ? s(fd, `e${i}.value`).trim() : undefined,
        value: src === "STATIC" ? s(fd, `e${i}.value`) : undefined,
        placement: page ? { page: Number(page), x: Number(s(fd, `e${i}.x`) || 0), y: Number(s(fd, `e${i}.y`) || 0), size: Number(s(fd, `e${i}.size`) || 9), maxWidth: s(fd, `e${i}.maxWidth`) ? Number(s(fd, `e${i}.maxWidth`)) : undefined } : undefined,
      });
    }
    await saveMapping(actor, s(fd, "versionId"), { entries });
    revalidatePath(`${LIB}/templates/${s(fd, "versionId")}`);
    return null;
  }, "Field mapping saved. The template is ready to use.");
}

export async function archiveTemplateAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setTemplateArchived(actor, s(fd, "id"), s(fd, "archive") === "1", s(fd, "reason"));
    revalidatePath(`${LIB}/templates`);
    return null;
  }, "Template updated.");
}

// ── Suppliers ──
export async function saveSupplierAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await saveSupplierContact(actor, s(fd, "id") || null, { supplier: s(fd, "supplier"), name: s(fd, "name"), email: s(fd, "email"), phone: s(fd, "phone"), branch: s(fd, "branch"), notes: s(fd, "notes") });
    revalidatePath(`${LIB}/suppliers`);
    return null;
  }, "Supplier contact saved.");
}

export async function archiveSupplierAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setSupplierContactArchived(actor, s(fd, "id"), s(fd, "archive") === "1", s(fd, "reason"));
    revalidatePath(`${LIB}/suppliers`);
    return null;
  }, "Supplier contact updated.");
}

// ── Drawdowns ──
const dd = (id: string) => `${LIB}/drawdowns/${id}`;

export async function createDrawdownAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    const itemIds = fd.getAll("itemIds").filter((x): x is string => typeof x === "string");
    const d = await createDrawdown(actor, s(fd, "projectId"), { itemIds, requiredBy: s(fd, "requiredBy"), instructions: s(fd, "instructions") });
    id = d.id;
    return d.id;
  });
  if (r.ok) redirect(dd(id));
  return r;
}

export async function updateDrawdownAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const manual: Record<string, string> = {};
    for (const [k, v] of fd.entries()) if (k.startsWith("m:") && typeof v === "string") manual[k.slice(2)] = v;
    await updateDrawdownDetails(actor, s(fd, "id"), { requiredBy: s(fd, "requiredBy"), instructions: s(fd, "instructions"), manualValues: manual, expectedVersion: n(fd, "version") });
    revalidatePath(dd(s(fd, "id")));
    return null;
  }, "Request details saved.");
}

export async function generatePdfAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await generateDrawdownPdf(actor, s(fd, "id"), { templateVersionId: s(fd, "templateVersionId"), expectedVersion: n(fd, "version") });
    revalidatePath(dd(s(fd, "id")));
    return null;
  }, "PDF generated. Review it before preparing the email.");
}

export async function uploadPdfAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const [f] = await files(fd, "file");
    if (!f) throw validation("Choose the completed PDF.");
    await uploadCompletedPdf(actor, s(fd, "id"), { file: f, expectedVersion: n(fd, "version") });
    revalidatePath(dd(s(fd, "id")));
    return null;
  }, "Completed PDF attached.");
}

export async function saveEmailAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await saveDrawdownEmail(actor, s(fd, "id"), { subject: s(fd, "subject"), body: s(fd, "body"), recipientContactIds: fd.getAll("recipients").filter((x): x is string => typeof x === "string"), expectedVersion: n(fd, "version"), preparation: s(fd, "preparation") === "AI" ? "AI" : "MANUAL" });
    revalidatePath(dd(s(fd, "id")));
    return null;
  }, "Email saved.");
}

export async function aiEmailDraftAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const r = await requestDrawdownEmailDraft(actor, s(fd, "id"));
    if (!r.draft) throw validation(`${r.error ?? "The AI could not draft the email."} Write it manually.`);
    return r.draft;
  });
}

export async function submitDrawdownAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await submitDrawdownForReview(actor, s(fd, "id"), n(fd, "version"));
    revalidatePath(dd(s(fd, "id")));
    return null;
  }, "Submitted for review.");
}

export async function approveDrawdownAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await approveDrawdown(actor, s(fd, "id"), { expectedVersion: n(fd, "version"), hash: s(fd, "hash") });
    revalidatePath(dd(s(fd, "id")));
    return null;
  }, "Approved. It has not been sent yet.");
}

export async function sendDrawdownAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const r = await sendDrawdown(actor, s(fd, "id"), { expectedVersion: n(fd, "version"), hash: s(fd, "hash") });
    revalidatePath(dd(s(fd, "id")));
    return r.sendState;
  }, "Send requested. Check the delivery status below.");
}

export async function sentOutsideAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await markDrawdownSentOutside(actor, s(fd, "id"), { note: s(fd, "note"), expectedVersion: n(fd, "version") });
    revalidatePath(dd(s(fd, "id")));
    return null;
  }, "Recorded as sent outside LUMIA.");
}

export async function drawdownStatusAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setDrawdownStatus(actor, s(fd, "id"), { to: s(fd, "to") as OpsDrawdownStatus, note: s(fd, "note"), expectedVersion: n(fd, "version") });
    revalidatePath(dd(s(fd, "id")));
    return null;
  }, "Status updated.");
}

export async function drawdownAttachmentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const [f] = await files(fd, "file");
    if (!f) throw validation("Choose a file.");
    await addDrawdownAttachment(actor, s(fd, "id"), { kind: s(fd, "kind"), note: s(fd, "note"), file: f });
    revalidatePath(dd(s(fd, "id")));
    return null;
  }, "Attachment added.");
}

export async function drawdownNoteAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await addDrawdownNote(actor, s(fd, "id"), s(fd, "note"));
    revalidatePath(dd(s(fd, "id")));
    return null;
  }, "Note added.");
}
