import { z } from "zod";
import type { Prisma, TdrStatus } from "@prisma/client";
import { db, type Tx } from "@/lib/db";
import { AppError, conflict, notFound, rule, validation } from "@/lib/errors";
import { parseDateOnly } from "@/lib/dates";
import { normalizeText } from "@/lib/text";
import { ambiguityChoiceFor, resolveZonedTime, toLocalInput } from "@/lib/zoned-time";
import type { Actor } from "@/modules/platform/context";
import { can } from "@/modules/platform/permissions/check";
import { recordAudit } from "@/modules/platform/audit/service";
import { getUsersBasic, usersWithPermission } from "@/modules/platform/users/service";
import { isSwitchOn } from "@/modules/platform/switches/service";
import { getCompaniesBasic, getContactsBasic, searchCompanies, searchContacts, createContactFromTender } from "@/modules/crm/interface";
import { tenderGuard } from "./access";
import { recalculateReminders } from "./reminders";

const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((s) => s || null);
const optDate = z.string().trim().optional().nullable().transform((s) => (s ? parseDateOnly(s) : null));
const LOOKUP = "integration.b_c.client_lookup" as const;

export const STATUS_LABEL: Record<TdrStatus, string> = { INVITED: "Invited", IN_PROGRESS: "Estimating", SUBMITTED: "Submitted", WON: "Won", LOST: "Lost", DECLINED: "Declined", CANCELLED: "Cancelled", ARCHIVED: "Archived" };
export const OPEN_STATUSES: TdrStatus[] = ["INVITED", "IN_PROGRESS"];
export const EDITABLE_STATUSES: TdrStatus[] = ["INVITED", "IN_PROGRESS", "SUBMITTED"];

/** Allowed manual transitions. WON is only reachable through the award workflow (Phase 6). */
const TRANSITIONS: Record<TdrStatus, TdrStatus[]> = {
  INVITED: ["IN_PROGRESS", "DECLINED", "CANCELLED"],
  IN_PROGRESS: ["SUBMITTED", "DECLINED", "CANCELLED", "INVITED"],
  SUBMITTED: ["LOST", "CANCELLED", "IN_PROGRESS"],
  WON: ["ARCHIVED"],
  LOST: ["ARCHIVED"],
  DECLINED: ["ARCHIVED"],
  CANCELLED: ["ARCHIVED"],
  ARCHIVED: [],
};
const NEEDS_REASON: TdrStatus[] = ["DECLINED", "CANCELLED", "LOST", "IN_PROGRESS"];

export function allowedTransitions(status: TdrStatus): TdrStatus[] {
  return TRANSITIONS[status];
}

async function nextTenderCode(tx: Tx, year: number): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ value: number }>>`
    INSERT INTO tdr_counter (key, value) VALUES (${`tender:${year}`}, 1)
    ON CONFLICT (key) DO UPDATE SET value = tdr_counter.value + 1 RETURNING value`;
  return `T-${year}-${String(rows[0].value).padStart(4, "0")}`;
}

// ── Opportunities ──
export const opportunityInput = z.object({
  projectName: z.string().trim().min(2, "Enter the project name").max(200),
  addressLine1: optText(200),
  addressLine2: optText(200),
  city: optText(100),
  region: optText(100),
  postalCode: optText(20),
  notes: optText(4000),
});

function oppKeys(d: { projectName: string; addressLine1?: string | null; city?: string | null }) {
  return { name: normalizeText(d.projectName), address: d.addressLine1 ? normalizeText(`${d.addressLine1} ${d.city ?? ""}`) : null };
}

export async function findSimilarOpportunities(d: z.input<typeof opportunityInput>) {
  const k = oppKeys({ projectName: d.projectName, addressLine1: d.addressLine1, city: d.city });
  return db.tdrOpportunity.findMany({ where: { OR: [{ normalizedName: k.name }, ...(k.address ? [{ normalizedAddress: k.address }] : [])] }, include: { tenders: { select: { code: true, clientCompanyId: true, status: true } } }, take: 10 });
}

async function createOpportunity(tx: Tx, actor: Actor, d: z.output<typeof opportunityInput>) {
  const k = oppKeys(d);
  return tx.tdrOpportunity.create({ data: { ...d, normalizedName: k.name, normalizedAddress: k.address, createdById: actor.userId! } });
}

