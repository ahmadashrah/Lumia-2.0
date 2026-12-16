import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { PDFCheckBox, PDFDocument, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField, StandardFonts, type PDFFont } from "pdf-lib";
import { db } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { readFileBytes, storeFile } from "@/modules/platform/files/service";
import { msGuard } from "./materials-access";

/**
 * Supplier drawdown form templates (Phase 4). The official form is uploaded by the CEO or an authorized manager; the
 * fields are read from the PDF itself (never assumed). Until an administrator saves a mapping the template is PENDING
 * and cannot be used. The original upload is never modified: each request produces a separate completed PDF.
 * No supplier form is bundled or fabricated by LUMIA.
 */

export const DATA_KEYS = {
  company: "Company name (Ashrah Painting Ltd.)",
  projectName: "Project name",
  projectAddress: "Project address",
  projectCode: "Project code / reference",
  requestDate: "Request date",
  requestCode: "Drawdown request number",
  requestingEmployee: "Requesting employee",
  requestingEmployeeEmail: "Requesting employee email",
  requiredBy: "Required completion date",
  instructions: "Additional instructions",
} as const;
export const COLOUR_KEYS = {
  reference: "Paint reference",
  manufacturer: "Manufacturer",
  colourName: "Colour name",
  colourCode: "Colour code",
  product: "Product",
  finish: "Sheen / finish",
  sampleQuantity: "Sample quantity",
  location: "Room / location",
} as const;
export const MAX_COLOUR_ROWS = 30;
export const COMPANY_NAME = "Ashrah Painting Ltd.";

export type DetectedField = { name: string; type: "text" | "checkbox" | "dropdown" | "radio" | "list" | "other"; options?: string[]; multiline?: boolean; maxLength?: number | null };

const entrySchema = z.object({
  /** FILLABLE: the PDF field name. FLAT: a label for the placement. */
  target: z.string().trim().min(1).max(200),
  source: z.enum(["DATA", "MANUAL", "STATIC"]),
  /** DATA: a DATA_KEYS key or colour.<n>.<COLOUR_KEYS key> */
  key: z.string().max(60).optional(),
  /** MANUAL: the question a person answers when generating. STATIC: fixed text ("checked"/"unchecked" for checkboxes). */
  label: z.string().trim().max(120).optional(),
  value: z.string().max(500).optional(),
  placement: z.object({ page: z.number().int().min(1), x: z.number().min(0), y: z.number().min(0), size: z.number().min(5).max(24).default(9), maxWidth: z.number().min(10).max(1000).optional() }).optional(),
});
export const mappingSchema = z.object({ entries: z.array(entrySchema).min(1, "Map at least one field.").max(400) });
export type TemplateMapping = z.infer<typeof mappingSchema>;
export type MappingEntry = z.infer<typeof entrySchema>;

export function validDataKey(key: string | undefined): boolean {
  if (!key) return false;
  if (key in DATA_KEYS) return true;
  const m = /^colour\.(\d{1,2})\.(\w+)$/.exec(key);
  return !!m && Number(m[1]) >= 1 && Number(m[1]) <= MAX_COLOUR_ROWS && m[2] in COLOUR_KEYS;
}
/** How many colours one generated form can hold = highest colour row index used by the mapping. */
export function colourCapacity(mapping: TemplateMapping | null): number {
  if (!mapping) return 0;
  return mapping.entries.reduce((n, e) => {
    const m = e.source === "DATA" && e.key ? /^colour\.(\d+)\./.exec(e.key) : null;
    return m ? Math.max(n, Number(m[1])) : n;
  }, 0);
}

