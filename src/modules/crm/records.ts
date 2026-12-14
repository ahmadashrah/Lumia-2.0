import { z } from "zod";
import { db } from "@/lib/db";
import { notFound, rule, validation } from "@/lib/errors";
import { sha256Hex } from "@/lib/crypto";
import { parseDateOnly } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { findFilesByHash, storeFile } from "@/modules/platform/files/service";
import { crmGuard } from "./access";

// ── Relationship history (append-only: corrections are new entries) ──
export const INTERACTION_KINDS = ["NOTE", "CALL", "MEETING", "EMAIL", "SITE_VISIT", "OTHER"] as const;
export const interactionInput = z
  .object({
    companyId: z.string().optional().nullable().transform((s) => s || null),
    contactId: z.string().optional().nullable().transform((s) => s || null),
    kind: z.enum(INTERACTION_KINDS).default("NOTE"),
    occurredAt: z.string().min(1, "Enter the date").transform((s, ctx) => {
      const d = new Date(s);
      if (Number.isNaN(d.getTime())) {
        ctx.addIssue({ code: "custom", message: "Invalid date" });
        return z.NEVER;
      }
      return d;
    }),
    summary: z.string().trim().min(2, "Describe what happened").max(8000),
  })
  .refine((v) => v.companyId || v.contactId, { message: "Choose a company or contact", path: ["companyId"] });

export async function addInteraction(actor: Actor, input: z.input<typeof interactionInput>) {
  await crmGuard(actor, "crm.edit", "interaction.add");
  const data = interactionInput.parse(input);
  if (data.occurredAt.getTime() > Date.now() + 24 * 3600 * 1000) throw validation("Relationship history records past events; the date is in the future.");
  if (data.companyId && !(await db.crmCompany.findFirst({ where: { id: data.companyId, status: { not: "MERGED" } } }))) throw notFound("Company");
  if (data.contactId && !(await db.crmContact.findFirst({ where: { id: data.contactId, status: { not: "MERGED" } } }))) throw notFound("Contact");
  return db.$transaction(async (tx) => {
    const i = await tx.crmInteraction.create({ data: { ...data, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "crm", action: "interaction.add", entityType: data.contactId ? "CrmContact" : "CrmCompany", entityId: (data.contactId ?? data.companyId)!, after: i, result: "SUCCESS" });
    return i;
  });
}

// ── Documents: stored once, linked to many profiles. CRM uploads are historical / non-authoritative. ──
export const DOC_CATEGORIES = ["Historical estimate", "Historical contract", "Correspondence", "Prequalification", "Insurance / safety", "Other"] as const;

export async function uploadCrmDocument(actor: Actor, input: { title: string; category: string; notes?: string; documentDate?: string; companyId?: string | null; contactId?: string | null; file: { bytes: Buffer; filename: string } }) {
  await crmGuard(actor, "crm.edit", "document.upload");
  const data = z
    .object({ title: z.string().trim().min(1, "Enter a title").max(200), category: z.enum(DOC_CATEGORIES), notes: z.string().trim().max(2000).optional().transform((s) => s || null), documentDate: z.string().optional().transform((s) => (s ? parseDateOnly(s) : null)) })
    .parse(input);
  if (!input.companyId && !input.contactId) throw validation("Link the document to a company or contact.");
  await assertTarget(input.companyId ?? null, input.contactId ?? null);
  // Same content already stored in CRM → link the existing document instead of storing a second copy.
  const existingFiles = await findFilesByHash("crm", sha256Hex(input.file.bytes));
  if (existingFiles.length) {
    const doc = await db.crmDocument.findFirst({ where: { fileId: { in: existingFiles.map((f) => f.id) }, archived: false } });
    if (doc) {
      const link = await linkDocument(actor, doc.id, { companyId: input.companyId ?? null, contactId: input.contactId ?? null });
      return { document: doc, link, reused: true };
    }
  }
  const file = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "crm" });
  return db.$transaction(async (tx) => {
    const doc = await tx.crmDocument.create({ data: { ...data, fileId: file.id, uploadedById: actor.userId! } });
    const link = await tx.crmDocumentLink.create({ data: { documentId: doc.id, companyId: input.companyId || null, contactId: input.contactId || null, linkedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "crm", action: "document.upload", entityType: "CrmDocument", entityId: doc.id, after: { ...doc, link }, result: "SUCCESS" });
    return { document: doc, link, reused: false };
  });
}

async function assertTarget(companyId: string | null, contactId: string | null) {
  if (companyId && !(await db.crmCompany.findFirst({ where: { id: companyId, status: { not: "MERGED" } } }))) throw notFound("Company");
  if (contactId && !(await db.crmContact.findFirst({ where: { id: contactId, status: { not: "MERGED" } } }))) throw notFound("Contact");
}

export async function linkDocument(actor: Actor, documentId: string, target: { companyId: string | null; contactId: string | null }) {
  await crmGuard(actor, "crm.edit", "document.link", { type: "CrmDocument", id: documentId });
  if (!!target.companyId === !!target.contactId) throw validation("Link to exactly one company or one contact.");
  const doc = await db.crmDocument.findUnique({ where: { id: documentId } });
  if (!doc || doc.archived) throw notFound("Document");
  await assertTarget(target.companyId, target.contactId);
  const existing = await db.crmDocumentLink.findFirst({ where: { documentId, companyId: target.companyId, contactId: target.contactId } });
  if (existing) return existing;
  return db.$transaction(async (tx) => {
    const link = await tx.crmDocumentLink.create({ data: { documentId, ...target, linkedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "crm", action: "document.link", entityType: "CrmDocument", entityId: documentId, after: link, result: "SUCCESS" });
    return link;
  });
}

/** Removes one link. The document itself (and other links) are untouched. */
export async function unlinkDocument(actor: Actor, linkId: string, reason: string) {
  await crmGuard(actor, "crm.edit", "document.unlink");
  const link = await db.crmDocumentLink.findUnique({ where: { id: linkId } });
  if (!link) throw notFound("Link");
  if (reason.trim().length < 3) throw rule("A reason is required.");
  return db.$transaction(async (tx) => {
    await tx.crmDocumentLink.delete({ where: { id: linkId } });
    await recordAudit(tx, actor, { module: "crm", action: "document.unlink", entityType: "CrmDocument", entityId: link.documentId, before: link, reason, result: "SUCCESS" });
  });
}

/** Documents available to link (search by title). */
export async function searchCrmDocuments(actor: Actor, q: string) {
  await crmGuard(actor, "crm.read", "document.search");
  return db.crmDocument.findMany({ where: { archived: false, title: { contains: q.trim(), mode: "insensitive" } }, orderBy: { uploadedAt: "desc" }, take: 20 });
}