export async function updateOpportunity(actor: Actor, id: string, expectedVersion: number, input: z.input<typeof opportunityInput>) {
  await tenderGuard(actor, "tender.edit", "opportunity.update", { type: "TdrOpportunity", id });
  const before = await db.tdrOpportunity.findUnique({ where: { id } });
  if (!before) throw notFound("Opportunity");
  const d = opportunityInput.parse(input);
  const k = oppKeys(d);
  return db.$transaction(async (tx) => {
    const r = await tx.tdrOpportunity.updateMany({ where: { id, version: expectedVersion }, data: { ...d, normalizedName: k.name, normalizedAddress: k.address, version: { increment: 1 } } });
    if (!r.count) throw conflict("This opportunity was changed by someone else. Reload and try again.");
    const after = await tx.tdrOpportunity.findUniqueOrThrow({ where: { id } });
    await recordAudit(tx, actor, { module: "tender", action: "opportunity.update", entityType: "TdrOpportunity", entityId: id, before, after, result: "SUCCESS" });
    return after;
  });
}

export async function getOpportunity(actor: Actor, id: string) {
  await tenderGuard(actor, "tender.read", "opportunity.view", { type: "TdrOpportunity", id });
  const o = await db.tdrOpportunity.findUnique({ where: { id }, include: { tenders: { orderBy: { createdAt: "asc" } } } });
  if (!o) throw notFound("Opportunity");
  const companies = await clientNames(o.tenders.map((t) => t.clientCompanyId));
  const estimators = await getUsersBasic(o.tenders.map((t) => t.estimatorId).filter((x): x is string => !!x));
  return { ...o, companies, estimators };
}

// ── Tenders ──
const closingInput = z.object({
  closingLocal: z.string().min(1, "Enter the closing date and time"),
  closingTimezone: z.string().min(1, "Choose the timezone of the closing time"),
  closingAmbiguity: z.enum(["EARLIER", "LATER"]).optional().nullable(),
});

export const tenderInput = z.object({
  clientCompanyId: z.string().optional().nullable().transform((s) => s || null),
  clientContactId: z.string().optional().nullable().transform((s) => s || null),
  estimatorId: z.string().optional().nullable().transform((s) => s || null),
  invitationDate: optDate,
  siteVisitLocal: z.string().optional().nullable().transform((s) => s || null),
  siteVisitNotes: optText(1000),
  expectedStart: optDate,
  expectedEnd: optDate,
  scope: optText(8000),
  notes: optText(8000),
}).merge(closingInput);

/** Exact instant for a wall-clock time in a timezone; ambiguous and non-existent times are rejected with a clear message. */
export function resolveClosing(local: string, zone: string, choice?: "EARLIER" | "LATER" | null, field = "closingLocal"): Date {
  const r = resolveZonedTime(local, zone, choice);
  if (r.ok) return r.instant;
  if (r.reason === "INVALID_ZONE") throw validation("Unknown timezone.", { closingTimezone: `"${zone}" is not a valid IANA timezone.` });
  if (r.reason === "INVALID_TIME") throw validation("Invalid date/time.", { [field]: "Use a valid date and time." });
  // NONEXISTENT (spring-forward gap)
  if (r.reason !== "AMBIGUOUS") throw validation("That time does not exist in this timezone (clocks spring forward).", { [field]: `${local} does not exist in ${zone}. Check the invitation.` });
  const fmt = (o: number) => `UTC${o >= 0 ? "+" : "−"}${String(Math.floor(Math.abs(o) / 60)).padStart(2, "0")}:${String(Math.abs(o) % 60).padStart(2, "0")}`;
  throw new AppError("VALIDATION", "Ambiguous closing time: clocks fall back and this time happens twice.", {
    closingAmbiguity: `${local} happens twice in ${zone}: first at ${fmt(r.earlier.offsetMinutes)} (earlier), then at ${fmt(r.later.offsetMinutes)} (later). Confirm which one the invitation means.`,
  });
}

async function assertEstimator(userId: string | null) {
  if (!userId) return;
  const ok = (await usersWithPermission(["tender.edit", "tender.estimate.edit"])).some((u) => u.id === userId);
  if (!ok) throw validation("The selected estimator does not have tender access.", { estimatorId: "Choose an active user with tender access." });
}

