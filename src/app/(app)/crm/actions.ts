"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withActor, type ActionResult } from "@/lib/server/action";
import { createCompany, updateCompany, setCompanyArchived, upsertAddress, removeAddress } from "@/modules/crm/companies";
import { createContact, updateContact, changeEmployer, setContactArchived } from "@/modules/crm/contacts";
import { addInteraction, uploadCrmDocument, linkDocument, unlinkDocument, searchCrmDocuments } from "@/modules/crm/records";
import { mergeCompanies, mergeContacts, dismissDuplicate } from "@/modules/crm/merge";
import { listCompanies } from "@/modules/crm/companies";
import { validation } from "@/lib/errors";

const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
async function fileFrom(fd: FormData, k: string) {
  const f = fd.get(k);
  if (!f || typeof f === "string" || f.size === 0) return null;
  return { bytes: Buffer.from(await f.arrayBuffer()), filename: f.name };
}

function customFields(fd: FormData) {
  const labels = fd.getAll("cfLabel").map(String);
  const values = fd.getAll("cfValue").map(String);
  return labels.map((label, i) => ({ label: label.trim(), value: (values[i] ?? "").trim() })).filter((x) => x.label);
}

function companyFields(fd: FormData) {
  return {
    legalName: s(fd, "legalName"), operatingName: s(fd, "operatingName"), type: (s(fd, "type") || "OTHER") as "OTHER", phone: s(fd, "phone"), email: s(fd, "email"),
    website: s(fd, "website"), background: s(fd, "background"), notes: s(fd, "notes"), customFields: customFields(fd),
  };
}

function channels(fd: FormData) {
  const kinds = fd.getAll("chKind").map(String);
  const values = fd.getAll("chValue").map(String);
  const labels = fd.getAll("chLabel").map(String);
  const primary = fd.getAll("chPrimary").map(String);
  return kinds
    .map((kind, i) => ({ kind: kind as "EMAIL" | "PHONE" | "MOBILE", value: (values[i] ?? "").trim(), label: labels[i] ?? "", isPrimary: primary.includes(String(i)) }))
    .filter((c) => c.value);
}

function contactFields(fd: FormData) {
  return {
    firstName: s(fd, "firstName"), lastName: s(fd, "lastName"), position: s(fd, "position"), department: s(fd, "department"),
    roles: fd.getAll("roles").map(String) as Array<"OTHER">, notes: s(fd, "notes"), channels: channels(fd),
  };
}

export async function createCompanyAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    const c = await createCompany(actor, { ...companyFields(fd), duplicateOverrideReason: s(fd, "duplicateOverrideReason") });
    if (s(fd, "line1")) await upsertAddress(actor, c.id, { kind: "OFFICE", line1: s(fd, "line1"), line2: s(fd, "line2"), city: s(fd, "city"), region: s(fd, "region"), postalCode: s(fd, "postalCode"), country: s(fd, "country") });
    id = c.id;
    return c.id;
  });
  if (r.ok) redirect(`/crm/companies/${id}`);
  return r;
}

export async function updateCompanyAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await updateCompany(actor, s(fd, "companyId"), Number(s(fd, "version")), companyFields(fd));
    revalidatePath(`/crm/companies/${s(fd, "companyId")}`);
    return null;
  }, "Company saved.");
}

export async function archiveCompanyAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setCompanyArchived(actor, s(fd, "companyId"), s(fd, "archive") === "1", s(fd, "reason"));
    revalidatePath(`/crm/companies/${s(fd, "companyId")}`);
    return null;
  });
}

export async function upsertAddressAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await upsertAddress(actor, s(fd, "companyId"), { kind: s(fd, "kind") as "OFFICE", line1: s(fd, "line1"), line2: s(fd, "line2"), city: s(fd, "city"), region: s(fd, "region"), postalCode: s(fd, "postalCode"), country: s(fd, "country") });
    revalidatePath(`/crm/companies/${s(fd, "companyId")}`);
    return null;
  }, "Address saved.");
}

export async function removeAddressAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await removeAddress(actor, s(fd, "companyId"), s(fd, "kind") as "OFFICE");
    revalidatePath(`/crm/companies/${s(fd, "companyId")}`);
    return null;
  });
}

