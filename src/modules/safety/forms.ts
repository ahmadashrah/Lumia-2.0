import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, forbidden, notFound, rule, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { can, isCeo } from "@/modules/platform/permissions/check";
import { recordAudit } from "@/modules/platform/audit/service";
import { storeFile } from "@/modules/platform/files/service";
import { assertProjectAccess, canConfidential, EMPLOYEE, safetyGuard, STAFF_READ, withCodeRetry, yearCode } from "./access";
import { confirmSigner, contentHash, recordSignature } from "./signatures";

/**
 * Reusable forms. Blank templates (versioned, immutable once published) are kept apart from completed records,
 * which point at the exact version used. Signing needs the signer's own password; nothing is signed automatically.
 */
const MANAGE = "safety.forms.manage";
const FILL = [EMPLOYEE, ...STAFF_READ];

export const FIELD_TYPES = ["text", "textarea", "number", "date", "checkbox", "select"] as const;
export const fieldSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Field keys use lower-case letters, digits and _."),
  label: z.string().trim().min(1).max(200),
  type: z.enum(FIELD_TYPES),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  help: z.string().trim().max(300).optional(),
});
export type FormField = z.infer<typeof fieldSchema>;
const fieldsSchema = z.array(fieldSchema).min(1, "Add at least one field.").max(100).superRefine((fs, ctx) => {
  const seen = new Set<string>();
  fs.forEach((f, i) => {
    if (seen.has(f.key)) ctx.addIssue({ code: "custom", message: `Duplicate field key "${f.key}".`, path: [i, "key"] });
    seen.add(f.key);
    if (f.type === "select" && !f.options?.length) ctx.addIssue({ code: "custom", message: `"${f.label}" needs options.`, path: [i, "options"] });
  });
});

const templateInput = z.object({
  name: z.string().trim().min(3).max(150),
  description: z.string().trim().max(2000).optional().nullable().transform((s) => s || null),
  categoryId: z.string().optional().nullable().transform((s) => s || null),
  kind: z.enum(["DIGITAL", "PDF"]),
  confidential: z.boolean().default(false),
  requiresSignature: z.boolean().default(true),
});