async function assertCrmRefs(companyId: string | null, contactId: string | null) {
  if (!companyId && !contactId) return { companyId, contactId };
  if (!(await isSwitchOn("module.crm")) || !(await isSwitchOn(LOOKUP))) throw rule("CRM client lookup is switched off; the client cannot be changed right now.");
  let co = companyId;
  if (companyId) {
    const c = (await getCompaniesBasic([companyId], LOOKUP)).get(companyId);
    if (!c) throw notFound("Client company");
    co = c.id;
  }
  let ct = contactId;
  if (contactId) {
    const c = (await getContactsBasic([contactId], LOOKUP)).get(contactId);
    if (!c) throw notFound("Client contact");
    if (co && c.companyId !== co) throw validation("The client estimator does not work for the selected client company.", { clientContactId: `${c.name} works for ${c.companyName ?? "no company"}.` });
    ct = c.id;
  }
  return { companyId: co, contactId: ct };
}

export async function createTender(actor: Actor, input: z.input<typeof tenderInput> & { opportunityId?: string | null; opportunity?: z.input<typeof opportunityInput>; opportunityOverrideReason?: string; duplicateOverrideReason?: string }) {
  await tenderGuard(actor, "tender.edit", "tender.create");
  const data = tenderInput.parse(input);
  const closingAt = resolveClosing(data.closingLocal, data.closingTimezone, data.closingAmbiguity);
  const siteVisitAt = data.siteVisitLocal ? resolveClosing(data.siteVisitLocal, data.closingTimezone, null, "siteVisitLocal") : null;
  if (data.expectedStart && data.expectedEnd && data.expectedStart > data.expectedEnd) throw validation("Expected end is before expected start.", { expectedEnd: "Must be on or after the expected start." });
  await assertEstimator(data.estimatorId);
  const refs = await assertCrmRefs(data.clientCompanyId, data.clientContactId);

  let oppInput: z.output<typeof opportunityInput> | null = null;
  if (!input.opportunityId) {
    if (!input.opportunity) throw validation("Choose the project (opportunity) or describe a new one.");
    oppInput = opportunityInput.parse(input.opportunity);
    const similar = await findSimilarOpportunities(oppInput);
    if (similar.length && (input.opportunityOverrideReason?.trim().length ?? 0) < 5) {
      throw new AppError("CONFLICT", "This project may already exist. If another contractor invited us to the same project, choose the existing project instead of creating a new one.", {
        opportunityOverrideReason: `Similar: ${similar.map((s) => `${s.projectName}${s.city ? ` (${s.city})` : ""} — ${s.tenders.map((t) => t.code).join(", ") || "no tenders"}`).join("; ")}`,
      });
    }
  } else if (!(await db.tdrOpportunity.findUnique({ where: { id: input.opportunityId } }))) throw notFound("Opportunity");

  // One invitation per contractor per opportunity (multiple contractors = multiple tenders).
  if (input.opportunityId && refs.companyId) {
    const same = await db.tdrTender.findFirst({ where: { opportunityId: input.opportunityId, clientCompanyId: refs.companyId, status: { notIn: ["CANCELLED"] } } });
    if (same && (input.duplicateOverrideReason?.trim().length ?? 0) < 5) {
      throw new AppError("CONFLICT", `${same.code} already records an invitation from this contractor for this project.`, { duplicateOverrideReason: `Existing tender ${same.code}. Give a reason to record a second invitation (e.g. separate scope package).` });
    }
  }

  return db.$transaction(async (tx) => {
    const opp = input.opportunityId ? await tx.tdrOpportunity.findUniqueOrThrow({ where: { id: input.opportunityId } }) : await createOpportunity(tx, actor, oppInput!);
    const code = await nextTenderCode(tx, new Date().getUTCFullYear());
    const t = await tx.tdrTender.create({
      data: {
        code, opportunityId: opp.id, clientCompanyId: refs.companyId, clientContactId: refs.contactId, estimatorId: data.estimatorId, invitationDate: data.invitationDate,
        closingAt, closingTimezone: data.closingTimezone, closingLocal: data.closingLocal, siteVisitAt, siteVisitNotes: data.siteVisitNotes,
        expectedStart: data.expectedStart, expectedEnd: data.expectedEnd, scope: data.scope, notes: data.notes,
        duplicateOverrideReason: input.duplicateOverrideReason?.trim() || null, createdById: actor.userId!,
      },
    });
    await recordAudit(tx, actor, { module: "tender", action: "tender.create", entityType: "TdrTender", entityId: t.id, after: t, reason: [input.opportunityOverrideReason && `New project despite similar: ${input.opportunityOverrideReason}`, input.duplicateOverrideReason && `Second invitation: ${input.duplicateOverrideReason}`].filter(Boolean).join(" · ") || undefined, result: "SUCCESS" });
    await recalculateReminders(tx, t.id, actor);
    return t;
  });
}

