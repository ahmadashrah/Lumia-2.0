import { z } from "zod";
import type { CrmContactRole, Prisma } from "@prisma/client";
import { db, type Tx } from "@/lib/db";
import { AppError, conflict, notFound, rule } from "@/lib/errors";
import { parseDateOnly, todayDateOnly } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getFileMeta } from "@/modules/platform/files/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { crmGuard } from "./access";
import type { DuplicateCandidate } from "./companies";
import { normalizeEmail, normalizePersonName, normalizePhone } from "./normalize";

const opt = (max: number) => z.string().trim().max(max).optional().nullable().transform((s) => s || null);
export const CONTACT_ROLES = ["PROJECT_MANAGER", "SUPERINTENDENT", "ESTIMATOR", "EXECUTIVE", "PROPERTY_MANAGER", "ACCOUNTS_PAYABLE", "OTHER"] as const;
export const ROLE_LABEL: Record<CrmContactRole, string> = {
  PROJECT_MANAGER: "Project manager",
  SUPERINTENDENT: "Superintendent",
  ESTIMATOR: "Estimator",
  EXECUTIVE: "Executive",
  PROPERTY_MANAGER: "Property manager",
  ACCOUNTS_PAYABLE: "Accounts payable",
  OTHER: "Other",
};

const channel = z.object({
  kind: z.enum(["EMAIL", "PHONE", "MOBILE"]),
  value: z.string().trim().min(1).max(200),
  label: opt(40),
  isPrimary: z.boolean().default(false),
});

export const contactInput = z
  .object({
    firstName: z.string().trim().min(1, "Enter the first name").max(100),
    lastName: z.string().trim().min(1, "Enter the last name").max(100),
    position: opt(150),
    department: opt(150),
    roles: z.array(z.enum(CONTACT_ROLES)).max(7).default([]),
    notes: opt(8000),
    channels: z.array(channel).max(12).default([]),
  })
  .superRefine((v, ctx) => {
    v.channels.forEach((c, i) => {
      if (c.kind === "EMAIL" && !z.string().email().safeParse(c.value).success) ctx.addIssue({ code: "custom", message: `"${c.value}" is not a valid email`, path: ["channels", i] });
      if (c.kind !== "EMAIL" && !normalizePhone(c.value)) ctx.addIssue({ code: "custom", message: `"${c.value}" is not a valid phone number`, path: ["channels", i] });
    });
  });

function normChannel(c: { kind: string; value: string }) {
  return c.kind === "EMAIL" ? normalizeEmail(c.value) : normalizePhone(c.value)!;
}

