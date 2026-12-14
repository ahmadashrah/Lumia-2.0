import { z } from "zod";
import type { CrmCompanyType, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { AppError, conflict, notFound, rule } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getFileMeta } from "@/modules/platform/files/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { crmGuard } from "./access";
import { emailDomain, normalizeCompanyName, normalizePhone, websiteDomain } from "./normalize";

const opt = (max: number) => z.string().trim().max(max).optional().nullable().transform((s) => s || null);
export const COMPANY_TYPES = ["GENERAL_CONTRACTOR", "OWNER", "PROPERTY_MANAGER", "DEVELOPER", "CONSULTANT", "SUBCONTRACTOR", "OTHER"] as const;

export const customFieldsSchema = z
  .array(z.object({ label: z.string().trim().min(1).max(60), value: z.string().trim().max(500) }))
  .max(30)
  .default([]);

export const companyInput = z.object({
  legalName: z.string().trim().min(2, "Enter the company name").max(200),
  operatingName: opt(200),
  type: z.enum(COMPANY_TYPES).default("OTHER"),
  phone: opt(40),
  email: z.union([z.literal(""), z.string().trim().email("Invalid email").max(200)]).optional().nullable().transform((s) => s || null),
  website: opt(200),
  background: opt(8000),
  notes: opt(8000),
  customFields: customFieldsSchema,
});

export interface DuplicateCandidate {
  id: string;
  label: string;
  status: string;
  reasons: string[];
}

function companyKeys(d: { legalName: string; operatingName?: string | null; phone?: string | null; email?: string | null; website?: string | null }) {
  const names = [normalizeCompanyName(d.legalName), d.operatingName ? normalizeCompanyName(d.operatingName) : null].filter((n): n is string => !!n);
  return { names, phone: normalizePhone(d.phone), domain: emailDomain(d.email) ?? websiteDomain(d.website) };
}

/** Possible duplicates by normalized name, phone, or company email/web domain. Merged records are excluded. */
export async function findCompanyDuplicates(d: z.input<typeof companyInput>, excludeId?: string): Promise<DuplicateCandidate[]> {
  const k = companyKeys({ legalName: d.legalName, operatingName: d.operatingName, phone: d.phone, email: d.email, website: d.website });
  const or: Prisma.CrmCompanyWhereInput[] = [{ normalizedName: { in: k.names } }];
  if (k.phone) or.push({ phoneNormalized: k.phone });
  if (k.domain) or.push({ emailDomain: k.domain });
  const rows = await db.crmCompany.findMany({ where: { status: { not: "MERGED" }, OR: or, ...(excludeId ? { id: { not: excludeId } } : {}) }, take: 20 });
  return rows.map((r) => ({
    id: r.id,
    label: r.legalName,
    status: r.status,
    reasons: [k.names.includes(r.normalizedName) && "same name", k.phone && r.phoneNormalized === k.phone && "same phone", k.domain && r.emailDomain === k.domain && "same email/web domain"].filter(Boolean) as string[],
  }));
}

function duplicateError(cands: DuplicateCandidate[]) {
  const list = cands.map((c) => `${c.label} (${c.reasons.join(", ")}${c.status === "ARCHIVED" ? ", archived" : ""})`).join("; ");
  return new AppError("CONFLICT", "Possible duplicate found. Open the existing record, or confirm this is a different company with a reason.", { duplicateOverrideReason: `Possible duplicate: ${list}` });
}

export async function createCompany(actor: Actor, input: z.input<typeof companyInput> & { duplicateOverrideReason?: string }) {
  await crmGuard(actor, "crm.edit", "company.create");
  const data = companyInput.parse(input);
  const override = input.duplicateOverrideReason?.trim();
  const dups = await findCompanyDuplicates(data);
  if (dups.length && (!override || override.length < 5)) throw duplicateError(dups);
  const k = companyKeys(data);
  return db.$transaction(async (tx) => {
    const c = await tx.crmCompany.create({
      data: { ...data, customFields: data.customFields, normalizedName: k.names[0], phoneNormalized: k.phone, emailDomain: k.domain, createdById: actor.userId! },
    });
    await recordAudit(tx, actor, { module: "crm", action: "company.create", entityType: "CrmCompany", entityId: c.id, after: c, reason: dups.length ? `Duplicate override: ${override} (candidates: ${dups.map((d) => d.id).join(",")})` : undefined, result: "SUCCESS" });
    return c;
  });
}

export async function updateCompany(actor: Actor, companyId: string, expectedVersion: number, input: z.input<typeof companyInput>) {
  await crmGuard(actor, "crm.edit", "company.update", { type: "CrmCompany", id: companyId });
  const before = await db.crmCompany.findUnique({ where: { id: companyId } });
  if (!before) throw notFound("Company");
  if (before.status === "MERGED") throw rule("This company was merged into another record and can no longer be edited.");
  const data = companyInput.parse(input);
  const k = companyKeys(data);
  return db.$transaction(async (tx) => {
    const res = await tx.crmCompany.updateMany({
      where: { id: companyId, version: expectedVersion },
      data: { ...data, customFields: data.customFields, normalizedName: k.names[0], phoneNormalized: k.phone, emailDomain: k.domain, version: { increment: 1 } },
    });
    if (res.count === 0) throw conflict("This company was changed by someone else. Reload and try again.");
    const after = await tx.crmCompany.findUniqueOrThrow({ where: { id: companyId } });
    await recordAudit(tx, actor, { module: "crm", action: "company.update", entityType: "CrmCompany", entityId: companyId, before, after, result: "SUCCESS" });
    return after;
  });
}