export async function updateTender(actor: Actor, tenderId: string, expectedVersion: number, input: z.input<typeof tenderInput>) {
  await tenderGuard(actor, "tender.edit", "tender.update", { type: "TdrTender", id: tenderId });
  const before = await db.tdrTender.findUnique({ where: { id: tenderId } });
  if (!before) throw notFound("Tender");
  if (!EDITABLE_STATUSES.includes(before.status)) throw rule(`A ${STATUS_LABEL[before.status].toLowerCase()} tender can no longer be edited.`);
  const data = tenderInput.parse(input);
  const closingAt = resolveClosing(data.closingLocal, data.closingTimezone, data.closingAmbiguity);
  const siteVisitAt = data.siteVisitLocal ? resolveClosing(data.siteVisitLocal, data.closingTimezone, null, "siteVisitLocal") : null;
  if (data.expectedStart && data.expectedEnd && data.expectedStart > data.expectedEnd) throw validation("Expected end is before expected start.", { expectedEnd: "Must be on or after the expected start." });
  await assertEstimator(data.estimatorId);
  const refs = data.clientCompanyId === before.clientCompanyId && data.clientContactId === before.clientContactId ? { companyId: before.clientCompanyId, contactId: before.clientContactId } : await assertCrmRefs(data.clientCompanyId, data.clientContactId);
  return db.$transaction(async (tx) => {
    const r = await tx.tdrTender.updateMany({
      where: { id: tenderId, version: expectedVersion },
      data: {
        clientCompanyId: refs.companyId, clientContactId: refs.contactId, estimatorId: data.estimatorId, invitationDate: data.invitationDate, closingAt, closingTimezone: data.closingTimezone, closingLocal: data.closingLocal,
        siteVisitAt, siteVisitNotes: data.siteVisitNotes, expectedStart: data.expectedStart, expectedEnd: data.expectedEnd, scope: data.scope, notes: data.notes, version: { increment: 1 },
      },
    });
    if (!r.count) throw conflict("This tender was changed by someone else. Reload and try again.");
    const after = await tx.tdrTender.findUniqueOrThrow({ where: { id: tenderId } });
    const deadlineChanged = before.closingAt.getTime() !== closingAt.getTime();
    await recordAudit(tx, actor, { module: "tender", action: deadlineChanged ? "tender.deadline_change" : "tender.update", entityType: "TdrTender", entityId: tenderId, before, after, result: "SUCCESS" });
    await recalculateReminders(tx, tenderId, actor);
    return after;
  });
}

