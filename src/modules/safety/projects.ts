import { z } from "zod";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { Prisma, SfyPackage, SfyPackageSend } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, forbidden, notFound, rule, validation } from "@/lib/errors";
import { sha256Hex } from "@/lib/crypto";
import type { Actor } from "@/modules/platform/context";
import { isCeo } from "@/modules/platform/permissions/check";
import { recordAudit } from "@/modules/platform/audit/service";
import { getFileMeta, readFileBytes, storeFile } from "@/modules/platform/files/service";
import { queueMessage, sendMessage, type MessageChange } from "@/modules/platform/messages/service";
import { assertIntegrationEnabled, isSwitchOn } from "@/modules/platform/switches/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { projectContactIdsForSafety, projectForSafety, projectsForSafety, type SafetyProjectRef } from "@/modules/ops/interface";
import { getContactsBasic, searchContacts, type ContactBasic } from "@/modules/crm/interface";
import { getSpecDocumentVersion, listSpecDocumentsForCompanyProject } from "@/modules/tender/interface";
import { assertProjectAccess, canConfidential, isStaffReader, safetyGuard, STAFF_READ, withCodeRetry, yearCode } from "./access";

/**
 * Project safety workspace (one per OPS project), project safety packages and their distribution.
 * Distribution is manual: a person selects CRM contacts of the project's client, writes or reviews the email,
 * approves the exact package, recipients and text, and sends. Nothing here runs on its own, and nothing is
 * triggered by a tender award (see AUTOMATED_HANDOVERS in ./interface).
 */
const MANAGE = "safety.projects.manage";
const SEND = "safety.external.send";
const READ = [MANAGE, SEND, ...STAFF_READ];

export const CRM_SWITCH = "integration.safety.crm_contacts";
export const EMAIL_SWITCH = "integration.safety.external_email";
export const TENDER_SWITCH = "integration.safety.tender_documents";