export async function setCompanyArchived(actor: Actor, companyId: string, archived: boolean, reason: string) {
  await crmGuard(actor, "crm.edit", archived ? "company.archive" : "company.restore", { type: "CrmCompany", id: companyId });
  const before = await db.crmCompany.findUnique({ where: { id: companyId } });
  if (!before) throw notFound("Company");
  if (before.status === "MERGED") throw rule("Merged records cannot be archived or restored.");
  if (reason.trim().length < 3) throw rule("A reason is required.");
  return db.$transaction(async (tx) => {
    const after = await tx.crmCompany.update({ where: { id: companyId }, data: { status: archived ? "ARCHIVED" : "ACTIVE", version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "crm", action: archived ? "company.archive" : "company.restore", entityType: "CrmCompany", entityId: companyId, before: { status: before.status }, after: { status: after.status }, reason, result: "SUCCESS" });
    return after;
  });
}

export const addressInput = z.object({
  kind: z.enum(["OFFICE", "MAILING", "BILLING"]),
  line1: z.string().trim().min(1, "Enter the street address").max(200),
  line2: opt(200),
  city: opt(100),
  region: opt(100),
  postalCode: opt(20),
  country: opt(100),
});

export async function upsertAddress(actor: Actor, companyId: string, input: z.input<typeof addressInput>) {
  await crmGuard(actor, "crm.edit", "company.address", { type: "CrmCompany", id: companyId });
  const company = await db.crmCompany.findUnique({ where: { id: companyId } });
  if (!company || company.status === "MERGED") throw notFound("Company");
  const data = addressInput.parse(input);
  return db.$transaction(async (tx) => {
    const before = await tx.crmAddress.findUnique({ where: { companyId_kind: { companyId, kind: data.kind } } });
    const a = await tx.crmAddress.upsert({ where: { companyId_kind: { companyId, kind: data.kind } }, create: { ...data, companyId }, update: data });
    await recordAudit(tx, actor, { module: "crm", action: "company.address", entityType: "CrmCompany", entityId: companyId, before, after: a, result: "SUCCESS" });
    return a;
  });
}

export async function removeAddress(actor: Actor, companyId: string, kind: "OFFICE" | "MAILING" | "BILLING") {
  await crmGuard(actor, "crm.edit", "company.address.remove", { type: "CrmCompany", id: companyId });
  const before = await db.crmAddress.findUnique({ where: { companyId_kind: { companyId, kind } } });
  if (!before) throw notFound("Address");
  return db.$transaction(async (tx) => {
    await tx.crmAddress.delete({ where: { id: before.id } });
    await recordAudit(tx, actor, { module: "crm", action: "company.address.remove", entityType: "CrmCompany", entityId: companyId, before, result: "SUCCESS" });
  });
}

export async function listCompanies(actor: Actor, filter: { q?: string; type?: CrmCompanyType; status?: "ACTIVE" | "ARCHIVED" | "ALL" } = {}) {
  await crmGuard(actor, "crm.read", "company.list");
  const q = filter.q?.trim();
  const phone = normalizePhone(q);
  const where: Prisma.CrmCompanyWhereInput = {
    status: filter.status === "ALL" ? { not: "MERGED" } : (filter.status ?? "ACTIVE"),
    ...(filter.type ? { type: filter.type } : {}),
    ...(q
      ? { OR: [{ legalName: { contains: q, mode: "insensitive" } }, { operatingName: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }, ...(phone ? [{ phoneNormalized: { contains: phone } }] : [])] }
      : {}),
  };
  const rows = await db.crmCompany.findMany({ where, orderBy: { legalName: "asc" }, take: 500, include: { addresses: { where: { kind: "OFFICE" } }, _count: { select: { employments: { where: { current: true } } } } } });
  return rows.map((r) => ({ ...r, currentContacts: r._count.employments }));
}

export async function getCompany(actor: Actor, companyId: string) {
  await crmGuard(actor, "crm.read", "company.view", { type: "CrmCompany", id: companyId });
  const c = await db.crmCompany.findUnique({
    where: { id: companyId },
    include: {
      addresses: true,
      employments: { include: { contact: { include: { channels: true } } }, orderBy: [{ current: "desc" }, { recordedAt: "desc" }] },
      interactions: { orderBy: { occurredAt: "desc" }, take: 200, include: { contact: { select: { id: true, firstName: true, lastName: true } } } },
      documentLinks: { include: { document: true } },
    },
  });
  if (!c) throw notFound("Company");
  const files = await Promise.all(c.documentLinks.map((l) => getFileMeta(l.document.fileId)));
  const people = await getUsersBasic([...new Set([c.createdById, ...c.interactions.map((i) => i.createdById)])]);
  const docLinkCounts = c.documentLinks.length ? await db.crmDocumentLink.groupBy({ by: ["documentId"], where: { documentId: { in: c.documentLinks.map((l) => l.documentId) } }, _count: true }) : [];
  return {
    ...c,
    customFields: (c.customFields ?? []) as Array<{ label: string; value: string }>,
    documents: c.documentLinks
      .filter((l) => !l.document.archived)
      .map((l, i) => ({ linkId: l.id, ...l.document, file: files[i], linkedTo: docLinkCounts.find((x) => x.documentId === l.documentId)?._count ?? 1 })),
    people,
  };
}