export async function createTemplate(actor: Actor, raw: z.input<typeof templateInput>) {
  await safetyGuard(actor, MANAGE, "safety.form_template.create");
  const d = templateInput.parse(raw);
  if (await db.sfyFormTemplate.findUnique({ where: { name: d.name } })) throw conflict("A form template with this name already exists.");
  return db.$transaction(async (tx) => {
    const t = await tx.sfyFormTemplate.create({ data: { ...d, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.form_template.create", entityType: "SfyFormTemplate", entityId: t.id, after: d, result: "SUCCESS" });
    return t;
  });
}

/** Publish a new immutable version: digital fields, or the blank PDF form. */
export async function publishTemplateVersion(actor: Actor, templateId: string, input: { fields?: unknown; file?: { bytes: Buffer; filename: string }; notes?: string | null }) {
  await safetyGuard(actor, MANAGE, "safety.form_template.publish");
  const t = await db.sfyFormTemplate.findUnique({ where: { id: templateId }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  if (!t) throw notFound("Form template");
  if (t.archivedAt) throw rule("Restore the template first.");
  let fields: FormField[] | null = null;
  let fileId: string | null = null;
  let sha: string;
  if (t.kind === "DIGITAL") {
    fields = fieldsSchema.parse(input.fields);
    sha = contentHash(fields);
  } else {
    if (!input.file) throw validation("Upload the blank PDF form.");
    const stored = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "safety" });
    if (stored.mimeType !== "application/pdf") throw validation("PDF forms must be PDF files.");
    fileId = stored.id;
    sha = stored.sha256;
  }
  if (t.versions[0]?.sha256 === sha) throw conflict("This is identical to the current version.");
  return db.$transaction(async (tx) => {
    const v = await tx.sfyFormTemplateVersion.create({ data: { templateId, version: (t.versions[0]?.version ?? 0) + 1, fields: (fields ?? undefined) as Prisma.InputJsonValue | undefined, fileId, sha256: sha, publishedById: actor.userId!, notes: input.notes?.trim() || null } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.form_template.publish", entityType: "SfyFormTemplate", entityId: templateId, after: { version: v.version, sha256: sha, fileId, fieldCount: fields?.length ?? null }, result: "SUCCESS" });
    return v;
  });
}

export async function setTemplateArchived(actor: Actor, id: string, archived: boolean, reason: string) {
  await safetyGuard(actor, MANAGE, "safety.form_template.archive");
  if (!reason?.trim()) throw validation("Give a reason.");
  await db.$transaction(async (tx) => {
    await tx.sfyFormTemplate.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await recordAudit(tx, actor, { module: "safety", action: archived ? "safety.form_template.archive" : "safety.form_template.restore", entityType: "SfyFormTemplate", entityId: id, reason, result: "SUCCESS" });
  });
}

export async function listTemplates(actor: Actor, opts: { includeArchived?: boolean } = {}) {
  await safetyGuard(actor, FILL, "safety.form_template.list");
  const staff = isCeo(actor) || can(actor, MANAGE);
  const rows = await db.sfyFormTemplate.findMany({ where: opts.includeArchived && staff ? {} : { archivedAt: null }, include: { versions: { orderBy: { version: "desc" } } }, orderBy: { name: "asc" } });
  return rows.map((t) => ({ ...t, current: t.versions[0] ?? null })).filter((t) => staff || t.current);
}

export async function getTemplate(actor: Actor, id: string) {
  await safetyGuard(actor, FILL, "safety.form_template.read");
  const t = await db.sfyFormTemplate.findUnique({ where: { id }, include: { versions: { orderBy: { version: "desc" } } } });
  if (!t) throw notFound("Form template");
  return { ...t, current: t.versions[0] ?? null, currentFields: ((t.versions[0]?.fields as FormField[] | null) ?? []) };
}

// ── Completed records ──

async function loadSubmission(id: string) {
  const s = await db.sfyFormSubmission.findUnique({ where: { id }, include: { templateVersion: { include: { template: true } } } });
  if (!s) throw notFound("Form");
  return s;
}

/** Who may open a completed record. Confidential records: the submitter, the person it is about, or confidential readers. */
function mayRead(actor: Actor, s: { confidential: boolean; createdById: string; subjectUserId: string | null }) {
  if (s.createdById === actor.userId || s.subjectUserId === actor.userId) return true;
  if (s.confidential) return canConfidential(actor);
  return isCeo(actor) || STAFF_READ.some((p) => can(actor, p));
}

export async function startSubmission(actor: Actor, templateId: string, input: { projectId?: string | null; subjectUserId?: string | null }) {
  await safetyGuard(actor, FILL, "safety.form.start");
  const t = await db.sfyFormTemplate.findUnique({ where: { id: templateId }, include: { versions: { orderBy: { version: "desc" }, take: 1 } } });
  if (!t || t.archivedAt || !t.versions[0]) throw notFound("Form template");
  if (input.projectId) await assertProjectAccess(actor, input.projectId, "safety.form.start");
  const subject = input.subjectUserId || actor.userId;
  if (subject !== actor.userId && !(isCeo(actor) || can(actor, MANAGE))) throw forbidden("You can only complete forms about yourself.");
  return withCodeRetry(async () =>
    db.$transaction(async (tx) => {
      const n = await tx.sfyFormSubmission.count();
      const s = await tx.sfyFormSubmission.create({ data: { code: yearCode("SF", n), templateVersionId: t.versions[0]!.id, confidential: t.confidential, projectId: input.projectId || null, subjectUserId: subject, createdById: actor.userId! } });
      await recordAudit(tx, actor, { module: "safety", action: "safety.form.start", entityType: "SfyFormSubmission", entityId: s.id, after: { code: s.code, templateVersionId: s.templateVersionId, projectId: s.projectId, confidential: s.confidential }, result: "SUCCESS" });
      return s;
    }),
  );
}

function assertOwnDraft(actor: Actor, s: { createdById: string; status: string }) {
  if (s.createdById !== actor.userId) throw forbidden("Only the person who started this form can change it.");
  if (s.status !== "DRAFT") throw rule("A submitted form cannot be changed. Start a new form instead.");
}

function cleanValues(fields: FormField[], raw: Record<string, unknown>, strict: boolean) {
  const out: Record<string, string | number | boolean | null> = {};
  const missing: string[] = [];
  for (const f of fields) {
    const v = raw[f.key];
    let val: string | number | boolean | null = null;
    if (f.type === "checkbox") val = v === true || v === "on" || v === "true";
    else if (typeof v === "string" && v.trim()) {
      const t = v.trim().slice(0, 4000);
      if (f.type === "number") {
        const num = Number(t);
        if (!Number.isFinite(num)) throw validation(`"${f.label}" must be a number.`);
        val = num;
      } else if (f.type === "date") {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) throw validation(`"${f.label}" must be a date.`);
        val = t;
      } else if (f.type === "select") {
        if (!f.options?.includes(t)) throw validation(`Choose a listed option for "${f.label}".`);
        val = t;
      } else val = t;
    }
    if (strict && f.required && (val === null || val === false)) missing.push(f.label);
    out[f.key] = val;
  }
  if (missing.length) throw validation(`Complete the required fields: ${missing.join(", ")}.`);
  return out;
}

export async function saveSubmission(actor: Actor, id: string, input: { values: Record<string, unknown>; expectedVersion: number }) {
  await safetyGuard(actor, FILL, "safety.form.save");
  const s = await loadSubmission(id);
  assertOwnDraft(actor, s);
  const fields = (s.templateVersion.fields as FormField[] | null) ?? [];
  const values = cleanValues(fields, input.values, false);
  await db.$transaction(async (tx) => {
    const u = await tx.sfyFormSubmission.updateMany({ where: { id, version: Number(input.expectedVersion), status: "DRAFT" }, data: { values: values as Prisma.InputJsonValue, version: { increment: 1 } } });
    if (!u.count) throw conflict("This form changed meanwhile. Reload and try again.");
    await recordAudit(tx, actor, { module: "safety", action: "safety.form.save", entityType: "SfyFormSubmission", entityId: id, after: s.confidential ? { confidential: true } : { values }, result: "SUCCESS" });
  });  return db.sfyFormSubmission.findUniqueOrThrow({ where: { id } });
}

export async function uploadCompletedPdf(actor: Actor, id: string, file: { bytes: Buffer; filename: string }) {
  await safetyGuard(actor, FILL, "safety.form.upload");
  const s = await loadSubmission(id);
  assertOwnDraft(actor, s);
  if (s.templateVersion.template.kind !== "PDF") throw rule("This is a digital form.");
  const stored = await storeFile(actor, { bytes: file.bytes, filename: file.filename, ownerModule: "safety" });
  if (stored.mimeType !== "application/pdf") throw validation("Upload the completed form as a PDF.");
  await db.$transaction(async (tx) => {
    await tx.sfyFormSubmission.update({ where: { id }, data: { completedFileId: stored.id, completedSha256: stored.sha256, version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.form.upload", entityType: "SfyFormSubmission", entityId: id, after: { fileId: stored.id, sha256: stored.sha256 }, result: "SUCCESS" });
  });
}

export async function addAttachment(actor: Actor, subject: { type: "SfyFormSubmission"; id: string }, input: { file: { bytes: Buffer; filename: string }; kind: string; note?: string | null }) {
  await safetyGuard(actor, FILL, "safety.form.attach");
  const s = await loadSubmission(subject.id);
  assertOwnDraft(actor, s);
  const stored = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "safety" });
  return db.$transaction(async (tx) => {
    const a = await tx.sfyAttachment.create({ data: { subjectType: subject.type, subjectId: subject.id, fileId: stored.id, sha256: stored.sha256, kind: input.kind.slice(0, 40) || "OTHER", note: input.note?.trim().slice(0, 500) || null, addedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.form.attach", entityType: subject.type, entityId: subject.id, after: { fileId: stored.id, sha256: stored.sha256, kind: a.kind }, result: "SUCCESS" });
    return a;
  });
}

/** What is signed: the exact template version, values, completed PDF and attachments. */
async function submissionContent(s: { id: string; templateVersionId: string; values: unknown; completedSha256: string | null; projectId: string | null; subjectUserId: string | null }) {
  const att = await db.sfyAttachment.findMany({ where: { subjectType: "SfyFormSubmission", subjectId: s.id }, orderBy: { addedAt: "asc" }, select: { sha256: true } });
  return { form: s.id, templateVersion: s.templateVersionId, values: s.values ?? null, pdf: s.completedSha256, project: s.projectId, subject: s.subjectUserId, attachments: att.map((a) => a.sha256) };
}

export async function submitSubmission(actor: Actor, id: string, input: { expectedVersion: number; password?: string }) {
  await safetyGuard(actor, FILL, "safety.form.submit");
  const s = await loadSubmission(id);
  assertOwnDraft(actor, s);
  const t = s.templateVersion.template;
  if (t.kind === "DIGITAL") cleanValues((s.templateVersion.fields as FormField[] | null) ?? [], (s.values as Record<string, unknown> | null) ?? {}, true);
  else if (!s.completedFileId) throw validation("Upload the completed PDF first.");
  if (t.requiresSignature) await confirmSigner(actor, input.password, "safety.form.submit");
  const hash = contentHash(await submissionContent(s));
  await db.$transaction(async (tx) => {
    const u = await tx.sfyFormSubmission.updateMany({ where: { id, version: Number(input.expectedVersion), status: "DRAFT" }, data: { status: "SUBMITTED", submittedAt: new Date(), contentHash: hash, version: { increment: 1 } } });
    if (!u.count) throw conflict("This form changed meanwhile. Review it and submit again.");
    if (t.requiresSignature) await recordSignature(tx, actor, { subjectType: "SfyFormSubmission", subjectId: id, contentHash: hash, statement: "I confirm this form is complete and accurate to the best of my knowledge." });
    await recordAudit(tx, actor, { module: "safety", action: "safety.form.submit", entityType: "SfyFormSubmission", entityId: id, after: { contentHash: hash, templateVersionId: s.templateVersionId }, result: "SUCCESS" });
  });
}

export async function reviewSubmission(actor: Actor, id: string, note: string) {
  await safetyGuard(actor, MANAGE, "safety.form.review");
  const s = await loadSubmission(id);
  if (!mayRead(actor, s)) throw notFound("Form");
  if (s.status !== "SUBMITTED") throw rule("Only a submitted form can be reviewed.");
  await db.$transaction(async (tx) => {
    await tx.sfyFormSubmission.update({ where: { id }, data: { status: "REVIEWED", reviewedById: actor.userId, reviewedAt: new Date(), reviewNote: note?.trim() || null } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.form.review", entityType: "SfyFormSubmission", entityId: id, after: { note: note?.trim() || null }, result: "SUCCESS" });
  });
}

export async function listSubmissions(actor: Actor, f: { projectId?: string; templateId?: string; mine?: boolean } = {}) {
  await safetyGuard(actor, FILL, "safety.form.list", f.projectId);
  const staff = isCeo(actor) || STAFF_READ.some((p) => can(actor, p));
  const mineOnly = f.mine || !staff;
  const rows = await db.sfyFormSubmission.findMany({
    where: {
      ...(f.projectId ? { projectId: f.projectId } : {}),
      ...(f.templateId ? { templateVersion: { templateId: f.templateId } } : {}),
      ...(mineOnly ? { OR: [{ createdById: actor.userId! }, { subjectUserId: actor.userId! }] } : canConfidential(actor) ? {} : { OR: [{ confidential: false }, { createdById: actor.userId! }] }),
    },
    include: { templateVersion: { include: { template: { select: { id: true, name: true, kind: true } } } } },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  return rows;
}

export async function getSubmission(actor: Actor, id: string) {
  await safetyGuard(actor, FILL, "safety.form.read");
  const s = await loadSubmission(id);
  if (!mayRead(actor, s)) {
    await recordAudit(db, actor, { module: "safety", action: "safety.form.read", entityType: "SfyFormSubmission", entityId: id, result: "DENIED", reason: s.confidential ? "confidential record" : "not permitted" });
    throw notFound("Form");
  }
  const [attachments, signatures] = await Promise.all([
    db.sfyAttachment.findMany({ where: { subjectType: "SfyFormSubmission", subjectId: id }, orderBy: { addedAt: "asc" } }),
    db.sfySignature.findMany({ where: { subjectType: "SfyFormSubmission", subjectId: id }, orderBy: { signedAt: "asc" } }),
  ]);
  const currentHash = s.status === "DRAFT" ? null : contentHash(await submissionContent(s));
  return { ...s, fields: (s.templateVersion.fields as FormField[] | null) ?? [], attachments, signatures, intact: currentHash === null || currentHash === s.contentHash };
}

/** File access: blank template files for form users; completed files and attachments per the record's read rules. */
export async function canAccessFormFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const v = await db.sfyFormTemplateVersion.findFirst({ where: { fileId }, select: { id: true } });
  if (v) return FILL.some((p) => can(actor, p)) || isCeo(actor);
  const sub = await db.sfyFormSubmission.findFirst({ where: { completedFileId: fileId } });
  const att = sub ? null : await db.sfyAttachment.findFirst({ where: { fileId, subjectType: "SfyFormSubmission" } });
  const target = sub ?? (att ? await db.sfyFormSubmission.findUnique({ where: { id: att.subjectId } }) : null);
  if (!target) return null;
  return mayRead(actor, target);
}