export async function createContactAction(_p: ActionResult | null, fd: FormData) {
  let id = "";
  const r = await withActor(async (actor) => {
    const c = await createContact(actor, { ...contactFields(fd), companyId: s(fd, "companyId") || null, duplicateOverrideReason: s(fd, "duplicateOverrideReason") });
    id = c.id;
    return c.id;
  });
  if (r.ok) redirect(`/crm/contacts/${id}`);
  return r;
}

export async function updateContactAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await updateContact(actor, s(fd, "contactId"), Number(s(fd, "version")), contactFields(fd));
    revalidatePath(`/crm/contacts/${s(fd, "contactId")}`);
    return null;
  }, "Contact saved.");
}

export async function changeEmployerAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await changeEmployer(actor, s(fd, "contactId"), { companyId: s(fd, "companyId") || null, position: s(fd, "position"), department: s(fd, "department"), effectiveDate: s(fd, "effectiveDate"), note: s(fd, "note") });
    revalidatePath(`/crm/contacts/${s(fd, "contactId")}`);
    return null;
  }, "Employment history updated.");
}

export async function archiveContactAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await setContactArchived(actor, s(fd, "contactId"), s(fd, "archive") === "1", s(fd, "reason"));
    revalidatePath(`/crm/contacts/${s(fd, "contactId")}`);
    return null;
  });
}

export async function addInteractionAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await addInteraction(actor, { companyId: s(fd, "companyId") || null, contactId: s(fd, "contactId") || null, kind: s(fd, "kind") as "NOTE", occurredAt: s(fd, "occurredAt"), summary: s(fd, "summary") });
    revalidatePath(s(fd, "path") || "/crm");
    return null;
  }, "Added to relationship history.");
}

export async function uploadDocumentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const file = await fileFrom(fd, "file");
    if (!file) throw validation("Choose a file to upload.");
    const r = await uploadCrmDocument(actor, { title: s(fd, "title"), category: s(fd, "category"), notes: s(fd, "notes"), documentDate: s(fd, "documentDate"), companyId: s(fd, "companyId") || null, contactId: s(fd, "contactId") || null, file });
    revalidatePath(s(fd, "path") || "/crm");
    return { reused: r.reused, title: r.document.title };
  });
}

export async function linkDocumentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await linkDocument(actor, s(fd, "documentId"), { companyId: s(fd, "companyId") || null, contactId: s(fd, "contactId") || null });
    revalidatePath(s(fd, "path") || "/crm");
    return null;
  }, "Document linked.");
}

export async function unlinkDocumentAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await unlinkDocument(actor, s(fd, "linkId"), s(fd, "reason"));
    revalidatePath(s(fd, "path") || "/crm");
    return null;
  });
}

export async function mergeAction(_p: ActionResult | null, fd: FormData) {
  let target = "";
  const r = await withActor(async (actor) => {
    const kind = s(fd, "kind");
    const survivor = s(fd, "survivorId");
    const merged = s(fd, "a") === survivor ? s(fd, "b") : s(fd, "a");
    if (!survivor) throw validation("Choose which record to keep.");
    if (kind === "COMPANY") await mergeCompanies(actor, survivor, merged, s(fd, "reason"));
    else await mergeContacts(actor, survivor, merged, s(fd, "reason"));
    target = kind === "COMPANY" ? `/crm/companies/${survivor}` : `/crm/contacts/${survivor}`;
    return null;
  });
  if (r.ok) redirect(target);
  return r;
}

export async function dismissDuplicateAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await dismissDuplicate(actor, s(fd, "kind") as "COMPANY", s(fd, "a"), s(fd, "b"), s(fd, "reason"));
    revalidatePath("/crm/duplicates");
    return null;
  });
}

/** Lookups used by pickers inside CRM forms (requires crm.read). */
export async function crmCompanyLookupAction(q: string) {
  return withActor(async (actor) => (q.trim().length < 2 ? [] : (await listCompanies(actor, { q })).slice(0, 15).map((c) => ({ id: c.id, label: c.legalName, sub: c.type.replace(/_/g, " ").toLowerCase() }))));
}

export async function crmDocumentLookupAction(q: string) {
  return withActor(async (actor) => (q.trim().length < 2 ? [] : (await searchCrmDocuments(actor, q)).map((d) => ({ id: d.id, label: d.title, sub: d.category }))));
}