/** Read the real structure of an uploaded PDF. */
export async function inspectPdf(bytes: Buffer) {
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test((e as Error).message)) throw rule("This PDF is encrypted or password-protected and cannot be filled. Ask the supplier for an unprotected copy.");
    throw rule("This file could not be read as a PDF.");
  }
  const fields: DetectedField[] = pdf.getForm().getFields().map((f) => {
    const name = f.getName();
    if (f instanceof PDFTextField) return { name, type: "text" as const, multiline: f.isMultiline(), maxLength: f.getMaxLength() ?? null };
    if (f instanceof PDFCheckBox) return { name, type: "checkbox" as const };
    if (f instanceof PDFDropdown) return { name, type: "dropdown" as const, options: f.getOptions() };
    if (f instanceof PDFRadioGroup) return { name, type: "radio" as const, options: f.getOptions() };
    if (f instanceof PDFOptionList) return { name, type: "list" as const, options: f.getOptions() };
    return { name, type: "other" as const };
  });
  const pages = pdf.getPages().map((p) => ({ width: Math.round(p.getWidth()), height: Math.round(p.getHeight()) }));
  const kind = fields.some((f) => f.type === "text") ? ("FILLABLE" as const) : ("FLAT" as const);
  return { fields, pages, kind };
}

const MANAGE = "ops.pdf_templates.manage";
const USE = ["ops.pdf_templates.manage", "ops.drawdowns.manage"];

export async function listTemplates(actor: Actor, opts: { includeArchived?: boolean } = {}) {
  await msGuard(actor, USE, "pdf_template.list");
  const rows = await db.opsPdfTemplate.findMany({ where: opts.includeArchived ? {} : { archivedAt: null }, include: { versions: { orderBy: { version: "desc" } } }, orderBy: { name: "asc" } });
  return rows.map((t) => {
    const cur = t.versions[0] ?? null;
    return { ...t, current: cur, status: !cur ? "PENDING" : cur.mapping ? "READY" : "PENDING", capacity: colourCapacity((cur?.mapping as TemplateMapping | null) ?? null) };
  });
}

export async function getTemplateVersion(actor: Actor, versionId: string) {
  await msGuard(actor, USE, "pdf_template.read");
  const v = await db.opsPdfTemplateVersion.findUnique({ where: { id: versionId }, include: { template: { include: { versions: { orderBy: { version: "desc" }, select: { id: true, version: true, uploadedAt: true, mappedAt: true } } } } } });
  if (!v) throw notFound("Template version");
  return { ...v, detectedFields: v.detectedFields as unknown as DetectedField[], pages: v.pages as unknown as { width: number; height: number }[], mapping: (v.mapping as TemplateMapping | null) ?? null, capacity: colourCapacity((v.mapping as TemplateMapping | null) ?? null) };
}

/** Upload the official form (new template, or a new version of an existing one). The mapping starts empty (PENDING). */
export async function uploadTemplate(actor: Actor, input: { templateId?: string; name?: string; supplier?: string; file: { bytes: Buffer; filename: string } }) {
  await msGuard(actor, MANAGE, "pdf_template.upload");
  const info = await inspectPdf(input.file.bytes);
  const stored = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "ops" });
  if (stored.mimeType !== "application/pdf") throw validation("Upload the supplier form as a PDF.");
  return db.$transaction(async (tx) => {
    let template;
    if (input.templateId) {
      template = await tx.opsPdfTemplate.findUnique({ where: { id: input.templateId } });
      if (!template) throw notFound("Template");
    } else {
      const d = z.object({ name: z.string().trim().min(2).max(120), supplier: z.string().trim().min(2).max(120) }).parse({ name: input.name, supplier: input.supplier });
      if (await tx.opsPdfTemplate.findUnique({ where: { name: d.name } })) throw conflict("A template with this name exists. Upload a new version of it instead.");
      template = await tx.opsPdfTemplate.create({ data: { name: d.name, supplier: d.supplier, createdById: actor.userId! } });
    }
    const last = await tx.opsPdfTemplateVersion.findFirst({ where: { templateId: template.id }, orderBy: { version: "desc" } });
    if (last?.sha256 === stored.sha256) throw conflict("This file is identical to the current version.");
    const v = await tx.opsPdfTemplateVersion.create({
      data: { templateId: template.id, version: (last?.version ?? 0) + 1, fileId: stored.id, sha256: stored.sha256, kind: info.kind, detectedFields: info.fields as unknown as Prisma.InputJsonValue, pages: info.pages as unknown as Prisma.InputJsonValue, uploadedById: actor.userId! },
    });
    await recordAudit(tx, actor, { module: "ops", action: "pdf_template.upload", entityType: "OpsPdfTemplateVersion", entityId: v.id, after: { templateId: template.id, name: template.name, version: v.version, fileId: stored.id, sha256: stored.sha256, kind: info.kind, fields: info.fields.length, pages: info.pages.length }, result: "SUCCESS" });
    return v;
  });
}

