import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { notFound, rule, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { PORTAL_LANGUAGES } from "@/i18n/field";
import { opsGuard } from "./access";

/**
 * Manually entered translations of OPS content shown to employees (OPS amendment V2.1).
 * Translations are typed by managers — never generated. When the original text changes, its
 * translations are deleted so an outdated translation is never shown as a current instruction.
 */
export type TranslatedEntity = "PROJECT_SCOPE" | "SITE_INSTRUCTIONS" | "PLAN" | "PLAN_TASK" | "ANNOUNCEMENT";
export const TRANSLATION_LANGUAGES = PORTAL_LANGUAGES.map((l) => l.code) as string[];
const langSchema = z.string().refine((l) => TRANSLATION_LANGUAGES.includes(l), "Unsupported language");
const text = (max: number) => z.string().trim().max(max).optional().transform((s) => s || "");

type Tx = Prisma.TransactionClient;

export const planTaskKey = (planId: string, index: number) => `${planId}:${index}`;

export async function invalidateTranslations(tx: Tx, entityType: TranslatedEntity, entityId: string | { startsWith: string }, field?: string) {
  await tx.opsTranslation.deleteMany({ where: { entityType, entityId: typeof entityId === "string" ? entityId : entityId, ...(field ? { field } : {}) } });
}

async function writeFields(tx: Tx, actor: Actor, entityType: TranslatedEntity, entityId: string, language: string, fields: Record<string, string>) {
  for (const [field, value] of Object.entries(fields)) {
    const where = { entityType_entityId_field_language: { entityType, entityId, field, language } };
    if (!value) await tx.opsTranslation.deleteMany({ where: { entityType, entityId, field, language } });
    else await tx.opsTranslation.upsert({ where, create: { entityType, entityId, field, language, text: value, updatedById: actor.userId! }, update: { text: value, updatedById: actor.userId! } });
  }
}

/** All translations for some entities: map[entityId][field][language] = text. */
export async function loadTranslations(entityType: TranslatedEntity, entityIds: string[] | { startsWith: string }) {
  const rows = await db.opsTranslation.findMany({ where: { entityType, entityId: Array.isArray(entityIds) ? { in: entityIds } : entityIds } });
  const out: Record<string, Record<string, Record<string, string>>> = {};
  for (const r of rows) ((out[r.entityId] ??= {})[r.field] ??= {})[r.language] = r.text;
  return out;
}

export interface Localized {
  text: string | null;
  /** The text is shown in the original language because no translation exists for the employee's language. */
  missing: boolean;
  originalLanguage: string;
}

/** Choose the employee-language text, or the original with a "translation missing" flag. */
export function localize(original: string | null, originalLanguage: string, translations: Record<string, string> | undefined, lang: string): Localized {
  if (!original) return { text: null, missing: false, originalLanguage };
  if (lang === originalLanguage) return { text: original, missing: false, originalLanguage };
  const tr = translations?.[lang];
  return tr ? { text: tr, missing: false, originalLanguage } : { text: original, missing: true, originalLanguage };
}

const planTranslationInput = z.object({
  language: langSchema,
  notes: text(4000),
  tasks: z.array(z.object({ description: text(1000), workArea: text(200), expectedOutcome: text(1000) })).max(100),
});

/** Manager enters a plan translation. Employees see it only after the plan is (re)published. */
export async function setPlanTranslation(actor: Actor, planId: string, input: z.input<typeof planTranslationInput>) {
  const plan = await db.opsDailyPlan.findUnique({ where: { id: planId }, include: { tasks: { orderBy: { sortOrder: "asc" } } } });
  if (!plan) throw notFound("Plan");
  await opsGuard(actor, "ops.plans.manage", "plan.translation.set", plan.projectId);
  if (plan.status === "CANCELLED") throw rule("A cancelled plan cannot be edited.");
  const data = planTranslationInput.parse(input);
  if (data.language === plan.contentLanguage) throw validation("Choose a language other than the plan's original language.");
  if (data.tasks.length > plan.tasks.length) throw validation("There are more translated tasks than tasks in the plan.");
  await db.$transaction(async (tx) => {
    await writeFields(tx, actor, "PLAN", planId, data.language, { notes: plan.notes ? data.notes : "" });
    for (const [i, task] of plan.tasks.entries()) {
      const tr = data.tasks[i] ?? { description: "", workArea: "", expectedOutcome: "" };
      await writeFields(tx, actor, "PLAN_TASK", planTaskKey(planId, i), data.language, {
        description: tr.description,
        workArea: task.workArea ? tr.workArea : "",
        expectedOutcome: task.expectedOutcome ? tr.expectedOutcome : "",
      });
    }
    await tx.opsDailyPlan.update({ where: { id: planId }, data: { hasUnpublishedChanges: true, version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "ops", action: "plan.translation.set", entityType: "OpsDailyPlan", entityId: planId, after: { language: data.language, tasks: data.tasks.length }, result: "SUCCESS" });
  });
}

/** Translations of the current draft, for the manager's plan editor: [language] → { notes, tasks[i] }. */
export async function planDraftTranslations(planId: string) {
  const [notes, tasks] = await Promise.all([loadTranslations("PLAN", [planId]), loadTranslations("PLAN_TASK", { startsWith: `${planId}:` })]);
  const out: Record<string, { notes: string; tasks: Record<number, { description?: string; workArea?: string; expectedOutcome?: string }> }> = {};
  for (const lang of TRANSLATION_LANGUAGES) {
    out[lang] = { notes: notes[planId]?.notes?.[lang] ?? "", tasks: {} };
    for (const [key, fields] of Object.entries(tasks)) {
      const i = Number(key.split(":")[1]);
      const entry: Record<string, string> = {};
      for (const [f, byLang] of Object.entries(fields)) if (byLang[lang]) entry[f] = byLang[lang];
      if (Object.keys(entry).length) out[lang].tasks[i] = entry;
    }
  }
  return out;
}

const contentInput = z.object({ language: langSchema, text: text(8000) });

/** Translation of a project's scope of work or a site's access instructions. */
export async function setProjectContentTranslation(actor: Actor, kind: "PROJECT_SCOPE" | "SITE_INSTRUCTIONS", entityId: string, input: z.input<typeof contentInput>) {
  const data = contentInput.parse(input);
  const project =
    kind === "PROJECT_SCOPE"
      ? await db.opsProject.findUnique({ where: { id: entityId }, select: { id: true, contentLanguage: true, scopeOfWork: true } })
      : await db.opsSite.findUnique({ where: { id: entityId }, select: { projectId: true, instructions: true, project: { select: { contentLanguage: true } } } }).then((s) => (s ? { id: s.projectId, contentLanguage: s.project.contentLanguage, scopeOfWork: s.instructions } : null));
  if (!project) throw notFound(kind === "PROJECT_SCOPE" ? "Project" : "Site");
  await opsGuard(actor, "ops.projects.manage", "content.translation.set", project.id);
  if (data.language === project.contentLanguage) throw validation("Choose a language other than the original language.");
  if (!project.scopeOfWork) throw validation("Enter the original text first.");
  const field = kind === "PROJECT_SCOPE" ? "scopeOfWork" : "instructions";
  await db.$transaction(async (tx) => {
    await writeFields(tx, actor, kind, entityId, data.language, { [field]: data.text });
    await recordAudit(tx, actor, { module: "ops", action: "content.translation.set", entityType: kind === "PROJECT_SCOPE" ? "OpsProject" : "OpsSite", entityId, after: { field, language: data.language, length: data.text.length }, result: "SUCCESS" });
  });
}