export async function setTenderStatus(actor: Actor, tenderId: string, to: TdrStatus, opts: { reason?: string; revisionId?: string } = {}) {
  await tenderGuard(actor, "tender.edit", "tender.status", { type: "TdrTender", id: tenderId });
  const t = await db.tdrTender.findUnique({ where: { id: tenderId } });
  if (!t) throw notFound("Tender");
  if (to === "WON") throw rule("Use the award workflow to mark a tender Won.");
  if (!TRANSITIONS[t.status].includes(to)) throw rule(`A ${STATUS_LABEL[t.status].toLowerCase()} tender cannot be moved to ${STATUS_LABEL[to].toLowerCase()}.`);
  const reason = opts.reason?.trim();
  if (NEEDS_REASON.includes(to) && (!reason || reason.length < 3)) throw validation("A reason is required.", { reason: "Explain the status change." });
  let submit: Prisma.TdrTenderUpdateInput = {};
  if (to === "SUBMITTED") {
    if (!can(actor, "tender.estimate.edit")) throw rule("Recording a submission requires estimate permission.");
    const rev = opts.revisionId ? await db.tdrEstimateRevision.findFirst({ where: { id: opts.revisionId, tenderId } }) : null;
    if (!rev) throw validation("Choose the final estimate revision that was submitted.", { revisionId: "Required" });
    if (rev.status !== "FINAL" || rev.bidPrice === null) throw rule("Only a finalized estimate revision can be submitted.");
    submit = { submittedAt: new Date(), submittedRevisionId: rev.id, submittedPrice: rev.bidPrice, submittedCurrency: rev.currency };
  }
  return db.$transaction(async (tx) => {
    const r = await tx.tdrTender.updateMany({ where: { id: tenderId, status: t.status }, data: { status: to, statusReason: reason ?? null, version: { increment: 1 } } });
    if (!r.count) throw conflict("The tender status changed meanwhile. Reload and try again.");
    const after = Object.keys(submit).length ? await tx.tdrTender.update({ where: { id: tenderId }, data: submit }) : await tx.tdrTender.findUniqueOrThrow({ where: { id: tenderId } });
    await tx.tdrStatusChange.create({ data: { tenderId, fromStatus: t.status, toStatus: to, reason: reason ?? null, changedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "tender", action: "tender.status", entityType: "TdrTender", entityId: tenderId, before: { status: t.status }, after: { status: to, submittedPrice: after.submittedPrice?.toString(), submittedCurrency: after.submittedCurrency }, reason, result: "SUCCESS" });
    await recalculateReminders(tx, tenderId, actor);
    return after;
  });
}

async function clientNames(ids: Array<string | null>) {
  const list = ids.filter((x): x is string => !!x);
  if (!list.length) return new Map<string, { id: string; name: string }>();
  if (!(await isSwitchOn("module.crm")) || !(await isSwitchOn(LOOKUP))) return null;
  const m = await getCompaniesBasic(list, LOOKUP);
  return new Map([...m].map(([k, v]) => [k, { id: v.id, name: v.name }]));
}

export async function listTenders(actor: Actor, filter: { q?: string; status?: TdrStatus | "OPEN" | "ALL"; estimatorId?: string } = {}) {
  await tenderGuard(actor, "tender.read", "tender.list");
  const q = filter.q?.trim();
  const where: Prisma.TdrTenderWhereInput = {
    ...(filter.status === "OPEN" || !filter.status ? { status: { in: ["INVITED", "IN_PROGRESS", "SUBMITTED"] } } : filter.status === "ALL" ? {} : { status: filter.status }),
    ...(filter.estimatorId ? { estimatorId: filter.estimatorId } : {}),
    ...(q ? { OR: [{ code: { contains: q, mode: "insensitive" } }, { opportunity: { projectName: { contains: q, mode: "insensitive" } } }, { opportunity: { city: { contains: q, mode: "insensitive" } } }] } : {}),
  };
  const rows = await db.tdrTender.findMany({ where, include: { opportunity: true }, orderBy: { closingAt: "asc" }, take: 500 });
  const [companies, estimators] = await Promise.all([clientNames(rows.map((r) => r.clientCompanyId)), getUsersBasic([...new Set(rows.map((r) => r.estimatorId).filter((x): x is string => !!x))])]);
  return { rows, companies, estimators };
}

export async function getTender(actor: Actor, tenderId: string) {
  await tenderGuard(actor, "tender.read", "tender.view", { type: "TdrTender", id: tenderId });
  const t = await db.tdrTender.findUnique({
    where: { id: tenderId },
    include: {
      opportunity: { include: { tenders: { select: { id: true, code: true, clientCompanyId: true, status: true } } } },
      estimates: { orderBy: { revision: "desc" }, select: { id: true, revision: true, status: true, currency: true, bidPrice: true, totalCost: true, finalizedAt: true, createdAt: true } },
      statusLog: { orderBy: { changedAt: "desc" } },
    },
  });
  if (!t) throw notFound("Tender");
  const crmOn = (await isSwitchOn("module.crm")) && (await isSwitchOn(LOOKUP));
  const [company, contact, siblings] = crmOn
    ? await Promise.all([
        t.clientCompanyId ? getCompaniesBasic([t.clientCompanyId], LOOKUP).then((m) => m.get(t.clientCompanyId!) ?? null) : null,
        t.clientContactId ? getContactsBasic([t.clientContactId], LOOKUP).then((m) => m.get(t.clientContactId!) ?? null) : null,
        clientNames(t.opportunity.tenders.map((x) => x.clientCompanyId)),
      ])
    : [null, null, null];
  const people = await getUsersBasic([...new Set([t.createdById, t.estimatorId, ...t.statusLog.map((s) => s.changedById)].filter((x): x is string => !!x))]);
  return { ...t, crmAvailable: crmOn, company, contact, siblingCompanies: siblings, people, closingLocalInput: toLocalInput(t.closingAt, t.closingTimezone), closingAmbiguityInput: ambiguityChoiceFor(t.closingAt, t.closingTimezone), siteVisitLocalInput: t.siteVisitAt ? toLocalInput(t.siteVisitAt, t.closingTimezone) : "" };
}

export async function estimatorOptions(actor: Actor) {
  await tenderGuard(actor, "tender.read", "tender.estimators");
  return usersWithPermission(["tender.edit", "tender.estimate.edit"]);
}

// ── Lookups for forms ──
export async function lookupClientCompanies(actor: Actor, q: string) {
  await tenderGuard(actor, "tender.edit", "lookup.company");
  return searchCompanies(q, LOOKUP, 15);
}

export async function lookupClientContacts(actor: Actor, q: string, companyId?: string | null) {
  await tenderGuard(actor, "tender.edit", "lookup.contact");
  return searchContacts(q, LOOKUP, { companyId: companyId || undefined, limit: 15 });
}

export async function lookupOpportunities(actor: Actor, q: string) {
  await tenderGuard(actor, "tender.read", "lookup.opportunity");
  const term = q.trim();
  if (term.length < 2) return [];
  return db.tdrOpportunity.findMany({
    where: { OR: [{ projectName: { contains: term, mode: "insensitive" } }, { addressLine1: { contains: term, mode: "insensitive" } }, { city: { contains: term, mode: "insensitive" } }] },
    include: { _count: { select: { tenders: true } } },
    orderBy: { createdAt: "desc" },
    take: 15,
  });
}


const newClientContactInput = z.object({
  firstName: z.string().trim().min(1, "Enter the first name").max(100),
  lastName: z.string().trim().min(1, "Enter the last name").max(100),
  position: z.string().trim().max(150).optional(),
  email: z.string().trim().max(200).optional(),
  phone: z.string().trim().max(60).optional(),
  duplicateOverrideReason: z.string().trim().max(500).optional(),
});

/**
 * C → B: create the client's estimator as a CRM contact (through CRM's interface, with the user's own crm.edit
 * permission and the integration switch) and set it as this tender's client estimator.
 */
export async function addClientContactFromTender(actor: Actor, tenderId: string, expectedVersion: number, input: z.input<typeof newClientContactInput>) {
  await tenderGuard(actor, "tender.edit", "tender.client_contact_create", { type: "TdrTender", id: tenderId });
  const t = await db.tdrTender.findUnique({ where: { id: tenderId } });
  if (!t) throw notFound("Tender");
  if (!EDITABLE_STATUSES.includes(t.status)) throw rule(`A ${STATUS_LABEL[t.status].toLowerCase()} tender can no longer be edited.`);
  if (!t.clientCompanyId) throw rule("Choose the client company first.");
  if (t.version !== expectedVersion) throw conflict("This tender was changed by someone else. Reload and try again.");
  const d = newClientContactInput.parse(input);
  if (!d.email && !d.phone) throw validation("Enter an email address or a phone number.", { email: "Email or phone required" });
  const contact = await createContactFromTender(actor, {
    firstName: d.firstName, lastName: d.lastName, position: d.position || undefined, roles: ["ESTIMATOR"], companyId: t.clientCompanyId,
    channels: [...(d.email ? [{ kind: "EMAIL" as const, value: d.email, isPrimary: true }] : []), ...(d.phone ? [{ kind: "PHONE" as const, value: d.phone, isPrimary: true }] : [])],
    duplicateOverrideReason: d.duplicateOverrideReason || undefined,
  });
  return db.$transaction(async (tx) => {
    const u = await tx.tdrTender.updateMany({ where: { id: tenderId, version: expectedVersion }, data: { clientContactId: contact.id, version: { increment: 1 } } });
    if (!u.count) throw conflict("The contact was created in CRM, but the tender changed meanwhile. Select the new contact in the tender details.");
    await recordAudit(tx, actor, { module: "tender", action: "tender.client_contact_set", entityType: "TdrTender", entityId: tenderId, before: { clientContactId: t.clientContactId }, after: { clientContactId: contact.id, createdInCrm: true }, result: "SUCCESS" });
    return contact;
  });
}
