import { z } from "zod";
import type { OpsProjectStatus, Prisma } from "@prisma/client";
import { db, type Tx } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import { parseDateOnly, todayDateOnly } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { opsGuard, visibleProjectIds, MANAGEMENT_PERMS } from "./access";
import { invalidateTranslations, TRANSLATION_LANGUAGES } from "./translations";

const optDate = z
  .string()
  .trim()
  .optional()
  .transform((s) => (s ? parseDateOnly(s) : null));
const optText = (max = 2000) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((s) => s || null);

export async function nextProjectCode(tx: Tx): Promise<string> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO ops_counter (key, value) VALUES ('project', 1)
    ON CONFLICT (key) DO UPDATE SET value = ops_counter.value + 1 RETURNING value`;
  return `OPS-${String(rows[0].value).padStart(4, "0")}`;
}

export const projectInput = z
  .object({
    name: z.string().trim().min(2).max(200),
    description: optText(4000),
    plannedStart: optDate,
    plannedEnd: optDate,
    /** Published to assigned employees. Undefined = leave unchanged. */
    scopeOfWork: z.string().trim().max(8000).optional().transform((v) => (v === undefined ? undefined : v || null)),
    contentLanguage: z.string().optional().transform((l) => (l && TRANSLATION_LANGUAGES.includes(l) ? l : undefined)),
  })
  .refine((v) => !v.plannedStart || !v.plannedEnd || v.plannedStart <= v.plannedEnd, { message: "Planned end must be on or after planned start", path: ["plannedEnd"] });

export async function createProject(actor: Actor, input: z.input<typeof projectInput>) {
  await opsGuard(actor, "ops.projects.manage", "project.create");
  const data = projectInput.parse(input);
  return db.$transaction(async (tx) => {
    const code = await nextProjectCode(tx);
    const p = await tx.opsProject.create({ data: { ...data, code, createdById: actor.userId! } });
    if (actor.userId) await tx.opsProjectMember.create({ data: { projectId: p.id, userId: actor.userId, role: "MANAGER", addedById: actor.userId } });
    await recordAudit(tx, actor, { module: "ops", action: "project.create", entityType: "OpsProject", entityId: p.id, after: p, result: "SUCCESS" });
    return p;
  });
}

export async function updateProject(actor: Actor, projectId: string, expectedVersion: number, input: z.input<typeof projectInput> & { actualStart?: string; actualEnd?: string }) {
  await opsGuard(actor, "ops.projects.manage", "project.update", projectId);
  const data = projectInput.parse(input);
  const actual = z.object({ actualStart: optDate, actualEnd: optDate }).parse({ actualStart: input.actualStart, actualEnd: input.actualEnd });
  if (actual.actualStart && actual.actualEnd && actual.actualStart > actual.actualEnd) throw validation("Actual end must be on or after actual start.");
  return db.$transaction(async (tx) => {
    const before = await tx.opsProject.findUniqueOrThrow({ where: { id: projectId } });
    const r = await tx.opsProject.updateMany({ where: { id: projectId, version: expectedVersion }, data: { ...data, ...actual, version: { increment: 1 } } });
    if (r.count === 0) throw conflict("This project was changed by someone else. Reload and try again.");
    const after = await tx.opsProject.findUniqueOrThrow({ where: { id: projectId } });
    if (after.contentLanguage !== before.contentLanguage) {
      await invalidateTranslations(tx, "PROJECT_SCOPE", projectId);
      for (const site of await tx.opsSite.findMany({ where: { projectId }, select: { id: true } })) await invalidateTranslations(tx, "SITE_INSTRUCTIONS", site.id);
    } else if (after.scopeOfWork !== before.scopeOfWork) await invalidateTranslations(tx, "PROJECT_SCOPE", projectId);
    await recordAudit(tx, actor, { module: "ops", action: "project.update", entityType: "OpsProject", entityId: projectId, before, after, result: "SUCCESS" });
    return after;
  });
}

const TRANSITIONS: Record<OpsProjectStatus, OpsProjectStatus[]> = {
  PENDING_SETUP: ["ACTIVE", "CANCELLED", "ON_HOLD"],
  ACTIVE: ["ON_HOLD", "COMPLETED", "CANCELLED"],
  ON_HOLD: ["ACTIVE", "CANCELLED"],
  COMPLETED: ["ACTIVE"],
  CANCELLED: [],
};

/**
 * Status change. Completing a project with incomplete phases requires a documented override reason
 * from a user holding ops.schedule.manage (authorized override).
 */
export async function setProjectStatus(actor: Actor, projectId: string, status: OpsProjectStatus, reason?: string) {
  await opsGuard(actor, "ops.projects.manage", "project.status", projectId);
  const p = await db.opsProject.findUniqueOrThrow({ where: { id: projectId }, include: { phases: true } });
  if (!TRANSITIONS[p.status].includes(status)) throw rule(`A ${p.status.replace("_", " ").toLowerCase()} project cannot become ${status.replace("_", " ").toLowerCase()}.`);
  if ((status === "CANCELLED" || status === "ON_HOLD") && !reason?.trim()) throw validation("A reason is required.");
  let overrideReason: string | null = null;
  if (status === "COMPLETED") {
    const incomplete = p.phases.filter((ph) => ph.percentComplete < 100);
    if (incomplete.length) {
      if (!reason?.trim()) throw rule(`${incomplete.length} phase(s) are incomplete: ${incomplete.map((i) => i.name).join(", ")}. An authorized override reason is required.`);
      await opsGuard(actor, "ops.schedule.manage", "project.complete.override", projectId);
      overrideReason = reason.trim();
    }
  }
  return db.$transaction(async (tx) => {
    const updated = await tx.opsProject.update({
      where: { id: projectId },
      data: {
        status,
        completionOverrideReason: overrideReason ?? undefined,
        actualStart: status === "ACTIVE" && !p.actualStart ? todayDateOnly() : undefined,
        actualEnd: status === "COMPLETED" && !p.actualEnd ? todayDateOnly() : undefined,
        version: { increment: 1 },
      },
    });
    await recordAudit(tx, actor, { module: "ops", action: "project.status", entityType: "OpsProject", entityId: projectId, before: { status: p.status }, after: { status, overrideReason }, reason, result: "SUCCESS" });
    return updated;
  });
}

export async function listProjects(actor: Actor, filter: { q?: string; status?: OpsProjectStatus } = {}) {
  await opsGuard(actor, [...MANAGEMENT_PERMS, "ops.field.use"], "project.list");
  const ids = await visibleProjectIds(actor);
  const where: Prisma.OpsProjectWhereInput = {
    ...(ids === "all" ? {} : { id: { in: ids } }),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.q ? { OR: [{ name: { contains: filter.q, mode: "insensitive" } }, { code: { contains: filter.q, mode: "insensitive" } }, { companyReference: { contains: filter.q, mode: "insensitive" } }] } : {}),
  };
  return db.opsProject.findMany({
    where,
    orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
    include: { sites: { where: { active: true }, orderBy: { isPrimary: "desc" } }, phases: { select: { percentComplete: true, plannedEnd: true, name: true } }, members: { where: { removedAt: null } } },
  });
}

export async function getProject(actor: Actor, projectId: string) {
  await opsGuard(actor, [...MANAGEMENT_PERMS, "ops.field.use"], "project.view", projectId);
  const p = await db.opsProject.findUnique({
    where: { id: projectId },
    include: {
      sites: { orderBy: [{ isPrimary: "desc" }, { name: "asc" }] },
      members: { where: { removedAt: null }, orderBy: { addedAt: "asc" } },
      contacts: { where: { removedAt: null } },
      phases: { orderBy: [{ sortOrder: "asc" }, { plannedStart: "asc" }], include: { progressLog: { orderBy: { createdAt: "desc" }, take: 5 } } },
      scopeChanges: { orderBy: { receivedAt: "desc" } },
    },
  });
  if (!p) throw notFound("Project");
  const users = await getUsersBasic(p.members.map((m) => m.userId));
  return { ...p, memberUsers: users };
}

// ── Sites ──
export const siteInput = z.object({
  name: z.string().trim().min(1).max(200),
  addressLine1: z.string().trim().min(2).max(300),
  addressLine2: optText(300),
  city: z.string().trim().min(1).max(120),
  region: optText(120),
  postalCode: optText(20),
  country: z.string().trim().min(2).max(80).default("Canada"),
  instructions: optText(4000),
  isPrimary: z.boolean().default(false),
});

export async function upsertSite(actor: Actor, projectId: string, siteId: string | null, input: z.input<typeof siteInput>) {
  await opsGuard(actor, "ops.projects.manage", siteId ? "site.update" : "site.create", projectId);
  const data = siteInput.parse(input);
  return db.$transaction(async (tx) => {
    if (data.isPrimary) await tx.opsSite.updateMany({ where: { projectId, isPrimary: true, NOT: siteId ? { id: siteId } : undefined }, data: { isPrimary: false } });
    if (siteId) {
      const before = await tx.opsSite.findFirst({ where: { id: siteId, projectId } });
      if (!before) throw notFound("Site");
      const s = await tx.opsSite.update({ where: { id: siteId }, data });
      if ((before.instructions ?? null) !== (s.instructions ?? null)) await invalidateTranslations(tx, "SITE_INSTRUCTIONS", siteId);
      await recordAudit(tx, actor, { module: "ops", action: "site.update", entityType: "OpsSite", entityId: siteId, before, after: s, result: "SUCCESS" });
      return s;
    }
    const count = await tx.opsSite.count({ where: { projectId } });
    const s = await tx.opsSite.create({ data: { ...data, isPrimary: data.isPrimary || count === 0, projectId } });
    await recordAudit(tx, actor, { module: "ops", action: "site.create", entityType: "OpsSite", entityId: s.id, after: s, result: "SUCCESS" });
    return s;
  });
}

export async function setSiteActive(actor: Actor, projectId: string, siteId: string, active: boolean) {
  await opsGuard(actor, "ops.projects.manage", "site.active", projectId);
  return db.$transaction(async (tx) => {
    const s = await tx.opsSite.findFirst({ where: { id: siteId, projectId } });
    if (!s) throw notFound("Site");
    const u = await tx.opsSite.update({ where: { id: siteId }, data: { active } });
    await recordAudit(tx, actor, { module: "ops", action: active ? "site.reactivate" : "site.deactivate", entityType: "OpsSite", entityId: siteId, before: { active: s.active }, after: { active }, result: "SUCCESS" });
    return u;
  });
}

// ── Team ──
export async function addMember(actor: Actor, projectId: string, userId: string, role: "MANAGER" | "EMPLOYEE" | "SUPERINTENDENT") {
  await opsGuard(actor, "ops.projects.manage", "member.add", projectId);
  const [u] = await getUsersBasic([userId]);
  if (!u || u.status !== "ACTIVE") throw validation("Select an active user.");
  if (role === "MANAGER" && !["MANAGER", "EXECUTIVE", "CEO"].includes(u.role)) throw validation("Only managers or executives can be project managers.");
  return db.$transaction(async (tx) => {
    const existing = await tx.opsProjectMember.findFirst({ where: { projectId, userId, removedAt: null } });
    if (existing) {
      if (existing.role === role) return existing;
      await tx.opsProjectMember.update({ where: { id: existing.id }, data: { removedAt: new Date() } });
    }
    const m = await tx.opsProjectMember.create({ data: { projectId, userId, role, addedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "member.add", entityType: "OpsProject", entityId: projectId, after: { userId, name: u.name, role }, result: "SUCCESS" });
    return m;
  });
}

export async function removeMember(actor: Actor, projectId: string, memberId: string) {
  await opsGuard(actor, "ops.projects.manage", "member.remove", projectId);
  return db.$transaction(async (tx) => {
    const m = await tx.opsProjectMember.findFirst({ where: { id: memberId, projectId, removedAt: null } });
    if (!m) throw notFound("Team member");
    await tx.opsProjectMember.update({ where: { id: memberId }, data: { removedAt: new Date() } });
    await recordAudit(tx, actor, { module: "ops", action: "member.remove", entityType: "OpsProject", entityId: projectId, before: { userId: m.userId, role: m.role }, result: "SUCCESS" });
  });
}

// ── Phases (manual progress only) ──
export const phaseInput = z
  .object({ name: z.string().trim().min(1).max(200), plannedStart: optDate, plannedEnd: optDate, sortOrder: z.coerce.number().int().min(0).max(999).default(0) })
  .refine((v) => !v.plannedStart || !v.plannedEnd || v.plannedStart <= v.plannedEnd, { message: "Planned end must be on or after planned start", path: ["plannedEnd"] });

export async function upsertPhase(actor: Actor, projectId: string, phaseId: string | null, input: z.input<typeof phaseInput>) {
  await opsGuard(actor, "ops.projects.manage", phaseId ? "phase.update" : "phase.create", projectId);
  const data = phaseInput.parse(input);
  return db.$transaction(async (tx) => {
    if (phaseId) {
      const before = await tx.opsPhase.findFirst({ where: { id: phaseId, projectId } });
      if (!before) throw notFound("Phase");
      const ph = await tx.opsPhase.update({ where: { id: phaseId }, data: { ...data, version: { increment: 1 } } });
      await recordAudit(tx, actor, { module: "ops", action: "phase.update", entityType: "OpsPhase", entityId: phaseId, before, after: ph, result: "SUCCESS" });
      return ph;
    }
    const ph = await tx.opsPhase.create({ data: { ...data, projectId } });
    await recordAudit(tx, actor, { module: "ops", action: "phase.create", entityType: "OpsPhase", entityId: ph.id, after: ph, result: "SUCCESS" });
    return ph;
  });
}

/** Progress percentages are entered manually by authorized users — never computed. */
export async function setPhaseProgress(actor: Actor, projectId: string, phaseId: string, percent: number, note?: string) {
  await opsGuard(actor, "ops.projects.manage", "phase.progress", projectId);
  const pct = z.coerce.number().int().min(0).max(100).parse(percent);
  return db.$transaction(async (tx) => {
    const ph = await tx.opsPhase.findFirst({ where: { id: phaseId, projectId } });
    if (!ph) throw notFound("Phase");
    const today = todayDateOnly();
    const updated = await tx.opsPhase.update({
      where: { id: phaseId },
      data: {
        percentComplete: pct,
        status: pct === 0 ? "NOT_STARTED" : pct === 100 ? "COMPLETE" : "IN_PROGRESS",
        actualStart: pct > 0 && !ph.actualStart ? today : undefined,
        actualEnd: pct === 100 ? (ph.actualEnd ?? today) : null,
        version: { increment: 1 },
      },
    });
    await tx.opsPhaseProgress.create({ data: { phaseId, percent: pct, note: note?.trim() || null, byUserId: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "phase.progress", entityType: "OpsPhase", entityId: phaseId, before: { percent: ph.percentComplete }, after: { percent: pct }, reason: note, result: "SUCCESS" });
    return updated;
  });
}

/** Phases past their planned end and not at 100 %. */
export function incompletePhases<T extends { plannedEnd: Date | null; percentComplete: number }>(phases: T[], today = todayDateOnly()): T[] {
  return phases.filter((p) => p.plannedEnd && p.plannedEnd < today && p.percentComplete < 100);
}

/** Overall progress = mean of manually entered phase percentages (simple, conventional; shown with its basis). */
export function projectProgress(phases: Array<{ percentComplete: number }>): number | null {
  if (phases.length === 0) return null;
  return Math.round(phases.reduce((s, p) => s + p.percentComplete, 0) / phases.length);
}
