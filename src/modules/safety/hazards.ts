import { z } from "zod";
import type { Prisma, SfyHazardStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, forbidden, notFound, rule, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { can, isCeo } from "@/modules/platform/permissions/check";
import { recordAudit } from "@/modules/platform/audit/service";
import { storeFile } from "@/modules/platform/files/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { projectLabelsForSafety } from "@/modules/ops/interface";
import { assertProjectAccess, canConfidential, EMPLOYEE, isStaffReader, normalize, safetyGuard, STAFF_READ, withCodeRetry, yearCode } from "./access";

/**
 * Hazard register. Reporting is never penalized (nothing here touches points or scores). LUMIA never declares a site
 * safe: a hazard is closed only when a person verifies the corrective action. Statuses change only by a person.
 */
const MANAGE = "safety.hazards.manage";
const REPORT = [EMPLOYEE, ...STAFF_READ];

export const STATUS_LABEL: Record<SfyHazardStatus, string> = {
  REPORTED: "Reported",
  UNDER_REVIEW: "Under review",
  CORRECTIVE_ACTION_REQUIRED: "Corrective action required",
  AWAITING_VERIFICATION: "Awaiting verification",
  RESOLVED: "Resolved",
  REOPENED: "Reopened",
};
const TRANSITIONS: Record<SfyHazardStatus, SfyHazardStatus[]> = {
  REPORTED: ["UNDER_REVIEW", "CORRECTIVE_ACTION_REQUIRED"],
  UNDER_REVIEW: ["CORRECTIVE_ACTION_REQUIRED", "AWAITING_VERIFICATION"],
  CORRECTIVE_ACTION_REQUIRED: ["AWAITING_VERIFICATION"],
  AWAITING_VERIFICATION: ["RESOLVED", "CORRECTIVE_ACTION_REQUIRED"],
  RESOLVED: ["REOPENED"],
  REOPENED: ["UNDER_REVIEW", "CORRECTIVE_ACTION_REQUIRED"],
};
export const nextStatuses = (s: SfyHazardStatus) => TRANSITIONS[s];
export const OPEN_STATUSES: SfyHazardStatus[] = ["REPORTED", "UNDER_REVIEW", "CORRECTIVE_ACTION_REQUIRED", "AWAITING_VERIFICATION", "REOPENED"];

const reportInput = z.object({
  projectId: z.string().optional().nullable().transform((s) => s || null),
  siteLabel: z.string().trim().max(200).optional().nullable().transform((s) => s || null),
  location: z.string().trim().min(2, "Say where the hazard is.").max(300),
  description: z.string().trim().min(5, "Describe the hazard.").max(5000),
  activity: z.string().trim().max(300).optional().nullable().transform((s) => s || null),
  existingControls: z.string().trim().max(2000).optional().nullable().transform((s) => s || null),
  immediateAttention: z.boolean().default(false),
  confidential: z.boolean().default(false),
});

async function event(tx: Prisma.TransactionClient, hazardId: string, actor: Actor, e: { kind: string; from?: SfyHazardStatus; to?: SfyHazardStatus; note?: string | null; fileId?: string | null; data?: unknown }) {
  await tx.sfyHazardEvent.create({ data: { hazardId, kind: e.kind, fromStatus: e.from ?? null, toStatus: e.to ?? null, note: e.note ?? null, fileId: e.fileId ?? null, data: (e.data ?? undefined) as Prisma.InputJsonValue | undefined, actorId: actor.userId! } });
}

export async function reportHazard(actor: Actor, raw: z.input<typeof reportInput> & { photos?: { bytes: Buffer; filename: string }[] }) {
  await safetyGuard(actor, REPORT, "safety.hazard.report");
  const d = reportInput.parse(raw);
  if (d.projectId) await assertProjectAccess(actor, d.projectId, "safety.hazard.report");
  else if (!d.siteLabel) throw validation("Choose your project or name the site.");
  const photos: Awaited<ReturnType<typeof storeFile>>[] = [];
  for (const p of raw.photos ?? []) photos.push(await storeFile(actor, { bytes: p.bytes, filename: p.filename, ownerModule: "safety", imagesOnly: true }));
  return withCodeRetry(async () =>
    db.$transaction(async (tx) => {
      const n = await tx.sfyHazard.count();
      const h = await tx.sfyHazard.create({ data: { ...d, code: yearCode("HZ", n), reportedById: actor.userId! } });
      await event(tx, h.id, actor, { kind: "REPORTED", to: "REPORTED", note: d.immediateAttention ? "Immediate attention requested" : null });
      for (const p of photos) await event(tx, h.id, actor, { kind: "PHOTO", fileId: p.id, data: { sha256: p.sha256 } });
      await recordAudit(tx, actor, { module: "safety", action: "safety.hazard.report", entityType: "SfyHazard", entityId: h.id, after: { code: h.code, projectId: d.projectId, siteLabel: d.siteLabel, location: d.location, immediateAttention: d.immediateAttention, photos: photos.map((p) => p.id) }, result: "SUCCESS" });
      return h;
    }),
  );
}

function mayRead(actor: Actor, h: { reportedById: string; responsibleUserId: string | null; confidential: boolean }) {
  if (h.reportedById === actor.userId || h.responsibleUserId === actor.userId) return true;
  if (h.confidential) return canConfidential(actor);
  return isStaffReader(actor);
}

async function load(id: string) {
  const h = await db.sfyHazard.findUnique({ where: { id } });
  if (!h) throw notFound("Hazard");
  return h;
}

export async function getHazard(actor: Actor, id: string) {
  await safetyGuard(actor, REPORT, "safety.hazard.read");
  const h = await db.sfyHazard.findUnique({ where: { id }, include: { events: { orderBy: { createdAt: "asc" } } } });
  if (!h || !mayRead(actor, h)) throw notFound("Hazard");
  const links = await db.sfyHazardLink.findMany({ where: { hazardId: id, removedAt: null } });
  const related = await db.sfyHazard.findMany({ where: { OR: [{ id: h.recurrenceOfId ?? "-" }, { recurrenceOfId: id }, { id: { in: links.filter((l) => l.kind === "HAZARD").map((l) => l.refId) } }] }, select: { id: true, code: true, status: true, reportedAt: true, location: true } });
  const users = Object.fromEntries((await getUsersBasic([...new Set([h.reportedById, h.responsibleUserId, h.verifiedById, ...h.events.map((e) => e.actorId)].filter(Boolean) as string[])])).map((u) => [u.id, u.name]));
  const project = h.projectId ? (await projectLabelsForSafety([h.projectId])).get(h.projectId) ?? null : null;
  const staffView = isStaffReader(actor);
  return { ...h, project, links: staffView ? links : [], related: staffView ? related : [], users, next: staffView && (isCeo(actor) || can(actor, MANAGE)) ? TRANSITIONS[h.status] : [] };
}

/** Change status. Closing (RESOLVED) is a verification by a person other than the one responsible for the action. */
export async function setHazardStatus(actor: Actor, id: string, input: { to: SfyHazardStatus; note?: string | null; expectedVersion: number; responsibleUserId?: string | null; correctiveAction?: string | null; targetDate?: string | null }) {
  await safetyGuard(actor, MANAGE, "safety.hazard.status");
  const h = await load(id);
  if (!mayRead(actor, h)) throw notFound("Hazard");
  if (!TRANSITIONS[h.status].includes(input.to)) throw rule(`A ${STATUS_LABEL[h.status].toLowerCase()} hazard cannot move to ${STATUS_LABEL[input.to] ?? input.to}.`);
  const note = input.note?.trim() || null;
  const data: Prisma.SfyHazardUpdateManyMutationInput & { responsibleUserId?: string | null } = { status: input.to, version: { increment: 1 } };
  if (input.to === "CORRECTIVE_ACTION_REQUIRED") {
    const resp = input.responsibleUserId || h.responsibleUserId;
    const action = input.correctiveAction?.trim() || h.correctiveAction;
    if (!resp || !action) throw validation("Name the responsible person and the corrective action.");
    data.responsibleUserId = resp;
    data.correctiveAction = action;
    if (input.targetDate) data.targetDate = new Date(input.targetDate);
  }
  if (input.to === "AWAITING_VERIFICATION" && !note) throw validation("Describe what was done.");
  if (input.to === "RESOLVED") {
    if (!note || note.length < 5) throw validation("Record how you verified the corrective action.");
    if (h.responsibleUserId === actor.userId && !isCeo(actor)) throw forbidden("The person responsible for the corrective action cannot verify it.");
    data.verifiedById = actor.userId;
    data.verifiedAt = new Date();
    data.resolutionNote = note;
  }
  if (input.to === "REOPENED") {
    if (!note) throw validation("Say why the hazard is reopened.");
    data.verifiedById = null;
    data.verifiedAt = null;
  }
  await db.$transaction(async (tx) => {
    const u = await tx.sfyHazard.updateMany({ where: { id, version: Number(input.expectedVersion), status: h.status }, data });
    if (!u.count) throw conflict("This hazard changed meanwhile. Reload and try again.");
    await event(tx, id, actor, { kind: input.to === "RESOLVED" ? "VERIFIED" : "STATUS", from: h.status, to: input.to, note, data: input.to === "CORRECTIVE_ACTION_REQUIRED" ? { responsibleUserId: data.responsibleUserId, correctiveAction: data.correctiveAction, targetDate: input.targetDate ?? null } : undefined });
    await recordAudit(tx, actor, { module: "safety", action: input.to === "RESOLVED" ? "safety.hazard.verify" : "safety.hazard.status", entityType: "SfyHazard", entityId: id, before: { status: h.status }, after: { status: input.to, note, responsibleUserId: data.responsibleUserId ?? h.responsibleUserId }, result: "SUCCESS" });
  });  return db.sfyHazard.findUniqueOrThrow({ where: { id } });
}

/** The responsible person (or a manager) reports the corrective action done, with evidence. */
export async function recordCorrectiveAction(actor: Actor, id: string, input: { note: string; expectedVersion: number; evidence?: { bytes: Buffer; filename: string }[] }) {
  await safetyGuard(actor, REPORT, "safety.hazard.corrective_action");
  const h = await load(id);
  if (h.responsibleUserId !== actor.userId && !(isCeo(actor) || can(actor, MANAGE))) throw forbidden("Only the responsible person or a safety manager can record the corrective action.");
  if (h.status !== "CORRECTIVE_ACTION_REQUIRED") throw rule("No corrective action is open on this hazard.");
  if (!input.note?.trim()) throw validation("Describe what was done.");
  const files: Awaited<ReturnType<typeof storeFile>>[] = [];
  for (const f of input.evidence ?? []) files.push(await storeFile(actor, { bytes: f.bytes, filename: f.filename, ownerModule: "safety" }));
  await db.$transaction(async (tx) => {
    const u = await tx.sfyHazard.updateMany({ where: { id, version: Number(input.expectedVersion), status: "CORRECTIVE_ACTION_REQUIRED" }, data: { status: "AWAITING_VERIFICATION", version: { increment: 1 } } });
    if (!u.count) throw conflict("This hazard changed meanwhile.");
    await event(tx, id, actor, { kind: "CORRECTIVE_ACTION", from: "CORRECTIVE_ACTION_REQUIRED", to: "AWAITING_VERIFICATION", note: input.note.trim() });
    for (const f of files) await event(tx, id, actor, { kind: "EVIDENCE", fileId: f.id, data: { sha256: f.sha256 } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.hazard.corrective_action", entityType: "SfyHazard", entityId: id, after: { note: input.note.trim(), evidence: files.map((f) => f.id) }, result: "SUCCESS" });
  });  return db.sfyHazard.findUniqueOrThrow({ where: { id } });
}

export async function addHazardEvidence(actor: Actor, id: string, input: { note?: string | null; file: { bytes: Buffer; filename: string } }) {
  await safetyGuard(actor, REPORT, "safety.hazard.evidence");
  const h = await load(id);
  if (!mayRead(actor, h)) throw notFound("Hazard");
  const f = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "safety" });
  await db.$transaction(async (tx) => {
    await event(tx, id, actor, { kind: f.mimeType.startsWith("image/") ? "PHOTO" : "EVIDENCE", fileId: f.id, note: input.note?.trim() || null, data: { sha256: f.sha256 } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.hazard.evidence", entityType: "SfyHazard", entityId: id, after: { fileId: f.id, sha256: f.sha256 }, result: "SUCCESS" });
  });
}

export async function addHazardNote(actor: Actor, id: string, note: string) {
  await safetyGuard(actor, REPORT, "safety.hazard.note");
  const h = await load(id);
  if (!mayRead(actor, h)) throw notFound("Hazard");
  if (!note?.trim()) throw validation("Write a note.");
  await db.$transaction(async (tx) => {
    await event(tx, id, actor, { kind: "NOTE", note: note.trim().slice(0, 4000) });
    await recordAudit(tx, actor, { module: "safety", action: "safety.hazard.note", entityType: "SfyHazard", entityId: id, result: "SUCCESS" });
  });
}

/** Link a hazard to an earlier hazard (recurrence), a completed incident form, or a procedure document. */
export async function linkHazard(actor: Actor, id: string, input: { kind: "HAZARD" | "FORM" | "DOCUMENT"; refId: string; note?: string | null }) {
  await safetyGuard(actor, MANAGE, "safety.hazard.link");
  const h = await load(id);
  if (input.kind === "HAZARD") {
    if (input.refId === id) throw validation("A hazard cannot recur from itself.");
    const prev = await db.sfyHazard.findUnique({ where: { id: input.refId } });
    if (!prev) throw notFound("Earlier hazard");
  } else if (input.kind === "FORM") {
    if (!(await db.sfyFormSubmission.findUnique({ where: { id: input.refId } }))) throw notFound("Form");
  } else if (!(await db.sfyDocument.findUnique({ where: { id: input.refId } }))) throw notFound("Document");
  await db.$transaction(async (tx) => {
    await tx.sfyHazardLink.upsert({ where: { hazardId_kind_refId: { hazardId: id, kind: input.kind, refId: input.refId } }, create: { hazardId: id, kind: input.kind, refId: input.refId, note: input.note?.trim() || null, addedById: actor.userId! }, update: { removedAt: null, note: input.note?.trim() || null } });
    if (input.kind === "HAZARD" && !h.recurrenceOfId) await tx.sfyHazard.update({ where: { id }, data: { recurrenceOfId: input.refId } });
    await event(tx, id, actor, { kind: "LINK", note: input.note?.trim() || null, data: { kind: input.kind, refId: input.refId } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.hazard.link", entityType: "SfyHazard", entityId: id, after: input, result: "SUCCESS" });
  });
}

const words = (s: string) => new Set(normalize(s).split(/[^a-z0-9؀-ۿ]+/).filter((w) => w.length > 3));

/** Conventional matching (no AI): earlier hazards on the same project/site with the same location or overlapping words. */
export async function possibleRecurrences(actor: Actor, id: string) {
  await safetyGuard(actor, [MANAGE, ...STAFF_READ], "safety.hazard.similar");
  const h = await load(id);
  const candidates = await db.sfyHazard.findMany({ where: { id: { not: id }, reportedAt: { lt: h.reportedAt }, ...(h.projectId ? { projectId: h.projectId } : { siteLabel: h.siteLabel }) }, orderBy: { reportedAt: "desc" }, take: 200 });
  const mine = words(`${h.location} ${h.description}`);
  return candidates
    .map((c) => {
      const theirs = words(`${c.location} ${c.description}`);
      const overlap = [...mine].filter((w) => theirs.has(w)).length;
      const sameLocation = normalize(c.location) === normalize(h.location);
      return { id: c.id, code: c.code, status: c.status, location: c.location, reportedAt: c.reportedAt, overlap, sameLocation };
    })
    .filter((c) => c.sameLocation || c.overlap >= 3)
    .sort((a, b) => Number(b.sameLocation) - Number(a.sameLocation) || b.overlap - a.overlap)
    .slice(0, 10);
}

export async function listHazards(actor: Actor, f: { status?: string; projectId?: string; q?: string; open?: boolean; immediate?: boolean; recurring?: boolean } = {}) {
  await safetyGuard(actor, [MANAGE, ...STAFF_READ], "safety.hazard.list", f.projectId);
  const q = f.q?.trim();
  const rows = await db.sfyHazard.findMany({
    where: {
      ...(f.status && f.status in STATUS_LABEL ? { status: f.status as SfyHazardStatus } : {}),
      ...(f.open ? { status: { in: OPEN_STATUSES } } : {}),
      ...(f.projectId ? { projectId: f.projectId } : {}),
      ...(f.immediate ? { immediateAttention: true } : {}),
      ...(f.recurring ? { recurrenceOfId: { not: null } } : {}),
      ...(canConfidential(actor) ? {} : { confidential: false }),
      ...(q ? { OR: [{ code: { contains: q, mode: "insensitive" } }, { description: { contains: q, mode: "insensitive" } }, { location: { contains: q, mode: "insensitive" } }, { activity: { contains: q, mode: "insensitive" } }] } : {}),
    },
    orderBy: [{ immediateAttention: "desc" }, { reportedAt: "desc" }],
    take: 500,
  });
  const labels = await projectLabelsForSafety(rows.map((r) => r.projectId).filter(Boolean) as string[]);
  const recurrenceCounts = await db.sfyHazard.groupBy({ by: ["recurrenceOfId"], where: { recurrenceOfId: { in: rows.map((r) => r.id) } }, _count: true });
  const counts = Object.fromEntries(recurrenceCounts.map((c) => [c.recurrenceOfId!, c._count]));
  return rows.map((r) => ({ ...r, project: r.projectId ? labels.get(r.projectId) ?? null : null, recurrences: counts[r.id] ?? 0, overdue: !!r.targetDate && r.targetDate < new Date(new Date().toISOString().slice(0, 10)) && OPEN_STATUSES.includes(r.status) }));
}

export async function myHazards(actor: Actor) {
  await safetyGuard(actor, REPORT, "safety.hazard.mine");
  return db.sfyHazard.findMany({ where: { OR: [{ reportedById: actor.userId! }, { responsibleUserId: actor.userId! }] }, orderBy: { reportedAt: "desc" }, take: 100 });
}

/** Hazard photos and evidence: whoever may read the hazard. */
export async function canAccessHazardFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const e = await db.sfyHazardEvent.findFirst({ where: { fileId }, include: { hazard: true } });
  if (!e) return null;
  return mayRead(actor, e.hazard);
}
