"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { TdrFolder, TdrStatus } from "@prisma/client";
import { withActor, type ActionResult } from "@/lib/server/action";
import { validation } from "@/lib/errors";
import { createTender, updateTender, setTenderStatus, updateOpportunity, lookupClientCompanies, lookupClientContacts, lookupOpportunities } from "@/modules/tender/tenders";
import { uploadTenderDocuments, setDocumentArchived } from "@/modules/tender/documents";
import { createRevision, saveDraft, finalizeRevision } from "@/modules/tender/estimates";
import { upsertRule } from "@/modules/tender/reminders";

const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};

function tenderFields(fd: FormData) {
  return {
    clientCompanyId: s(fd, "clientCompanyId"), clientContactId: s(fd, "clientContactId"), estimatorId: s(fd, "estimatorId"), invitationDate: s(fd, "invitationDate"),
    closingLocal: s(fd, "closingLocal"), closingTimezone: s(fd, "closingTimezone"), closingAmbiguity: (s(fd, "closingAmbiguity") || null) as "EARLIER" | null,
    siteVisitLocal: s(fd, "siteVisitLocal"), siteVisitNotes: s(fd, "siteVisitNotes"), expectedStart: s(fd, "expectedStart"), expectedEnd: s(fd, "expectedEnd"), scope: s(fd, "scope"), notes: s(fd, "notes"),
  };
}
function oppFields(fd: FormData) {
  return { projectName: s(fd, "projectName"), addressLine1: s(fd, "addressLine1"), addressLine2: s(fd, "addressLine2"), city: s(fd, "city"), region: s(fd, "region"), postalCode: s(fd, "postalCode"), notes: s(fd, "oppNotes") };
}

export async function createTenderAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    const opportunityId = s(fd, "opportunityId");
    const t = await createTender(actor, { ...tenderFields(fd), opportunityId: opportunityId || null, opportunity: opportunityId ? undefined : oppFields(fd), opportunityOverrideReason: s(fd, "opportunityOverrideReason"), duplicateOverrideReason: s(fd, "duplicateOverrideReason") });
    id = t.id;
    return t.id;
  });
  if (r.ok) redirect(`/tender/${id}`);
  return r;
}

export async function updateTenderAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await updateTender(actor, s(fd, "tenderId"), Number(s(fd, "version")), tenderFields(fd));
    revalidatePath(`/tender/${s(fd, "tenderId")}`);
    return null;
  }, "Tender saved. Reminders were recalculated.");
}

export async function setStatusAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setTenderStatus(actor, s(fd, "tenderId"), s(fd, "status") as TdrStatus, { reason: s(fd, "reason"), revisionId: s(fd, "revisionId") || undefined });
    revalidatePath(`/tender/${s(fd, "tenderId")}`);
    return null;
  }, "Status updated.");
}

export async function updateOpportunityAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await updateOpportunity(actor, s(fd, "opportunityId"), Number(s(fd, "version")), oppFields(fd));
    revalidatePath(`/tender/opportunities/${s(fd, "opportunityId")}`);
    return null;
  }, "Project details saved.");
}

export async function uploadDocumentsAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const files = await Promise.all(fd.getAll("files").filter((f): f is File => typeof f !== "string" && f.size > 0).map(async (f) => ({ bytes: Buffer.from(await f.arrayBuffer()), filename: f.name })));
    if (!files.length) throw validation("Choose one or more files.");
    const res = await uploadTenderDocuments(actor, s(fd, "tenderId"), s(fd, "folder") as TdrFolder, files, s(fd, "notes"));
    revalidatePath(`/tender/${s(fd, "tenderId")}`);
    const failed = res.filter((x) => !x.ok);
    if (failed.length) throw validation(`${res.length - failed.length} of ${res.length} file(s) uploaded. Not uploaded: ${failed.map((f) => `${f.filename} — ${f.error}`).join("; ")}`);
    return res;
  }, "Uploaded.");
}

export async function archiveDocumentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setDocumentArchived(actor, s(fd, "documentId"), s(fd, "archive") === "1", s(fd, "reason"));
    revalidatePath(`/tender/${s(fd, "tenderId")}`);
    return null;
  });
}

export async function createRevisionAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    const rev = await createRevision(actor, s(fd, "tenderId"), s(fd, "currency") || undefined);
    id = rev.id;
    return rev.id;
  });
  if (r.ok) redirect(`/tender/estimates/${id}`);
  return r;
}

export async function saveEstimateAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const payload = JSON.parse(s(fd, "payload") || "{}");
    const r = await saveDraft(actor, s(fd, "revisionId"), Number(s(fd, "version")), payload);
    revalidatePath(`/tender/estimates/${s(fd, "revisionId")}`);
    return { version: r.version };
  }, "Draft saved.");
}

export async function finalizeEstimateAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await finalizeRevision(actor, s(fd, "revisionId"), Number(s(fd, "version")));
    revalidatePath(`/tender/estimates/${s(fd, "revisionId")}`);
    return null;
  }, "Revision finalized. It can no longer be changed.");
}

export async function upsertRuleAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await upsertRule(actor, s(fd, "ruleId") || null, {
      name: s(fd, "name"), kind: s(fd, "kind") as "SUBMISSION", offsetMinutes: Number(s(fd, "offsetValue")) * Number(s(fd, "offsetUnit") || 1), channel: s(fd, "channel") as "EMAIL",
      notifyEstimator: s(fd, "notifyEstimator") === "on", extraUserIds: fd.getAll("extraUserIds").map(String).filter(Boolean), active: s(fd, "active") !== "0",
    });
    revalidatePath("/tender/reminders");
    return null;
  }, "Reminder rule saved. Reminders of open tenders were recalculated.");
}

export async function tenderCompanyLookupAction(q: string) {
  return withActor(async (actor) => (await lookupClientCompanies(actor, q)).map((c) => ({ id: c.id, label: c.name, sub: c.address })));
}
export async function tenderContactLookupAction(q: string) {
  return withActor(async (actor) => (await lookupClientContacts(actor, q)).map((c) => ({ id: c.id, label: c.name, sub: [c.position, c.companyName].filter(Boolean).join(" · ") })));
}
export async function opportunityLookupAction(q: string) {
  return withActor(async (actor) => (await lookupOpportunities(actor, q)).map((o) => ({ id: o.id, label: o.projectName, sub: [o.addressLine1, o.city, `${o._count.tenders} invitation(s)`].filter(Boolean).join(" · ") })));
}

export async function addClientContactAction(_p: ActionResult | null, fd: FormData) {
  const tenderId = s(fd, "tenderId");
  return withActor(async (actor) => {
    const { addClientContactFromTender } = await import("@/modules/tender/tenders");
    await addClientContactFromTender(actor, tenderId, Number(s(fd, "version")), {
      firstName: s(fd, "firstName"), lastName: s(fd, "lastName"), position: s(fd, "position"), email: s(fd, "email"), phone: s(fd, "phone"), duplicateOverrideReason: s(fd, "duplicateOverrideReason"),
    });
    revalidatePath(`/tender/${tenderId}`);
    return null;
  }, "Contact created in CRM and set as the client estimator.");
}