/** Admin-controlled mapping, validated against the fields detected in this exact PDF version. */
export async function saveMapping(actor: Actor, versionId: string, input: TemplateMapping) {
  await msGuard(actor, MANAGE, "pdf_template.map");
  const mapping = mappingSchema.parse(input);
  const v = await db.opsPdfTemplateVersion.findUnique({ where: { id: versionId } });
  if (!v) throw notFound("Template version");
  const fields = v.detectedFields as unknown as DetectedField[];
  const pages = v.pages as unknown as { width: number; height: number }[];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const e of mapping.entries) {
    if (e.source === "DATA" && !validDataKey(e.key)) errors.push(`${e.target}: unknown data item "${e.key ?? ""}".`);
    if (e.source === "MANUAL" && !e.label) errors.push(`${e.target}: a manual field needs a question label.`);
    if (e.source === "STATIC" && e.value === undefined) errors.push(`${e.target}: a fixed value is required.`);
    if (v.kind === "FILLABLE" && !e.placement) {
      const f = fields.find((x) => x.name === e.target);
      if (!f) errors.push(`"${e.target}" is not a field of this PDF.`);
      else if (f.type === "other") errors.push(`"${e.target}" is a ${f.type} field and cannot be filled.`);
      else if (f.type === "checkbox" && e.source === "STATIC" && !["checked", "unchecked"].includes(e.value ?? "")) errors.push(`"${e.target}" is a checkbox: use "checked" or "unchecked".`);
      if (seen.has(e.target)) errors.push(`"${e.target}" is mapped twice.`);
      seen.add(e.target);
    }
    if (e.placement) {
      const p = pages[e.placement.page - 1];
      if (!p) errors.push(`${e.target}: page ${e.placement.page} does not exist (the PDF has ${pages.length}).`);
      else if (e.placement.x > p.width || e.placement.y > p.height) errors.push(`${e.target}: position is outside page ${e.placement.page} (${p.width}×${p.height}).`);
    }
    if (v.kind === "FLAT" && !e.placement) errors.push(`${e.target}: this PDF has no fillable fields, so every entry needs a page position.`);
  }
  if (errors.length) throw validation(`The mapping has problems: ${errors.slice(0, 20).join(" ")}`);
  return db.$transaction(async (tx) => {
    const after = await tx.opsPdfTemplateVersion.update({ where: { id: versionId }, data: { mapping: mapping as unknown as Prisma.InputJsonValue, mappedById: actor.userId!, mappedAt: new Date() } });
    await recordAudit(tx, actor, { module: "ops", action: "pdf_template.map", entityType: "OpsPdfTemplateVersion", entityId: versionId, before: { mapping: v.mapping }, after: { mapping, capacity: colourCapacity(mapping) }, result: "SUCCESS" });
    return after;
  });
}

export async function setTemplateArchived(actor: Actor, templateId: string, archived: boolean, reason: string) {
  await msGuard(actor, MANAGE, archived ? "pdf_template.archive" : "pdf_template.restore");
  if (!reason?.trim()) throw validation("A reason is required.");
  return db.$transaction(async (tx) => {
    const before = await tx.opsPdfTemplate.findUnique({ where: { id: templateId } });
    if (!before) throw notFound("Template");
    const t = await tx.opsPdfTemplate.update({ where: { id: templateId }, data: { archivedAt: archived ? new Date() : null } });
    await recordAudit(tx, actor, { module: "ops", action: archived ? "pdf_template.archive" : "pdf_template.restore", entityType: "OpsPdfTemplate", entityId: templateId, before, after: t, reason, result: "SUCCESS" });
    return t;
  });
}

// ── Generation (pure; used by drawdowns.ts) ──