function dedupeChannels<T extends { kind: "EMAIL" | "PHONE" | "MOBILE"; value: string; label: string | null; isPrimary: boolean }>(chs: T[]) {
  const seen = new Set<string>();
  const out: Array<T & { normalized: string }> = [];
  for (const c of chs) {
    const n = normChannel(c);
    const key = `${c.kind}:${n}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...c, normalized: n });
  }
  // At most one primary per kind.
  for (const kind of ["EMAIL", "PHONE", "MOBILE"] as const) {
    const ofKind = out.filter((c) => c.kind === kind);
    if (ofKind.length && !ofKind.some((c) => c.isPrimary)) ofKind[0].isPrimary = true;
    let seenPrimary = false;
    for (const c of ofKind) {
      if (c.isPrimary && seenPrimary) c.isPrimary = false;
      if (c.isPrimary) seenPrimary = true;
    }
  }
  return out;
}

/** Possible duplicates: shared email, shared phone, or same name (stronger when at the same company). */
export async function findContactDuplicates(d: { firstName: string; lastName: string; companyId?: string | null; channels?: Array<{ kind: string; value: string }> }, excludeId?: string): Promise<DuplicateCandidate[]> {
  const name = normalizePersonName(d.firstName, d.lastName);
  const norms = (d.channels ?? []).map((c) => (c.kind === "EMAIL" ? normalizeEmail(c.value) : normalizePhone(c.value))).filter((x): x is string => !!x);
  const rows = await db.crmContact.findMany({
    where: { status: { not: "MERGED" }, ...(excludeId ? { id: { not: excludeId } } : {}), OR: [{ normalizedName: name }, ...(norms.length ? [{ channels: { some: { normalized: { in: norms } } } }] : [])] },
    include: { channels: true },
    take: 20,
  });
  const companies = await db.crmCompany.findMany({ where: { id: { in: rows.map((r) => r.currentCompanyId).filter((x): x is string => !!x) } }, select: { id: true, legalName: true } });
  return rows.map((r) => {
    const shared = r.channels.filter((c) => norms.includes(c.normalized));
    const reasons = [
      r.normalizedName === name && (d.companyId && r.currentCompanyId === d.companyId ? "same name at the same company" : "same name"),
      ...shared.map((c) => `same ${c.kind === "EMAIL" ? "email" : "phone"} ${c.value}`),
    ].filter(Boolean) as string[];
    const company = companies.find((c) => c.id === r.currentCompanyId)?.legalName;
    return { id: r.id, label: `${r.firstName} ${r.lastName}${company ? ` (${company})` : ""}`, status: r.status, reasons };
  });
}

async function assertCompanyUsable(tx: Tx, companyId: string) {
  const c = await tx.crmCompany.findUnique({ where: { id: companyId } });
  if (!c) throw notFound("Company");
  if (c.status === "MERGED") throw rule(`"${c.legalName}" was merged into another company. Choose the surviving record.`);
  if (c.status === "ARCHIVED") throw rule(`"${c.legalName}" is archived. Restore it before linking contacts.`);
  return c;
}

export async function createContact(actor: Actor, input: z.input<typeof contactInput> & { companyId?: string | null; duplicateOverrideReason?: string }, opts: { action?: string } = {}) {
  await crmGuard(actor, "crm.edit", opts.action ?? "contact.create");
  const data = contactInput.parse(input);
  const companyId = input.companyId || null;
  const override = input.duplicateOverrideReason?.trim();
  const dups = await findContactDuplicates({ ...data, companyId });
  if (dups.length && (!override || override.length < 5)) {
    const list = dups.map((c) => `${c.label} — ${c.reasons.join(", ")}`).join("; ");
    throw new AppError("CONFLICT", "Possible duplicate contact. Open the existing record, or confirm this is a different person with a reason.", { duplicateOverrideReason: `Possible duplicate: ${list}` });
  }
  const channels = dedupeChannels(data.channels);
  return db.$transaction(async (tx) => {
    if (companyId) await assertCompanyUsable(tx, companyId);
    const c = await tx.crmContact.create({
      data: {
        firstName: data.firstName, lastName: data.lastName, normalizedName: normalizePersonName(data.firstName, data.lastName), position: data.position, department: data.department,
        roles: data.roles, notes: data.notes, currentCompanyId: companyId, createdById: actor.userId!,
        channels: { create: channels.map((ch) => ({ kind: ch.kind, value: ch.value, normalized: ch.normalized, label: ch.label, isPrimary: ch.isPrimary })) },
      },
      include: { channels: true },
    });
    if (companyId) await tx.crmEmployment.create({ data: { contactId: c.id, companyId, position: data.position, department: data.department, startDate: null, current: true, recordedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "crm", action: opts.action ?? "contact.create", entityType: "CrmContact", entityId: c.id, after: c, reason: dups.length ? `Duplicate override: ${override} (candidates: ${dups.map((d) => d.id).join(",")})` : undefined, result: "SUCCESS" });
    return c;
  });
}

export async function updateContact(actor: Actor, contactId: string, expectedVersion: number, input: z.input<typeof contactInput>) {
  await crmGuard(actor, "crm.edit", "contact.update", { type: "CrmContact", id: contactId });
  const before = await db.crmContact.findUnique({ where: { id: contactId }, include: { channels: true } });
  if (!before) throw notFound("Contact");
  if (before.status === "MERGED") throw rule("This contact was merged into another record and can no longer be edited.");
  const data = contactInput.parse(input);
  const channels = dedupeChannels(data.channels);
  return db.$transaction(async (tx) => {
    const res = await tx.crmContact.updateMany({
      where: { id: contactId, version: expectedVersion },
      data: { firstName: data.firstName, lastName: data.lastName, normalizedName: normalizePersonName(data.firstName, data.lastName), position: data.position, department: data.department, roles: data.roles, notes: data.notes, version: { increment: 1 } },
    });
    if (res.count === 0) throw conflict("This contact was changed by someone else. Reload and try again.");
    await tx.crmContactChannel.deleteMany({ where: { contactId } });
    if (channels.length) await tx.crmContactChannel.createMany({ data: channels.map((ch) => ({ contactId, kind: ch.kind, value: ch.value, normalized: ch.normalized, label: ch.label, isPrimary: ch.isPrimary })) });
    // Position/department changes at the same employer update the open employment record (previous values stay in the audit log).
    await tx.crmEmployment.updateMany({ where: { contactId, current: true }, data: { position: data.position, department: data.department } });
    const after = await tx.crmContact.findUniqueOrThrow({ where: { id: contactId }, include: { channels: true } });
    await recordAudit(tx, actor, { module: "crm", action: "contact.update", entityType: "CrmContact", entityId: contactId, before, after, result: "SUCCESS" });
    return after;
  });
}

export const employerChangeInput = z.object({
  companyId: z.string().optional().nullable().transform((s) => s || null),
  position: opt(150),
  department: opt(150),
  effectiveDate: z.string().optional().transform((s) => (s ? parseDateOnly(s) : todayDateOnly())),
  note: opt(500),
});

/** Employer change: the open employment is closed (kept forever) and a new one opened. History is never overwritten. */
export async function changeEmployer(actor: Actor, contactId: string, input: z.input<typeof employerChangeInput>) {
  await crmGuard(actor, "crm.edit", "contact.employer_change", { type: "CrmContact", id: contactId });
  const before = await db.crmContact.findUnique({ where: { id: contactId } });
  if (!before || before.status === "MERGED") throw notFound("Contact");
  const data = employerChangeInput.parse(input);
  if (data.companyId === before.currentCompanyId) throw rule("The contact already works for this company. Edit the contact to change the position.");
  return db.$transaction(async (tx) => {
    if (data.companyId) await assertCompanyUsable(tx, data.companyId);
    await tx.crmEmployment.updateMany({ where: { contactId, current: true }, data: { current: false, endDate: data.effectiveDate } });
    if (data.companyId) await tx.crmEmployment.create({ data: { contactId, companyId: data.companyId, position: data.position, department: data.department, startDate: data.effectiveDate, current: true, note: data.note, recordedById: actor.userId! } });
    const after = await tx.crmContact.update({ where: { id: contactId }, data: { currentCompanyId: data.companyId, position: data.position, department: data.department, version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "crm", action: "contact.employer_change", entityType: "CrmContact", entityId: contactId, before: { companyId: before.currentCompanyId, position: before.position }, after: { companyId: after.currentCompanyId, position: after.position, effectiveDate: data.effectiveDate }, reason: data.note ?? undefined, result: "SUCCESS" });
    return after;
  });
}

export async function setContactArchived(actor: Actor, contactId: string, archived: boolean, reason: string) {
  await crmGuard(actor, "crm.edit", archived ? "contact.archive" : "contact.restore", { type: "CrmContact", id: contactId });
  const before = await db.crmContact.findUnique({ where: { id: contactId } });
  if (!before) throw notFound("Contact");
  if (before.status === "MERGED") throw rule("Merged records cannot be archived or restored.");
  if (reason.trim().length < 3) throw rule("A reason is required.");
  return db.$transaction(async (tx) => {
    const after = await tx.crmContact.update({ where: { id: contactId }, data: { status: archived ? "ARCHIVED" : "ACTIVE", version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "crm", action: archived ? "contact.archive" : "contact.restore", entityType: "CrmContact", entityId: contactId, before: { status: before.status }, after: { status: after.status }, reason, result: "SUCCESS" });
    return after;
  });
}

export async function listContacts(actor: Actor, filter: { q?: string; companyId?: string; role?: CrmContactRole; status?: "ACTIVE" | "ARCHIVED" | "ALL" } = {}) {
  await crmGuard(actor, "crm.read", "contact.list");
  const q = filter.q?.trim();
  const phone = normalizePhone(q);
  const tokens = q ? q.split(/\s+/).filter(Boolean).slice(0, 4) : [];
  const where: Prisma.CrmContactWhereInput = {
    status: filter.status === "ALL" ? { not: "MERGED" } : (filter.status ?? "ACTIVE"),
    ...(filter.companyId ? { currentCompanyId: filter.companyId } : {}),
    ...(filter.role ? { roles: { has: filter.role } } : {}),
    ...(q
      ? {
          OR: [
            { AND: tokens.map((t) => ({ OR: [{ firstName: { contains: t, mode: "insensitive" as const } }, { lastName: { contains: t, mode: "insensitive" as const } }] })) },
            { channels: { some: { normalized: { contains: q.toLowerCase() } } } },
            ...(phone ? [{ channels: { some: { normalized: { contains: phone } } } }] : []),
          ],
        }
      : {}),
  };
  const rows = await db.crmContact.findMany({ where, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 500, include: { channels: true } });
  const companies = await db.crmCompany.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.currentCompanyId).filter((x): x is string => !!x))] } }, select: { id: true, legalName: true } });
  return rows.map((r) => ({ ...r, companyName: companies.find((c) => c.id === r.currentCompanyId)?.legalName ?? null }));
}

export async function getContact(actor: Actor, contactId: string) {
  await crmGuard(actor, "crm.read", "contact.view", { type: "CrmContact", id: contactId });
  const c = await db.crmContact.findUnique({
    where: { id: contactId },
    include: {
      channels: { orderBy: [{ kind: "asc" }, { isPrimary: "desc" }] },
      employments: { include: { company: { select: { id: true, legalName: true, status: true } } }, orderBy: [{ current: "desc" }, { recordedAt: "desc" }] },
      interactions: { orderBy: { occurredAt: "desc" }, take: 200, include: { company: { select: { id: true, legalName: true } } } },
      documentLinks: { include: { document: true } },
    },
  });
  if (!c) throw notFound("Contact");
  const files = await Promise.all(c.documentLinks.map((l) => getFileMeta(l.document.fileId)));
  const people = await getUsersBasic([...new Set([c.createdById, ...c.interactions.map((i) => i.createdById), ...c.employments.map((e) => e.recordedById)])]);
  const company = c.currentCompanyId ? c.employments.find((e) => e.current)?.company ?? null : null;
  return { ...c, company, documents: c.documentLinks.filter((l) => !l.document.archived).map((l, i) => ({ linkId: l.id, ...l.document, file: files[i] })), people };
}