export const ITEM_KINDS = ["DOCUMENT", "FORM", "HAZARD", "COURSE", "TENDER_DOC", "PROJECT_FILE"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
/** Training courses are linked for reference only: employees' training records never leave LUMIA in a package. */
export const PACKAGEABLE: ItemKind[] = ["DOCUMENT", "FORM", "HAZARD", "TENDER_DOC", "PROJECT_FILE"];
export const ITEM_LABEL: Record<ItemKind, string> = {
  DOCUMENT: "Library document",
  FORM: "Completed form",
  HAZARD: "Hazard assessment",
  COURSE: "Training course",
  TENDER_DOC: "Tender document",
  PROJECT_FILE: "Project file",
};

const itemInput = z.object({
  kind: z.enum(["DOCUMENT", "FORM", "HAZARD", "COURSE"]),
  refId: z.string().min(1),
  note: z.string().trim().max(1000).nullish(),
});

/* ------------------------------------------------------------------ workspace items */

async function resolveRef(projectId: string, kind: ItemKind, refId: string) {
  switch (kind) {
    case "DOCUMENT": {
      const d = await db.sfyDocument.findUnique({ where: { id: refId } });
      if (!d || d.archivedAt) throw notFound("Document");
      return { label: d.title, confidential: false };
    }
    case "FORM": {
      const s = await db.sfyFormSubmission.findUnique({ where: { id: refId }, include: { templateVersion: { include: { template: true } } } });
      if (!s || s.projectId !== projectId) throw rule("Only completed forms of this project can be linked.");
      if (s.status === "DRAFT") throw rule("Draft forms cannot be linked. Submit the form first.");
      return { label: `${s.code} — ${s.templateVersion.template.name}`, confidential: s.confidential };
    }
    case "HAZARD": {
      const h = await db.sfyHazard.findUnique({ where: { id: refId } });
      if (!h || h.projectId !== projectId) throw rule("Only hazards of this project can be linked.");
      return { label: `${h.code} — ${h.location}`, confidential: h.confidential };
    }
    case "COURSE": {
      const c = await db.sfyCourse.findUnique({ where: { id: refId } });
      if (!c || c.archivedAt) throw notFound("Course");
      return { label: c.title, confidential: false };
    }
    default:
      throw validation("Unsupported item.");
  }
}

export async function addProjectItem(actor: Actor, projectId: string, raw: z.input<typeof itemInput>) {
  await safetyGuard(actor, MANAGE, "safety.project.item.add", projectId);
  const input = itemInput.parse(raw);
  const ref = await resolveRef(projectId, input.kind, input.refId);
  if (ref.confidential && !canConfidential(actor)) throw forbidden();
  return db.$transaction(async (tx) => {
    const existing = await tx.sfyProjectItem.findUnique({ where: { projectId_kind_refId: { projectId, kind: input.kind, refId: input.refId } } });
    if (existing && !existing.removedAt) throw conflict("This item is already in the project workspace.");
    const item = existing
      ? await tx.sfyProjectItem.update({ where: { id: existing.id }, data: { removedAt: null, label: ref.label, note: input.note ?? null, addedById: actor.userId!, addedAt: new Date() } })
      : await tx.sfyProjectItem.create({ data: { projectId, kind: input.kind, refId: input.refId, label: ref.label, note: input.note ?? null, addedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.project.item.add", entityType: "SfyProjectItem", entityId: item.id, after: { projectId, kind: input.kind, refId: input.refId }, result: "SUCCESS" });
    return item;
  });
}

/** Site plans, client requirements, meeting minutes, inspections and similar files uploaded to the project. */
export async function uploadProjectFile(actor: Actor, projectId: string, input: { file: { bytes: Buffer; filename: string }; label: string; note?: string | null }) {
  await safetyGuard(actor, MANAGE, "safety.project.file.upload", projectId);
  const label = z.string().trim().min(2, "Give the file a short description.").max(200).parse(input.label);
  const f = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "safety" });
  return db.$transaction(async (tx) => {
    const item = await tx.sfyProjectItem.create({ data: { projectId, kind: "PROJECT_FILE", refId: f.id, fileId: f.id, label, note: input.note?.trim() || null, addedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.project.file.upload", entityType: "SfyProjectItem", entityId: item.id, after: { projectId, fileId: f.id, sha256: f.sha256, label }, result: "SUCCESS" });
    return item;
  });
}

export async function removeProjectItem(actor: Actor, itemId: string, reason: string) {
  const item = await db.sfyProjectItem.findUnique({ where: { id: itemId } });
  if (!item || item.removedAt) throw notFound("Workspace item");
  await safetyGuard(actor, MANAGE, "safety.project.item.remove", item.projectId);
  if (!reason || reason.trim().length < 3) throw validation("Give a reason.");
  return db.$transaction(async (tx) => {
    const r = await tx.sfyProjectItem.update({ where: { id: itemId }, data: { removedAt: new Date() } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.project.item.remove", entityType: "SfyProjectItem", entityId: itemId, before: { kind: item.kind, refId: item.refId }, reason: reason.trim(), result: "SUCCESS" });
    return r;
  });
}

/* ------------------------------------------------------------------ tender safety documents (manual retrieval) */

/** Lists the awarded tender's invitation, drawings, specifications and addenda. Never estimating or financial data. */
export async function listTenderSafetyDocuments(actor: Actor, projectId: string) {
  await safetyGuard(actor, [MANAGE, ...STAFF_READ], "safety.project.tender.list", projectId);
  const p = await assertProjectAccess(actor, projectId, "safety.project.tender.list");
  if (!p.companyProjectId) return { project: p, docs: [], reason: "This project has no permanent company project identifier linked to a tender." as string | null };
  const docs = await listSpecDocumentsForCompanyProject(p.companyProjectId, "safety");
  return { project: p, docs, reason: docs.length ? null : "No tender documents were found for this project's awarded tender." };
}

/** A person picks one exact tender document version to keep in the project safety workspace. */
export async function attachTenderDocument(actor: Actor, projectId: string, versionId: string, note?: string | null) {
  await safetyGuard(actor, MANAGE, "safety.project.tender.attach", projectId);
  const p = await assertProjectAccess(actor, projectId, "safety.project.tender.attach");
  if (!p.companyProjectId) throw rule("This project has no permanent company project identifier linked to a tender.");
  const v = await getSpecDocumentVersion(p.companyProjectId, versionId, "safety");
  if (!v) throw notFound("Tender document version");
  const label = `${v.title} (v${v.version}${v.version < v.latestVersion ? `, newer v${v.latestVersion} exists` : ""})`;
  return db.$transaction(async (tx) => {
    const existing = await tx.sfyProjectItem.findUnique({ where: { projectId_kind_refId: { projectId, kind: "TENDER_DOC", refId: versionId } } });
    if (existing && !existing.removedAt) throw conflict("This tender document version is already in the workspace.");
    const data = { label, fileId: v.fileId, note: note?.trim() || null, addedById: actor.userId!, addedAt: new Date(), removedAt: null };
    const item = existing ? await tx.sfyProjectItem.update({ where: { id: existing.id }, data }) : await tx.sfyProjectItem.create({ data: { projectId, kind: "TENDER_DOC", refId: versionId, ...data } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.project.tender.attach", entityType: "SfyProjectItem", entityId: item.id, after: { projectId, tenderDocumentId: v.documentId, versionId, version: v.version, fileId: v.fileId }, result: "SUCCESS" });
    return item;
  });
}

/* ------------------------------------------------------------------ workspace view */

export async function listSafetyProjects(actor: Actor) {
  await safetyGuard(actor, READ, "safety.project.list");
  const projects = await projectsForSafety(actor);
  const ids = projects.map((p) => p.id);
  const [items, hazards, packages] = await Promise.all([
    db.sfyProjectItem.groupBy({ by: ["projectId"], where: { projectId: { in: ids }, removedAt: null }, _count: true }),
    db.sfyHazard.groupBy({ by: ["projectId"], where: { projectId: { in: ids }, status: { notIn: ["RESOLVED"] } }, _count: true }),
    db.sfyPackage.findMany({ where: { projectId: { in: ids } }, orderBy: { version: "desc" }, select: { projectId: true, version: true, status: true } }),
  ]);
  const count = (rows: { projectId: string | null; _count: number }[], id: string) => rows.find((r) => r.projectId === id)?._count ?? 0;
  return projects.map((p) => ({ ...p, items: count(items, p.id), openHazards: count(hazards, p.id), latestPackage: packages.find((k) => k.projectId === p.id) ?? null }));
}

export async function projectWorkspace(actor: Actor, projectId: string) {
  await safetyGuard(actor, READ, "safety.project.view", projectId);
  const project = await assertProjectAccess(actor, projectId, "safety.project.view");
  const confidentialOk = canConfidential(actor);
  const [items, hazards, forms, requirements, packages] = await Promise.all([
    db.sfyProjectItem.findMany({ where: { projectId, removedAt: null }, orderBy: [{ kind: "asc" }, { addedAt: "desc" }] }),
    db.sfyHazard.findMany({ where: { projectId, ...(confidentialOk ? {} : { confidential: false }) }, orderBy: { reportedAt: "desc" }, take: 100 }),
    db.sfyFormSubmission.findMany({ where: { projectId, status: { not: "DRAFT" }, ...(confidentialOk ? {} : { confidential: false }) }, include: { templateVersion: { include: { template: true } } }, orderBy: { submittedAt: "desc" }, take: 100 }),
    db.sfyRequirement.findMany({ where: { projectId, removedAt: null }, orderBy: { name: "asc" } }),
    db.sfyPackage.findMany({ where: { projectId }, orderBy: { version: "desc" }, include: { sends: { orderBy: { createdAt: "desc" } } } }),
  ]);
  // Hide links whose source became confidential for readers without that permission.
  const confidentialForms = confidentialOk ? new Set<string>() : new Set((await db.sfyFormSubmission.findMany({ where: { projectId, confidential: true }, select: { id: true } })).map((f) => f.id));
  const hiddenHazards = confidentialOk ? new Set<string>() : new Set((await db.sfyHazard.findMany({ where: { projectId, confidential: true }, select: { id: true } })).map((h) => h.id));
  const visibleItems = items.filter((i) => !(i.kind === "HAZARD" && hiddenHazards.has(i.refId)) && !(i.kind === "FORM" && !confidentialOk && confidentialForms.has(i.refId)));
  const docIds = visibleItems.filter((i) => i.kind === "DOCUMENT").map((i) => i.refId);
  const currentRevs = docIds.length ? await db.sfyDocumentRevision.findMany({ where: { documentId: { in: docIds }, status: "APPROVED" }, select: { documentId: true, revision: true, publishedAt: true } }) : [];
  const userIds = [...new Set([...visibleItems.map((i) => i.addedById), ...packages.map((p) => p.createdById), ...packages.flatMap((p) => (p.approvedById ? [p.approvedById] : []))])];
  const names = Object.fromEntries((await getUsersBasic(userIds)).map((u) => [u.id, u.name]));
  return {
    project,
    items: visibleItems.map((i) => ({ ...i, addedByName: names[i.addedById] ?? "—", currentRevision: i.kind === "DOCUMENT" ? (currentRevs.find((r) => r.documentId === i.refId)?.revision ?? null) : null })),
    hazards,
    forms: forms.map((f) => ({ id: f.id, code: f.code, template: f.templateVersion.template.name, status: f.status, confidential: f.confidential, submittedAt: f.submittedAt })),
    requirements,
    packages: packages.map((p) => ({ ...p, createdByName: names[p.createdById] ?? "—", approvedByName: p.approvedById ? (names[p.approvedById] ?? "—") : null })),
    switches: { crm: await isSwitchOn(CRM_SWITCH), email: await isSwitchOn(EMAIL_SWITCH), tender: await isSwitchOn(TENDER_SWITCH) },
  };
}

/* ------------------------------------------------------------------ packages */

type Snapshot = { itemId: string; kind: ItemKind; refId: string; label: string; fileId: string | null; sha256: string | null; mimeType: string | null; filename: string | null; revision: number | null; merged: boolean; text?: string[] };

const pkgInput = z.object({ title: z.string().trim().min(3).max(200), itemIds: z.array(z.string().min(1)).min(1, "Select at least one item.").max(100) });

async function fileSnap(fileId: string) {
  const meta = await getFileMeta(fileId);
  if (!meta) throw rule("A selected file is no longer available.");
  return { fileId: meta.id, sha256: meta.sha256, mimeType: meta.mimeType, filename: meta.originalName };
}

/** Resolves each selected item to the exact file and revision included. Confidential records are never packaged. */
async function snapshotItems(projectId: string, itemIds: string[]): Promise<Snapshot[]> {
  const items = await db.sfyProjectItem.findMany({ where: { id: { in: itemIds }, projectId, removedAt: null } });
  if (items.length !== new Set(itemIds).size) throw rule("Some selected items are not in this project's workspace.");
  const out: Snapshot[] = [];
  for (const id of itemIds) {
    const i = items.find((x) => x.id === id)!;
    const kind = i.kind as ItemKind;
    if (!PACKAGEABLE.includes(kind)) throw rule(`${ITEM_LABEL[kind] ?? kind} items cannot be included in a package (employees' training records stay in LUMIA).`);
    const base = { itemId: i.id, kind, refId: i.refId, label: i.label, revision: null as number | null };
    if (kind === "DOCUMENT") {
      const rev = await db.sfyDocumentRevision.findFirst({ where: { documentId: i.refId, status: "APPROVED" }, include: { document: true } });
      if (!rev || rev.document.archivedAt) throw rule(`"${i.label}" has no current approved revision. Only approved revisions can be packaged.`);
      out.push({ ...base, label: rev.document.title, revision: rev.revision, ...(await fileSnap(rev.fileId)), merged: false });
    } else if (kind === "FORM") {
      const s = await db.sfyFormSubmission.findUnique({ where: { id: i.refId }, include: { templateVersion: { include: { template: true } } } });
      if (!s || s.projectId !== projectId || s.status === "DRAFT") throw rule(`"${i.label}" is not a completed form of this project.`);
      if (s.confidential || s.templateVersion.template.confidential) throw rule(`"${i.label}" is a confidential record (incident, near miss or health) and is never included in a package.`);
      if (s.completedFileId) out.push({ ...base, ...(await fileSnap(s.completedFileId)), merged: false });
      else {
        const fields = (s.templateVersion.fields as { key: string; label: string }[] | null) ?? [];
        const values = (s.values as Record<string, unknown> | null) ?? {};
        const text = [`Form ${s.code}: ${s.templateVersion.template.name} (template v${s.templateVersion.version})`, `Submitted: ${s.submittedAt?.toISOString().slice(0, 10) ?? "—"}`, `Record fingerprint: ${s.contentHash ?? "—"}`, "", ...fields.map((f) => `${f.label}: ${fmtValue(values[f.key])}`)];
        out.push({ ...base, fileId: null, sha256: sha256Hex(text.join("\n")), mimeType: null, filename: null, merged: false, text });
      }
    } else if (kind === "HAZARD") {
      const h = await db.sfyHazard.findUnique({ where: { id: i.refId } });
      if (!h || h.projectId !== projectId) throw rule(`"${i.label}" is not a hazard of this project.`);
      if (h.confidential) throw rule(`"${i.label}" is confidential and is never included in a package.`);
      // No names of reporters or employees leave LUMIA.
      const text = [`Hazard ${h.code}`, `Status: ${h.status.replace(/_/g, " ").toLowerCase()}`, `Location: ${h.location}`, `Activity: ${h.activity ?? "—"}`, `Description: ${h.description}`, `Existing controls: ${h.existingControls ?? "—"}`, `Corrective action: ${h.correctiveAction ?? "—"}`, `Target date: ${h.targetDate?.toISOString().slice(0, 10) ?? "—"}`, `Verification: ${h.verifiedAt ? `verified ${h.verifiedAt.toISOString().slice(0, 10)}` : "not verified"}`];
      out.push({ ...base, fileId: null, sha256: sha256Hex(text.join("\n")), mimeType: null, filename: null, merged: false, text });
    } else if (kind === "TENDER_DOC") {
      await assertIntegrationEnabled(TENDER_SWITCH);
      if (!i.fileId) throw rule(`"${i.label}" has no file.`);
      out.push({ ...base, ...(await fileSnap(i.fileId)), merged: false });
    } else {
      if (!i.fileId) throw rule(`"${i.label}" has no file.`);
      out.push({ ...base, ...(await fileSnap(i.fileId)), merged: false });
    }
  }
  return out;
}

function fmtValue(v: unknown) {
  if (v === undefined || v === null || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

/** Standard fonts only cover Latin-1: other characters are shown as "?" in the generated index (originals are unchanged). */
const pdfSafe = (s: string) => s.replace(/[^\x20-\x7E -ÿ]/g, "?");

function writeLines(pdf: PDFDocument, font: PDFFont, bold: PDFFont, lines: { text: string; bold?: boolean; size?: number }[]) {
  let page: PDFPage = pdf.addPage([612, 792]);
  let y = 740;
  for (const l of lines) {
    const size = l.size ?? 10;
    const f = l.bold ? bold : font;
    const words = pdfSafe(l.text).split(" ");
    const wrapped: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > 512 && cur) {
        wrapped.push(cur);
        cur = w;
      } else cur = next;
    }
    wrapped.push(cur);
    for (const w of wrapped) {
      if (y < 60) {
        page = pdf.addPage([612, 792]);
        y = 740;
      }
      page.drawText(w, { x: 50, y, size, font: f, color: rgb(0.1, 0.1, 0.1) });
      y -= size * 1.45;
    }
  }
}

/** One combined PDF: an index page, then each PDF or image in order. Other formats travel as separate attachments. */
async function buildPackagePdf(header: { title: string; code: string; project: SafetyProjectRef; version: number }, snaps: Snapshot[]) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const bodies: { snap: Snapshot; bytes: Buffer | null }[] = [];
  for (const s of snaps) bodies.push({ snap: s, bytes: s.fileId ? (await readFileBytes(s.fileId)).bytes : null });
  // Check which files can be merged before writing the index.
  const merged = new Map<string, PDFDocument | "image">();
  for (const b of bodies) {
    if (!b.bytes) continue;
    if (b.snap.mimeType === "application/pdf") {
      try {
        merged.set(b.snap.itemId, await PDFDocument.load(b.bytes, { updateMetadata: false }));
      } catch {
        /* encrypted or unreadable: sent as a separate attachment */
      }
    } else if (b.snap.mimeType === "image/png" || b.snap.mimeType === "image/jpeg") merged.set(b.snap.itemId, "image");
  }
  for (const s of snaps) s.merged = !s.fileId ? true : merged.has(s.itemId);
  const index = [
    { text: header.title, bold: true, size: 16 },
    { text: `Project safety package ${header.code} — version ${header.version}`, size: 11 },
    { text: `Project: ${header.project.code} ${header.project.name}${header.project.companyReference ? ` (${header.project.companyReference})` : ""}`, size: 11 },
    { text: `Prepared: ${new Date().toISOString().slice(0, 10)}`, size: 11 },
    { text: " " },
    { text: "Contents", bold: true, size: 12 },
    ...snaps.map((s, n) => ({ text: `${n + 1}. ${ITEM_LABEL[s.kind]}: ${s.label}${s.revision ? ` — revision ${s.revision}` : ""}${s.merged ? "" : " (separate attachment: " + (s.filename ?? "file") + ")"}` })),
    { text: " " },
    { text: "This package contains documents selected and approved by a person at Ashrah Painting Ltd. It is not a statement that any site or work is safe, and it does not certify legal compliance.", size: 9 },
  ];
  writeLines(pdf, font, bold, index);
  for (const b of bodies) {
    const s = b.snap;
    if (s.text) {
      writeLines(pdf, font, bold, [{ text: `${ITEM_LABEL[s.kind]}: ${s.label}`, bold: true, size: 13 }, { text: " " }, ...s.text.map((t) => ({ text: t || " " }))]);
      continue;
    }
    const m = merged.get(s.itemId);
    if (!m || !b.bytes) continue;
    if (m === "image") {
      const img = s.mimeType === "image/png" ? await pdf.embedPng(b.bytes) : await pdf.embedJpg(b.bytes);
      const page = pdf.addPage([612, 792]);
      page.drawText(pdfSafe(`${ITEM_LABEL[s.kind]}: ${s.label}`), { x: 50, y: 750, size: 11, font: bold });
      const scale = Math.min(512 / img.width, 660 / img.height, 1);
      page.drawImage(img, { x: 50, y: 740 - img.height * scale, width: img.width * scale, height: img.height * scale });
    } else {
      const pages = await pdf.copyPages(m, m.getPageIndices());
      for (const p of pages) pdf.addPage(p);
    }
  }
  return Buffer.from(await pdf.save());
}

export async function createPackage(actor: Actor, projectId: string, raw: z.input<typeof pkgInput>) {
  await safetyGuard(actor, MANAGE, "safety.package.create", projectId);
  const project = await assertProjectAccess(actor, projectId, "safety.package.create");
  const input = pkgInput.parse(raw);
  const snaps = await snapshotItems(projectId, input.itemIds);
  return withCodeRetry(async () => {
    const [count, last] = await Promise.all([db.sfyPackage.count({ where: { code: { startsWith: `SP-${new Date().getUTCFullYear()}-` } } }), db.sfyPackage.findFirst({ where: { projectId }, orderBy: { version: "desc" } })]);
    const code = yearCode("SP", count);
    const version = (last?.version ?? 0) + 1;
    const bytes = await buildPackagePdf({ title: input.title, code, project, version }, snaps);
    const file = await storeFile(actor, { bytes, filename: `${code}-v${version}.pdf`, ownerModule: "safety" });
    return db.$transaction(async (tx) => {
      const p = await tx.sfyPackage.create({ data: { code, projectId, title: input.title, version, items: snaps as unknown as Prisma.InputJsonValue, fileId: file.id, sha256: file.sha256, createdById: actor.userId! } });
      await recordAudit(tx, actor, { module: "safety", action: "safety.package.create", entityType: "SfyPackage", entityId: p.id, after: { projectId, code, version, fileId: file.id, sha256: file.sha256, items: snaps.map((s) => ({ kind: s.kind, refId: s.refId, revision: s.revision, sha256: s.sha256 })) }, result: "SUCCESS" });
      return p;
    });
  });
}

async function loadPackage(id: string) {
  const p = await db.sfyPackage.findUnique({ where: { id } });
  if (!p) throw notFound("Package");
  return p;
}

/** A person approves the exact generated package. Earlier approved packages of the project are superseded. */
export async function approvePackage(actor: Actor, id: string, input: { sha256: string }) {
  const p = await loadPackage(id);
  await safetyGuard(actor, [MANAGE, SEND], "safety.package.approve", p.projectId);
  if (p.status !== "DRAFT") throw conflict("Only a draft package can be approved.");
  if (!p.fileId || input.sha256 !== p.sha256) throw conflict("The package changed. Review it again.");
  const meta = await getFileMeta(p.fileId);
  if (!meta || meta.sha256 !== p.sha256) throw rule("The package file is no longer available.");
  return db.$transaction(async (tx) => {
    const superseded = await tx.sfyPackage.updateMany({ where: { projectId: p.projectId, status: "APPROVED", id: { not: id } }, data: { status: "SUPERSEDED" } });
    const u = await tx.sfyPackage.updateMany({ where: { id, status: "DRAFT" }, data: { status: "APPROVED", approvedById: actor.userId!, approvedAt: new Date() } });
    if (!u.count) throw conflict("The package changed. Review it again.");
    await recordAudit(tx, actor, { module: "safety", action: "safety.package.approve", entityType: "SfyPackage", entityId: id, after: { sha256: p.sha256, superseded: superseded.count }, result: "SUCCESS" });
    return tx.sfyPackage.findUniqueOrThrow({ where: { id } });
  });
}

export async function getPackage(actor: Actor, id: string) {
  const p = await db.sfyPackage.findUnique({ where: { id }, include: { sends: { orderBy: { createdAt: "desc" } } } });
  if (!p) throw notFound("Package");
  await safetyGuard(actor, READ, "safety.package.view", p.projectId);
  const project = await assertProjectAccess(actor, p.projectId, "safety.package.view");
  const users = await getUsersBasic([p.createdById, ...(p.approvedById ? [p.approvedById] : []), ...p.sends.flatMap((s) => [s.createdById, ...(s.approvedById ? [s.approvedById] : [])])]);
  const names = Object.fromEntries(users.map((u) => [u.id, u.name]));
  return { ...p, items: p.items as unknown as Snapshot[], project, names, switches: { crm: await isSwitchOn(CRM_SWITCH), email: await isSwitchOn(EMAIL_SWITCH) } };
}

/* ------------------------------------------------------------------ distribution (manual, approved) */

type Recipient = { contactId: string; name: string; email: string; companyName: string | null };

/** Recipients allowed for a project: active CRM contacts of the project's client company, or contacts linked to the project in OPS. */
async function allowedContacts(project: SafetyProjectRef, contactIds: string[]) {
  const linked = new Set((await projectContactIdsForSafety(project.id)).map((c) => c.crmContactId));
  const map = await getContactsBasic(contactIds, CRM_SWITCH);
  const out: ContactBasic[] = [];
  for (const id of contactIds) {
    const c = map.get(id);
    if (!c || c.status !== "ACTIVE") throw rule("A selected contact is not an active CRM contact.");
    const ok = linked.has(c.id) || linked.has(id) || (!!project.clientCompanyId && c.companyId === project.clientCompanyId);
    if (!ok) throw rule(`${c.name} is not a contact of this project's client company and is not linked to the project. Safety packages go only to the project's client contacts.`);
    if (!c.email) throw rule(`${c.name} has no email address in the CRM.`);
    out.push(c);
  }
  return out;
}

/** Contacts a person can pick from (client company contacts and project contacts). */
export async function candidateRecipients(actor: Actor, projectId: string, q = "") {
  await safetyGuard(actor, SEND, "safety.package.recipients", projectId);
  const project = await assertProjectAccess(actor, projectId, "safety.package.recipients");
  await assertIntegrationEnabled(CRM_SWITCH);
  const linked = await projectContactIdsForSafety(projectId);
  const linkedMap = await getContactsBasic(linked.map((l) => l.crmContactId), CRM_SWITCH);
  const company = project.clientCompanyId ? await searchContacts(q, CRM_SWITCH, { companyId: project.clientCompanyId, limit: 50 }) : [];
  const all = new Map<string, ContactBasic & { projectRole: string | null }>();
  for (const l of linked) {
    const c = linkedMap.get(l.crmContactId);
    if (c && c.status === "ACTIVE") all.set(c.id, { ...c, projectRole: l.role });
  }
  for (const c of company) if (!all.has(c.id)) all.set(c.id, { ...c, projectRole: null });
  return [...all.values()];
}

const sendInput = z.object({
  contactIds: z.array(z.string().min(1)).min(1, "Select at least one recipient.").max(20),
  subject: z.string().trim().min(3).max(200),
  body: z.string().trim().min(10).max(10000),
  preparation: z.enum(["MANUAL", "AI_ASSISTED"]).default("MANUAL"),
});

export function sendHash(s: Pick<SfyPackageSend, "id" | "recipients" | "subject" | "body">, pkg: Pick<SfyPackage, "id" | "sha256" | "items">) {
  const extra = (pkg.items as unknown as Snapshot[]).filter((x) => !x.merged && x.fileId).map((x) => x.sha256);
  return sha256Hex(JSON.stringify({ id: s.id, packageId: pkg.id, sha256: pkg.sha256, extra, recipients: s.recipients, subject: s.subject, body: s.body }));
}

export async function prepareSend(actor: Actor, packageId: string, raw: z.input<typeof sendInput>) {
  const pkg = await loadPackage(packageId);
  await safetyGuard(actor, SEND, "safety.package.send.prepare", pkg.projectId);
  const project = await assertProjectAccess(actor, pkg.projectId, "safety.package.send.prepare");
  if (pkg.status !== "APPROVED") throw rule("Approve the package before preparing an email.");
  const input = sendInput.parse(raw);
  const contacts = await allowedContacts(project, [...new Set(input.contactIds)]);
  const recipients: Recipient[] = contacts.map((c) => ({ contactId: c.id, name: c.name, email: c.email!, companyName: c.companyName }));
  return db.$transaction(async (tx) => {
    const s = await tx.sfyPackageSend.create({ data: { packageId, recipients: recipients as unknown as Prisma.InputJsonValue, subject: input.subject, body: input.body, preparation: input.preparation, createdById: actor.userId! } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.package.send.prepare", entityType: "SfyPackageSend", entityId: s.id, after: { packageId, recipients, subject: input.subject, preparation: input.preparation }, result: "SUCCESS" });
    return s;
  });
}

async function loadSend(id: string) {
  const s = await db.sfyPackageSend.findUnique({ where: { id }, include: { package: true } });
  if (!s) throw notFound("Package email");
  return s;
}

const LOCKED = ["QUEUED", "SENT", "UNCERTAIN"];

export async function updateSend(actor: Actor, id: string, raw: z.input<typeof sendInput> & { expectedVersion: number }) {
  const s = await loadSend(id);
  await safetyGuard(actor, SEND, "safety.package.send.update", s.package.projectId);
  const project = await assertProjectAccess(actor, s.package.projectId, "safety.package.send.update");
  if (LOCKED.includes(s.sendState)) throw conflict("This email is already queued or sent.");
  const input = sendInput.parse(raw);
  const contacts = await allowedContacts(project, [...new Set(input.contactIds)]);
  const recipients: Recipient[] = contacts.map((c) => ({ contactId: c.id, name: c.name, email: c.email!, companyName: c.companyName }));
  return db.$transaction(async (tx) => {
    // Any edit clears the approval.
    const u = await tx.sfyPackageSend.updateMany({ where: { id, version: Number(raw.expectedVersion), sendState: { notIn: LOCKED } }, data: { recipients: recipients as unknown as Prisma.InputJsonValue, subject: input.subject, body: input.body, preparation: input.preparation, approvalHash: null, approvedById: null, approvedAt: null, version: { increment: 1 } } });
    if (!u.count) throw conflict("The email changed. Reload and try again.");
    await recordAudit(tx, actor, { module: "safety", action: "safety.package.send.update", entityType: "SfyPackageSend", entityId: id, before: { recipients: s.recipients, subject: s.subject, body: s.body }, after: { recipients, subject: input.subject, body: input.body }, result: "SUCCESS" });
    return tx.sfyPackageSend.findUniqueOrThrow({ where: { id } });
  });
}

/** A person approves the exact package, recipients, subject and text. */
export async function approveSend(actor: Actor, id: string, input: { expectedVersion: number }) {
  const s = await loadSend(id);
  await safetyGuard(actor, SEND, "safety.package.send.approve", s.package.projectId);
  if (LOCKED.includes(s.sendState)) throw conflict("This email is already queued or sent.");
  if (s.package.status !== "APPROVED") throw rule("The package is no longer the approved version (it was superseded). Prepare a new email for the current package.");
  if (s.version !== Number(input.expectedVersion)) throw conflict("The email changed. Review it again.");
  const hash = sendHash(s, s.package);
  return db.$transaction(async (tx) => {
    const u = await tx.sfyPackageSend.updateMany({ where: { id, version: s.version }, data: { approvalHash: hash, approvedById: actor.userId!, approvedAt: new Date(), version: { increment: 1 } } });
    if (!u.count) throw conflict("The email changed. Review it again.");
    await recordAudit(tx, actor, { module: "safety", action: "safety.package.send.approve", entityType: "SfyPackageSend", entityId: id, after: { hash, recipients: s.recipients, subject: s.subject, body: s.body, packageSha256: s.package.sha256 }, result: "SUCCESS" });
    return tx.sfyPackageSend.findUniqueOrThrow({ where: { id } });
  });
}

export async function sendPackage(actor: Actor, id: string, input: { expectedVersion: number; hash: string }) {
  const s = await loadSend(id);
  await safetyGuard(actor, SEND, "safety.package.send", s.package.projectId);
  const project = await assertProjectAccess(actor, s.package.projectId, "safety.package.send");
  await assertIntegrationEnabled(EMAIL_SWITCH);
  if (LOCKED.includes(s.sendState)) throw conflict(s.sendState === "UNCERTAIN" ? "The previous delivery attempt has an uncertain outcome. Confirm it (Administration → Messages) before sending again." : "This email is already queued or sent.");
  if (!s.approvalHash) throw rule("Approve the exact email before sending.");
  if (s.package.status !== "APPROVED") throw rule("The package was superseded after approval. Prepare a new email for the current package.");
  if (s.version !== Number(input.expectedVersion) || input.hash !== s.approvalHash || sendHash(s, s.package) !== s.approvalHash) throw conflict("The email changed after approval. Review and approve it again.");
  // Recipients are re-validated against the CRM at send time (contacts may have left the client company).
  const recipients = s.recipients as unknown as Recipient[];
  const current = await allowedContacts(project, recipients.map((r) => r.contactId));
  for (const r of recipients) if (current.find((c) => c.id === r.contactId)?.email !== r.email) throw conflict(`${r.name}'s email address changed in the CRM. Review and approve the email again.`);
  const pkgMeta = s.package.fileId ? await getFileMeta(s.package.fileId) : null;
  if (!pkgMeta || pkgMeta.sha256 !== s.package.sha256 || sha256Hex((await readFileBytes(pkgMeta.id)).bytes) !== s.package.sha256) throw rule("The approved package file does not match its fingerprint.");
  const attachments = [{ fileId: pkgMeta.id, filename: pkgMeta.originalName, mimeType: pkgMeta.mimeType }];
  for (const x of (s.package.items as unknown as Snapshot[]).filter((i) => !i.merged && i.fileId)) {
    const m = await getFileMeta(x.fileId!);
    if (!m || m.sha256 !== x.sha256) throw rule(`"${x.label}" no longer matches the approved package.`);
    attachments.push({ fileId: m.id, filename: m.originalName, mimeType: m.mimeType });
  }
  const message = await db.$transaction(async (tx) => {
    const u = await tx.sfyPackageSend.updateMany({ where: { id, version: s.version, sendState: { in: ["NOT_SENT", "FAILED"] } }, data: { sendState: "QUEUED", sendError: null, version: { increment: 1 } } });
    if (!u.count) throw conflict("This email changed or is already being sent.");
    const { message, created } = await queueMessage(tx, {
      idempotencyKey: `safety-package:${id}:${s.approvalHash}:${s.version}`,
      correlationId: actor.correlationId,
      channel: "EMAIL",
      automationKey: null,
      integrationKey: EMAIL_SWITCH,
      toAddress: recipients.map((r) => r.email).join(", "),
      subject: s.subject,
      body: s.body,
      attachments,
      source: { module: "safety", type: "SfyPackageSend", id },
    });
    if (!created) throw conflict("This exact email was already queued.");
    await tx.sfyPackageSend.update({ where: { id }, data: { messageId: message.id } });
    await recordAudit(tx, actor, { module: "safety", action: "safety.package.send", entityType: "SfyPackageSend", entityId: id, after: { messageId: message.id, hash: s.approvalHash, recipients, subject: s.subject, attachments: attachments.map((a) => a.fileId), packageSha256: s.package.sha256 }, result: "SUCCESS" });
    return message;
  });
  const c = await sendMessage(message.id);
  if (c) await recordPackageDelivery(c);
  return db.sfyPackageSend.findUniqueOrThrow({ where: { id } });
}

/** Mirrors the outbound message outcome onto the package email (after sending, from the worker). */
export async function recordPackageDelivery(c: MessageChange) {
  if (c.sourceType !== "SfyPackageSend" || !c.sourceId) return;
  const s = await db.sfyPackageSend.findUnique({ where: { id: c.sourceId } });
  if (!s || s.messageId !== c.id) return;
  const map: Record<string, string | undefined> = { SENT: "SENT", FAILED: "FAILED", CANCELLED: "FAILED", SUSPENDED: "FAILED", UNCERTAIN: "UNCERTAIN", QUEUED: "QUEUED" };
  const state = map[c.status];
  if (!state || state === s.sendState) return;
  await db.sfyPackageSend.update({ where: { id: s.id }, data: { sendState: state, sendError: state === "SENT" ? null : c.lastError, ...(state === "SENT" ? { sentAt: new Date() } : {}) } });
  const { systemActor } = await import("@/modules/platform/context");
  await recordAudit(db, systemActor("message-delivery"), { module: "safety", action: "safety.package.delivery", entityType: "SfyPackageSend", entityId: s.id, after: { messageId: c.id, status: c.status, error: c.lastError }, result: state === "SENT" ? "SUCCESS" : "FAILURE" });
}

/* ------------------------------------------------------------------ file access */

export async function canAccessProjectSafetyFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const item = await db.sfyProjectItem.findFirst({ where: { fileId, removedAt: null } });
  const pkg = item ? null : await db.sfyPackage.findFirst({ where: { fileId } });
  const projectId = item?.projectId ?? pkg?.projectId;
  if (!projectId) return null;
  if (isCeo(actor)) return true;
  if (!isStaffReader(actor)) return false;
  if (item?.kind === "TENDER_DOC" && !(await isSwitchOn(TENDER_SWITCH))) return false;
  return !!(await projectForSafety(actor, projectId));
}

/** Document Submissions: packages of every project the person can see, with their emails. */
export async function listPackages(actor: Actor) {
  await safetyGuard(actor, READ, "safety.package.list");
  const projects = await projectsForSafety(actor);
  const rows = await db.sfyPackage.findMany({ where: { projectId: { in: projects.map((p) => p.id) } }, orderBy: { createdAt: "desc" }, take: 300, include: { sends: { orderBy: { createdAt: "desc" } } } });
  const byId = new Map(projects.map((p) => [p.id, p]));
  return rows.map((r) => ({ ...r, project: byId.get(r.projectId)! }));
}