export type ColourRow = Partial<Record<keyof typeof COLOUR_KEYS, string | number | null>>;
export interface FillData {
  values: Partial<Record<keyof typeof DATA_KEYS, string | null>>;
  colours: ColourRow[];
  manual: Record<string, string>;
}

/** Resolve every mapping entry to text. Returns the values plus the manual questions still unanswered. */
export function resolveEntries(mapping: TemplateMapping, data: FillData) {
  const resolved: { entry: MappingEntry; text: string }[] = [];
  const missingManual: string[] = [];
  for (const e of mapping.entries) {
    let text = "";
    if (e.source === "STATIC") text = e.value ?? "";
    else if (e.source === "MANUAL") {
      text = (data.manual[e.label!] ?? "").trim();
      if (!text) missingManual.push(e.label!);
    } else {
      const m = /^colour\.(\d+)\.(\w+)$/.exec(e.key!);
      if (m) {
        const row = data.colours[Number(m[1]) - 1];
        const v = row?.[m[2] as keyof typeof COLOUR_KEYS];
        text = v === null || v === undefined ? "" : String(v);
      } else text = data.values[e.key as keyof typeof DATA_KEYS] ?? "";
    }
    resolved.push({ entry: e, text });
  }
  return { resolved, missingManual: [...new Set(missingManual)] };
}

function assertEncodable(font: PDFFont, text: string, where: string) {
  try {
    font.encodeText(text);
  } catch {
    throw rule(`"${where}" contains characters the form font cannot print. Enter that value manually in Latin characters, or upload a completed PDF instead.`);
  }
}

/** Fill a copy of the template. The template bytes are only read; a new PDF is returned. */
export async function fillTemplate(templateBytes: Buffer, kind: "FILLABLE" | "FLAT", resolved: { entry: MappingEntry; text: string }[]) {
  const pdf = await PDFDocument.load(templateBytes, { updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const form = pdf.getForm();
  for (const { entry, text } of resolved) {
    if (entry.placement) {
      if (!text) continue;
      assertEncodable(font, text, entry.target);
      const page = pdf.getPage(entry.placement.page - 1);
      page.drawText(text, { x: entry.placement.x, y: entry.placement.y, size: entry.placement.size ?? 9, font, maxWidth: entry.placement.maxWidth, lineHeight: (entry.placement.size ?? 9) * 1.2 });
      continue;
    }
    if (kind !== "FILLABLE") continue;
    const f = form.getField(entry.target);
    if (f instanceof PDFTextField) {
      assertEncodable(font, text, entry.target);
      const max = f.getMaxLength();
      if (max !== undefined && text.length > max) throw rule(`"${entry.target}" allows at most ${max} characters on this form.`);
      f.setText(text || undefined);
    } else if (f instanceof PDFCheckBox) {
      if (/^(checked|yes|true|x)$/i.test(text)) f.check();
      else f.uncheck();
    } else if (f instanceof PDFDropdown || f instanceof PDFRadioGroup || f instanceof PDFOptionList) {
      if (!text) continue;
      const opts = f.getOptions();
      if (!opts.includes(text)) throw rule(`"${entry.target}" only accepts: ${opts.join(", ")}.`);
      f.select(text);
    }
  }
  if (kind === "FILLABLE") {
    form.updateFieldAppearances(font);
    form.flatten();
  }
  return Buffer.from(await pdf.save());
}

export async function loadTemplateForGeneration(versionId: string) {
  const v = await db.opsPdfTemplateVersion.findUnique({ where: { id: versionId }, include: { template: true } });
  if (!v) throw notFound("Template version");
  if (v.template.archivedAt) throw rule("This template is archived.");
  const latest = await db.opsPdfTemplateVersion.findFirst({ where: { templateId: v.templateId }, orderBy: { version: "desc" }, select: { id: true } });
  if (latest?.id !== v.id) throw rule("A newer version of this template exists. Use the current version.");
  if (!v.mapping) throw rule("This template's field mapping has not been configured yet (pending). An administrator must map its fields first.");
  const { bytes } = await readFileBytes(v.fileId);
  return { version: v, mapping: v.mapping as unknown as TemplateMapping, bytes };
}
