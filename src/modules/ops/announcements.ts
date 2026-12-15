import { z } from "zod";
import { db } from "@/lib/db";
import { notFound, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { opsGuard } from "./access";
import { loadTranslations, localize, TRANSLATION_LANGUAGES } from "./translations";

/** Management announcements on the employee home screen (written by people, in-app only). */
const input = z.object({
  projectId: z.string().optional().transform((s) => s || null),
  title: z.string().trim().min(2).max(160),
  body: z.string().trim().min(2).max(4000),
  language: z.string().refine((l) => TRANSLATION_LANGUAGES.includes(l), "Unsupported language"),
  important: z.boolean().default(true),
  expiresAt: z.string().optional().transform((s) => (s ? new Date(s) : null)).refine((d) => d === null || !Number.isNaN(d.getTime()), "Invalid date"),
});

export async function createAnnouncement(actor: Actor, raw: z.input<typeof input>) {
  await opsGuard(actor, "ops.announcements.manage", "announcement.create");
  const data = input.parse(raw);
  if (data.projectId) await opsGuard(actor, "ops.announcements.manage", "announcement.create", data.projectId);
  if (data.expiresAt && data.expiresAt <= new Date()) throw validation("The end date must be in the future.");
  return db.$transaction(async (tx) => {
    const a = await tx.opsAnnouncement.create({ data: { ...data, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "ops", action: "announcement.create", entityType: "OpsAnnouncement", entityId: a.id, after: data, result: "SUCCESS" });
    return a;
  });
}

export async function archiveAnnouncement(actor: Actor, id: string) {
  const a = await db.opsAnnouncement.findUnique({ where: { id } });
  if (!a) throw notFound("Announcement");
  await opsGuard(actor, "ops.announcements.manage", "announcement.archive", a.projectId ?? undefined);
  await db.$transaction(async (tx) => {
    await tx.opsAnnouncement.update({ where: { id }, data: { archivedAt: new Date(), archivedById: actor.userId } });
    await recordAudit(tx, actor, { module: "ops", action: "announcement.archive", entityType: "OpsAnnouncement", entityId: id, before: { title: a.title }, result: "SUCCESS" });
  });
}

export async function setAnnouncementTranslation(actor: Actor, id: string, raw: { language: string; title?: string; body?: string }) {
  const a = await db.opsAnnouncement.findUnique({ where: { id } });
  if (!a) throw notFound("Announcement");
  await opsGuard(actor, "ops.announcements.manage", "announcement.translation.set", a.projectId ?? undefined);
  const data = z.object({ language: z.string().refine((l) => TRANSLATION_LANGUAGES.includes(l) && l !== a.language, "Choose another language"), title: z.string().trim().max(160).default(""), body: z.string().trim().max(4000).default("") }).parse(raw);
  await db.$transaction(async (tx) => {
    for (const field of ["title", "body"] as const) {
      const value = data[field];
      if (!value) await tx.opsTranslation.deleteMany({ where: { entityType: "ANNOUNCEMENT", entityId: id, field, language: data.language } });
      else await tx.opsTranslation.upsert({ where: { entityType_entityId_field_language: { entityType: "ANNOUNCEMENT", entityId: id, field, language: data.language } }, create: { entityType: "ANNOUNCEMENT", entityId: id, field, language: data.language, text: value, updatedById: actor.userId! }, update: { text: value, updatedById: actor.userId! } });
    }
    await recordAudit(tx, actor, { module: "ops", action: "announcement.translation.set", entityType: "OpsAnnouncement", entityId: id, after: { language: data.language }, result: "SUCCESS" });
  });
}

export async function listAnnouncements(actor: Actor) {
  await opsGuard(actor, "ops.announcements.manage", "announcement.list");
  const rows = await db.opsAnnouncement.findMany({ orderBy: [{ archivedAt: "asc" }, { createdAt: "desc" }], take: 100 });
  const [users, projects, tr] = await Promise.all([
    getUsersBasic([...new Set(rows.map((r) => r.createdById))]),
    db.opsProject.findMany({ where: { id: { in: rows.map((r) => r.projectId).filter((x): x is string => Boolean(x)) } }, select: { id: true, name: true } }),
    loadTranslations("ANNOUNCEMENT", rows.map((r) => r.id)),
  ]);
  return rows.map((r) => ({ ...r, authorName: users.find((u) => u.id === r.createdById)?.name ?? "—", projectName: projects.find((p) => p.id === r.projectId)?.name ?? null, translations: tr[r.id] ?? {} }));
}

/** Active announcements for an employee: company-wide ones plus those for their projects. */
export async function announcementsFor(actor: Actor, projectIds: string[], lang: string) {
  const now = new Date();
  const rows = await db.opsAnnouncement.findMany({
    where: { archivedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], AND: [{ OR: [{ projectId: null }, { projectId: { in: projectIds } }] }] },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  const tr = await loadTranslations("ANNOUNCEMENT", rows.map((r) => r.id));
  return rows.map((r) => ({ id: r.id, important: r.important, createdAt: r.createdAt, title: localize(r.title, r.language, tr[r.id]?.title, lang), body: localize(r.body, r.language, tr[r.id]?.body, lang) }));
}
