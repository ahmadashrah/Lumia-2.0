import { z } from "zod";
import type { OpsDrawdownRequest, OpsDrawdownStatus, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import { sha256Hex } from "@/lib/crypto";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { getFileMeta, readFileBytes, storeFile } from "@/modules/platform/files/service";
import { messagesForSource, queueMessage, sendMessage, type MessageChange } from "@/modules/platform/messages/service";
import { assertIntegrationEnabled, isSwitchOn } from "@/modules/platform/switches/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { limitFor } from "@/modules/platform/ratelimit";
import { DRAWDOWN_AI_SWITCH, DRAWDOWN_EMAIL_PROMPT_VERSION, assertMaterialsAiEnabled, runDrawdownEmailWriter } from "@/modules/platform/providers/ai-materials";
import { visibleProjectIds } from "./access";
import { msGuard } from "./materials-access";
import { COMPANY_NAME, DATA_KEYS, colourCapacity, fillTemplate, loadTemplateForGeneration, resolveEntries, type ColourRow } from "./pdf-templates";

/**
 * Drawdown requests (Phases 4–5). Workflow: approved paint schedule → select colours → generate (or upload) the form →
 * prepare the email → choose configured supplier recipients → submit → approve the exact content → explicit send.
 * Nothing here orders paint or commits to a purchase. The AI may only suggest email wording, behind its own switch.
 */

export const SUPPLIER_EMAIL_SWITCH = "integration.ops.supplier_email";
export const STATUS_LABEL: Record<OpsDrawdownStatus, string> = {
  DRAFT: "Draft",
  PENDING_REVIEW: "Pending review",
  APPROVED: "Approved",
  SENT: "Sent",
  RECEIVED: "Received",
  SUBMITTED_TO_CLIENT: "Submitted to client",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
  REVISION_REQUIRED: "Revision required",
  CANCELLED: "Cancelled",
};
/** Manual tracking transitions after sending (never set automatically). */
const MANUAL_TRANSITIONS: Partial<Record<OpsDrawdownStatus, OpsDrawdownStatus[]>> = {
  DRAFT: ["CANCELLED"],
  PENDING_REVIEW: ["CANCELLED"],
  APPROVED: ["CANCELLED"],
  SENT: ["RECEIVED", "CANCELLED"],
  RECEIVED: ["SUBMITTED_TO_CLIENT", "CANCELLED"],
  SUBMITTED_TO_CLIENT: ["ACCEPTED", "REJECTED", "REVISION_REQUIRED"],
  REJECTED: ["REVISION_REQUIRED", "CANCELLED"],
  REVISION_REQUIRED: ["CANCELLED"],
};
export function allowedManualStatuses(s: OpsDrawdownStatus) {
  return MANUAL_TRANSITIONS[s] ?? [];
}
export const ATTACHMENT_KINDS = { PHOTO: "Photograph", SUPPLIER_CONFIRMATION: "Supplier confirmation", SAMPLE_DOC: "Sample documentation", CLIENT_APPROVAL: "Client approval", OTHER: "Other" } as const;

const MANAGE = "ops.drawdowns.manage";
const SEND = "ops.drawdowns.send";
const LOCKED_SEND_STATES = ["QUEUED", "SENT", "UNCERTAIN", "SENT_OUTSIDE"];

export interface DrawdownItem {
  itemId: string;
  reference: string | null;
  manufacturer: string | null;
  product: string | null;
  colourName: string | null;
  colourCode: string | null;
  finish: string | null;
  location: string | null;
  sampleQuantity: number | null;
  isSubstitution: boolean;
}

type Recipient = { contactId: string; name: string; email: string; supplier: string };

async function load(id: string) {
  const r = await db.opsDrawdownRequest.findUnique({ where: { id } });
  if (!r) throw notFound("Drawdown request");
  return r;
}

async function event(tx: Prisma.TransactionClient, requestId: string, actor: Actor | null, e: { kind: string; from?: OpsDrawdownStatus; to?: OpsDrawdownStatus; note?: string | null; fileId?: string | null; attachmentKind?: string | null; data?: unknown }) {
  await tx.opsDrawdownEvent.create({ data: { requestId, kind: e.kind, fromStatus: e.from ?? null, toStatus: e.to ?? null, note: e.note ?? null, fileId: e.fileId ?? null, attachmentKind: e.attachmentKind ?? null, data: (e.data ?? undefined) as Prisma.InputJsonValue | undefined, actorId: actor?.userId ?? null } });
}

/** Fingerprint of exactly what is approved: the attached PDF, recipients, subject, body and request details. */
export function drawdownHash(r: Pick<OpsDrawdownRequest, "generatedFileId" | "generatedSha256" | "recipients" | "subject" | "body" | "requiredBy" | "instructions" | "items">) {
  return sha256Hex(Buffer.from(JSON.stringify({ f: r.generatedFileId, s: r.generatedSha256, to: [...r.recipients].sort(), subj: r.subject, body: r.body, req: r.requiredBy?.toISOString().slice(0, 10) ?? null, ins: r.instructions, items: r.items })));
}

// ── Reads ──

export async function listDrawdowns(actor: Actor, f: { projectId?: string; status?: string } = {}) {
  await msGuard(actor, [MANAGE, SEND], "drawdown.list", f.projectId);
  const ids = await visibleProjectIds(actor);
  return db.opsDrawdownRequest.findMany({
    where: { ...(f.projectId ? { projectId: f.projectId } : ids === "all" ? {} : { projectId: { in: ids } }), ...(f.status ? { status: f.status as OpsDrawdownStatus } : {}) },
    include: { project: { select: { id: true, code: true, name: true } } },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
}

export async function getDrawdown(actor: Actor, id: string) {
  const r = await load(id);
  await msGuard(actor, [MANAGE, SEND], "drawdown.read", r.projectId);
  const full = await db.opsDrawdownRequest.findUniqueOrThrow({ where: { id }, include: { project: { include: { sites: true } }, events: { orderBy: { createdAt: "asc" } }, aiRuns: { orderBy: { createdAt: "desc" } } } });
  const fileIds = [full.generatedFileId, ...full.events.map((e) => e.fileId)].filter(Boolean) as string[];
  const metas = await Promise.all([...new Set(fileIds)].map((x) => getFileMeta(x)));
  const files = Object.fromEntries(metas.filter(Boolean).map((m) => [m!.id, { id: m!.id, originalName: m!.originalName, mimeType: m!.mimeType, sizeBytes: m!.sizeBytes, sha256: m!.sha256 }]));
  const users = await getUsersBasic([...new Set([full.createdById, full.approvedById, ...full.events.map((e) => e.actorId)].filter(Boolean) as string[])]);
  const approval = full.scheduleApprovalId ? await db.opsScheduleApproval.findUnique({ where: { id: full.scheduleApprovalId }, select: { id: true, approvedAt: true, supersededAt: true, supersededReason: true, hash: true } }) : null;
  const template = full.templateVersionId ? await db.opsPdfTemplateVersion.findUnique({ where: { id: full.templateVersionId }, include: { template: true } }) : null;
  const message = full.messageId ? (await messagesForSource("OpsDrawdownRequest", id)).filter((m) => m.id === full.messageId).map((m) => ({ status: m.status as string, lastError: m.lastError })) : [];
  return {
    ...full,
    items: full.items as unknown as DrawdownItem[],
    manualValues: (full.manualValues as Record<string, string> | null) ?? {},
    files,
    users: Object.fromEntries(users.map((u) => [u.id, u.name])),
    scheduleApproval: approval,
    template: template ? { id: template.id, name: template.template.name, version: template.version, kind: template.kind } : null,
    message: message[0] ?? null,
    currentHash: drawdownHash(full),
    aiEmailAvailable: await isSwitchOn(DRAWDOWN_AI_SWITCH),
    sendingAvailable: await isSwitchOn(SUPPLIER_EMAIL_SWITCH),
  };
}

/** Accepted entries of the active approval that were marked as needing a drawdown. */
export async function drawdownCandidates(actor: Actor, projectId: string) {
  await msGuard(actor, MANAGE, "drawdown.candidates", projectId);
  const schedule = await db.opsPaintSchedule.findUnique({ where: { projectId } });
  if (!schedule) return { approval: null, items: [] as DrawdownItem[] };
  const approval = await db.opsScheduleApproval.findFirst({ where: { scheduleId: schedule.id, supersededAt: null }, orderBy: { approvedAt: "desc" } });
  if (!approval) return { approval: null, items: [] as DrawdownItem[] };
  const snap = approval.snapshot as unknown as { items: (DrawdownItem & { id: string; requiresDrawdown: boolean })[] };
  return { approval, items: snap.items.filter((i) => i.requiresDrawdown).map((i) => ({ itemId: i.id, reference: i.reference, manufacturer: i.manufacturer, product: i.product, colourName: i.colourName, colourCode: i.colourCode, finish: i.finish, location: i.location, sampleQuantity: i.sampleQuantity, isSubstitution: i.isSubstitution })) };
}

// ── Create & edit ──

const detailsInput = z.object({
  requiredBy: z.union([z.coerce.date(), z.literal("")]).optional().nullable().transform((d) => (d instanceof Date && !isNaN(d.getTime()) ? d : null)),
  instructions: z.string().trim().max(2000).optional().nullable().transform((s) => s || null),
});

export async function createDrawdown(actor: Actor, projectId: string, input: { itemIds: string[]; requiredBy?: string | null; instructions?: string | null }) {
  await msGuard(actor, MANAGE, "drawdown.create", projectId);
  const d = detailsInput.parse(input);
  const { approval, items } = await drawdownCandidates(actor, projectId);
  if (!approval) throw rule("The project's paint schedule has no current approval. Approve the schedule first.");
  const chosen = items.filter((i) => input.itemIds.includes(i.itemId));
  if (!chosen.length || chosen.length !== new Set(input.itemIds).size) throw validation("Select colours from the approved schedule that are marked as needing a drawdown.");
  const year = new Date().getUTCFullYear();
  for (let attempt = 0; attempt < 5; attempt++) {
    const n = (await db.opsDrawdownRequest.count({ where: { code: { startsWith: `DD-${year}-` } } })) + 1 + attempt;
    const code = `DD-${year}-${String(n).padStart(4, "0")}`;
    try {
      return await db.$transaction(async (tx) => {
        const r = await tx.opsDrawdownRequest.create({ data: { code, projectId, scheduleApprovalId: approval.id, items: chosen as unknown as Prisma.InputJsonValue, requiredBy: d.requiredBy, instructions: d.instructions, createdById: actor.userId! } });
        await event(tx, r.id, actor, { kind: "CREATED", to: "DRAFT", data: { scheduleApprovalId: approval.id, scheduleApprovalHash: approval.hash, items: chosen } });
        await recordAudit(tx, actor, { module: "ops", action: "drawdown.create", entityType: "OpsDrawdownRequest", entityId: r.id, after: { code, projectId, scheduleApprovalId: approval.id, scheduleApprovalHash: approval.hash, items: chosen, requiredBy: d.requiredBy, instructions: d.instructions }, result: "SUCCESS" });
        return r;
      });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") continue;
      throw e;
    }
  }
  throw conflict("Could not allocate a request number. Try again.");
}

function assertEditable(r: OpsDrawdownRequest) {
  if (LOCKED_SEND_STATES.includes(r.sendState)) throw rule("This request has been sent (or its delivery is being confirmed) and can no longer be edited. Create a new request for changes.");
  if (!["DRAFT", "PENDING_REVIEW", "APPROVED"].includes(r.status)) throw rule(`A ${STATUS_LABEL[r.status].toLowerCase()} request cannot be edited.`);
}

/** Any edit returns the request to DRAFT and clears the approval (material change invalidates approval). */
async function applyEdit(actor: Actor, r: OpsDrawdownRequest, expectedVersion: number, action: string, data: Prisma.OpsDrawdownRequestUpdateInput, audit: { before?: unknown; after?: unknown }, kind: string, extra: { fileId?: string | null; note?: string | null } = {}) {
  return db.$transaction(async (tx) => {
    const wasApproved = r.status === "APPROVED" || r.status === "PENDING_REVIEW";
    const u = await tx.opsDrawdownRequest.updateMany({
      where: { id: r.id, version: expectedVersion },
      data: { ...(data as Prisma.OpsDrawdownRequestUpdateManyMutationInput), status: "DRAFT", approvalHash: null, approvedAt: null, approvedById: null, version: { increment: 1 } },
    });
    if (!u.count) throw conflict("This request was changed by someone else. Reload and try again.");
    await event(tx, r.id, actor, { kind, from: r.status, to: "DRAFT", fileId: extra.fileId, note: extra.note ?? (wasApproved ? "Approval cleared by this change." : null), data: audit.after });
    await recordAudit(tx, actor, { module: "ops", action, entityType: "OpsDrawdownRequest", entityId: r.id, before: audit.before, after: { ...(audit.after as object), approvalCleared: wasApproved }, result: "SUCCESS" });
    return tx.opsDrawdownRequest.findUniqueOrThrow({ where: { id: r.id } });
  });
}

export async function updateDrawdownDetails(actor: Actor, id: string, input: { requiredBy?: string | null; instructions?: string | null; manualValues?: Record<string, string>; expectedVersion: number }) {
  const r = await load(id);
  await msGuard(actor, MANAGE, "drawdown.update", r.projectId);
  assertEditable(r);
  const d = detailsInput.parse(input);
  const manual = Object.fromEntries(Object.entries(input.manualValues ?? (r.manualValues as Record<string, string>) ?? {}).map(([k, v]) => [k.slice(0, 120), String(v).trim().slice(0, 500)]).filter(([, v]) => v));
  const changesPdfData = d.requiredBy?.getTime() !== r.requiredBy?.getTime() || d.instructions !== r.instructions || JSON.stringify(manual) !== JSON.stringify(r.manualValues ?? {});
  return applyEdit(actor, r, input.expectedVersion, "drawdown.update", { requiredBy: d.requiredBy, instructions: d.instructions, manualValues: manual, ...(changesPdfData && r.pdfMethod === "TEMPLATE" ? { generatedFileId: null, generatedSha256: null, generatedAt: null } : {}) }, { before: { requiredBy: r.requiredBy, instructions: r.instructions, manualValues: r.manualValues }, after: { requiredBy: d.requiredBy, instructions: d.instructions, manualValues: manual, pdfCleared: changesPdfData && r.pdfMethod === "TEMPLATE" } }, "DETAILS_UPDATED");
}

// ── PDF ──

async function fillData(r: OpsDrawdownRequest & { project?: unknown }) {
  const project = await db.opsProject.findUniqueOrThrow({ where: { id: r.projectId }, include: { sites: { where: { active: true } } } });
  const [creator] = await getUsersBasic([r.createdById]);
  const manual = (r.manualValues as Record<string, string> | null) ?? {};
  const site = project.sites.find((x) => x.isPrimary) ?? (project.sites.length === 1 ? project.sites[0] : null);
  const address = site ? [site.addressLine1, site.addressLine2, site.city].filter(Boolean).join(", ") : null;
  const items = r.items as unknown as DrawdownItem[];
  const values: Partial<Record<keyof typeof DATA_KEYS, string | null>> = {
    company: COMPANY_NAME,
    projectName: project.name,
    projectAddress: address,
    projectCode: project.companyReference ?? project.code,
    requestDate: new Date().toISOString().slice(0, 10),
    requestCode: r.code,
    requestingEmployee: creator?.name ?? null,
    requestingEmployeeEmail: creator?.email ?? null,
    requiredBy: r.requiredBy ? r.requiredBy.toISOString().slice(0, 10) : null,
    instructions: r.instructions,
  };
  // Manual overrides for values the system could not determine ("data:<key>").
  for (const [k, v] of Object.entries(manual)) if (k.startsWith("data:") && v) (values as Record<string, string>)[k.slice(5)] = v;
  const colours: ColourRow[] = items.map((i, n) => {
    const row: ColourRow = { reference: i.reference, manufacturer: i.manufacturer, colourName: i.colourName, colourCode: i.colourCode, product: i.product, finish: i.finish, sampleQuantity: i.sampleQuantity, location: i.location };
    for (const key of Object.keys(row) as (keyof ColourRow)[]) {
      const o = manual[`data:colour.${n + 1}.${key}`];
      if ((row[key] === null || row[key] === undefined || row[key] === "") && o) row[key] = o;
    }
    return row;
  });
  return { values, colours, manual, project };
}

/** Questions a person must answer before the form can be generated with the given template. */
export async function generationRequirements(actor: Actor, id: string, templateVersionId: string) {
  const r = await load(id);
  await msGuard(actor, MANAGE, "drawdown.pdf.requirements", r.projectId);
  const { mapping } = await loadTemplateForGeneration(templateVersionId);
  const data = await fillData(r);
  return computeMissing(mapping, data, (r.items as unknown as DrawdownItem[]).length);
}

function computeMissing(mapping: Parameters<typeof resolveEntries>[0], data: Awaited<ReturnType<typeof fillData>>, colourCount: number) {
  const capacity = colourCapacity(mapping);
  const { resolved, missingManual } = resolveEntries(mapping, data);
  const OPTIONAL = new Set(["requiredBy", "instructions"]);
  const undetermined: { key: string; label: string }[] = [];
  for (const { entry, text } of resolved) {
    if (entry.source !== "DATA" || text) continue;
    const m = /^colour\.(\d+)\.(\w+)$/.exec(entry.key!);
    if (m && Number(m[1]) > colourCount) continue; // unused row
    if (!m && OPTIONAL.has(entry.key!)) continue;
    undetermined.push({ key: `data:${entry.key}`, label: entry.target });
  }
  return { capacity, colourCount, tooManyColours: colourCount > capacity, missingManual, undetermined };
}

export async function generateDrawdownPdf(actor: Actor, id: string, input: { templateVersionId: string; expectedVersion: number }) {
  const r = await load(id);
  await msGuard(actor, MANAGE, "drawdown.pdf.generate", r.projectId);
  assertEditable(r);
  const { version, mapping, bytes } = await loadTemplateForGeneration(input.templateVersionId);
  const data = await fillData(r);
  const items = r.items as unknown as DrawdownItem[];
  const req = computeMissing(mapping, data, items.length);
  if (req.tooManyColours) throw rule(`This form has room for ${req.capacity} colour${req.capacity === 1 ? "" : "s"}; the request has ${items.length}. Split the request or use a template with more rows.`);
  if (req.missingManual.length || req.undetermined.length) throw rule(`Enter the missing information first: ${[...req.missingManual, ...req.undetermined.map((u) => u.label)].join(", ")}.`);
  const { resolved } = resolveEntries(mapping, data);
  const pdf = await fillTemplate(bytes, version.kind, resolved);
  const stored = await storeFile(actor, { bytes: pdf, filename: `${r.code}-drawdown-request.pdf`, ownerModule: "ops" });
  return applyEdit(actor, r, input.expectedVersion, "drawdown.pdf.generate", { generatedFileId: stored.id, generatedSha256: stored.sha256, generatedAt: new Date(), templateVersionId: version.id, pdfMethod: "TEMPLATE" }, { after: { templateVersionId: version.id, templateVersion: version.version, templateSha256: version.sha256, fileId: stored.id, sha256: stored.sha256, values: resolved.map((x) => ({ field: x.entry.target, source: x.entry.source, text: x.text })) } }, "PDF_GENERATED", { fileId: stored.id });
}

/** Manual alternative (no template, or a form completed by hand): upload the completed PDF. */
export async function uploadCompletedPdf(actor: Actor, id: string, input: { file: { bytes: Buffer; filename: string }; expectedVersion: number }) {
  const r = await load(id);
  await msGuard(actor, MANAGE, "drawdown.pdf.upload", r.projectId);
  assertEditable(r);
  const stored = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "ops" });
  if (stored.mimeType !== "application/pdf") throw validation("Upload the completed request form as a PDF.");
  return applyEdit(actor, r, input.expectedVersion, "drawdown.pdf.upload", { generatedFileId: stored.id, generatedSha256: stored.sha256, generatedAt: new Date(), templateVersionId: null, pdfMethod: "UPLOAD" }, { after: { fileId: stored.id, sha256: stored.sha256, filename: stored.originalName } }, "PDF_UPLOADED", { fileId: stored.id });
}

// ── Email ──

export function defaultEmail(r: Pick<OpsDrawdownRequest, "code" | "requiredBy" | "instructions">, projectName: string, attachmentName: string, items: DrawdownItem[]) {
  const lines = items.map((i) => `- ${[i.reference, i.colourName, i.colourCode, i.manufacturer, i.product, i.finish].filter(Boolean).join(" / ")}${i.sampleQuantity ? ` — ${i.sampleQuantity} sample${i.sampleQuantity === 1 ? "" : "s"}` : ""}`);
  return {
    subject: `Drawdown request ${r.code} — ${projectName}`,
    body: [`Hello,`, ``, `Please find attached our drawdown request (${attachmentName}) for the ${projectName} project.`, ``, ...lines, ...(r.requiredBy ? [``, `Required completion date: ${r.requiredBy.toISOString().slice(0, 10)}`] : []), ...(r.instructions ? [``, r.instructions] : []), ``, `Kind regards,`, COMPANY_NAME].join("\n"),
  };
}

const emailInput = z.object({ subject: z.string().trim().min(3, "Subject is required.").max(200), body: z.string().trim().min(10, "Body is required.").max(8000), recipientContactIds: z.array(z.string()).min(1, "Choose at least one supplier representative.").max(10) });

export async function saveDrawdownEmail(actor: Actor, id: string, input: z.input<typeof emailInput> & { expectedVersion: number; preparation?: "MANUAL" | "AI" }) {
  const r = await load(id);
  await msGuard(actor, MANAGE, "drawdown.email.save", r.projectId);
  assertEditable(r);
  const d = emailInput.parse(input);
  const contacts = await db.opsSupplierContact.findMany({ where: { id: { in: d.recipientContactIds }, archivedAt: null } });
  if (contacts.length !== new Set(d.recipientContactIds).size) throw validation("Recipients must be active, configured supplier representatives.");
  const recipients: Recipient[] = contacts.map((c) => ({ contactId: c.id, name: c.name, email: c.email, supplier: c.supplier }));
  return applyEdit(actor, r, input.expectedVersion, "drawdown.email.save", { subject: d.subject, body: d.body, recipients: recipients.map((x) => x.email), emailPreparation: input.preparation === "AI" ? "AI (edited by a person)" : (r.emailPreparation ?? "MANUAL") }, { before: { subject: r.subject, body: r.body, recipients: r.recipients }, after: { subject: d.subject, body: d.body, recipients } }, "EMAIL_SAVED");
}

/** Optional AI wording from approved data only; the result is a draft for the person to edit and save. */
export async function requestDrawdownEmailDraft(actor: Actor, id: string) {
  const r = await load(id);
  await msGuard(actor, MANAGE, "drawdown.email.ai", r.projectId);
  assertEditable(r);
  await assertMaterialsAiEnabled(DRAWDOWN_AI_SWITCH);
  await limitFor("aiPerUser", actor.userId ?? "anon");
  await limitFor("aiCompany", "all");
  const project = await db.opsProject.findUniqueOrThrow({ where: { id: r.projectId }, include: { sites: { where: { active: true } } } });
  const meta = r.generatedFileId ? await getFileMeta(r.generatedFileId) : null;
  const input = {
    company: COMPANY_NAME,
    projectName: project.name,
    projectAddress: (() => {
      const st = project.sites.find((x) => x.isPrimary) ?? (project.sites.length === 1 ? project.sites[0] : null);
      return st ? [st.addressLine1, st.addressLine2, st.city].filter(Boolean).join(", ") : null;
    })(),
    requestCode: r.code,
    supplier: "the supplier",
    attachmentName: meta?.originalName ?? `${r.code}-drawdown-request.pdf`,
    requiredBy: r.requiredBy?.toISOString().slice(0, 10) ?? null,
    instructions: r.instructions,
    colours: (r.items as unknown as DrawdownItem[]).map((i) => ({ reference: i.reference, manufacturer: i.manufacturer, product: i.product, colourName: i.colourName, colourCode: i.colourCode, finish: i.finish, sampleQuantity: i.sampleQuantity })),
  };
  const result = await runDrawdownEmailWriter(input);
  const run = await db.$transaction(async (tx) => {
    const run = await tx.opsDrawdownAiRun.create({ data: { requestId: id, requestedById: actor.userId!, promptVersion: DRAWDOWN_EMAIL_PROMPT_VERSION, provider: result.providerKind, model: result.model, status: result.status, input: input as unknown as Prisma.InputJsonValue, output: (result.status === "SUCCEEDED" ? result.output : (result.raw ?? undefined)) as Prisma.InputJsonValue | undefined, error: result.status === "SUCCEEDED" ? null : result.error, usage: (result.usage ?? undefined) as Prisma.InputJsonValue | undefined } });
    await event(tx, id, actor, { kind: "AI_EMAIL_DRAFT", note: result.status === "SUCCEEDED" ? "AI wording drafted (not saved until a person saves the email)." : result.error, data: { runId: run.id, status: run.status } });
    await recordAudit(tx, actor, { module: "ops", action: "drawdown.email.ai", entityType: "OpsDrawdownAiRun", entityId: run.id, after: { requestId: id, provider: run.provider, model: run.model, promptVersion: run.promptVersion, status: run.status }, reason: result.status === "SUCCEEDED" ? undefined : result.error, result: result.status === "SUCCEEDED" ? "SUCCESS" : "FAILURE" });
    return run;
  });
  return { run, draft: result.status === "SUCCEEDED" ? result.output : null, error: result.status === "SUCCEEDED" ? null : result.error };
}

// ── Review, approval, sending ──

export async function submitDrawdownForReview(actor: Actor, id: string, expectedVersion: number) {
  const r = await load(id);
  await msGuard(actor, MANAGE, "drawdown.submit", r.projectId);
  if (r.status !== "DRAFT") throw rule("Only a draft can be submitted for review.");
  const missing = [!r.generatedFileId && "the completed PDF", !r.recipients.length && "supplier recipients", !r.subject && "the email subject", !r.body && "the email body"].filter(Boolean);
  if (missing.length) throw rule(`Before review, add ${missing.join(", ")}.`);
  return db.$transaction(async (tx) => {
    const u = await tx.opsDrawdownRequest.updateMany({ where: { id, version: expectedVersion, status: "DRAFT" }, data: { status: "PENDING_REVIEW", version: { increment: 1 } } });
    if (!u.count) throw conflict("This request was changed by someone else. Reload and try again.");
    await event(tx, id, actor, { kind: "STATUS", from: "DRAFT", to: "PENDING_REVIEW" });
    await recordAudit(tx, actor, { module: "ops", action: "drawdown.submit", entityType: "OpsDrawdownRequest", entityId: id, after: { status: "PENDING_REVIEW", hash: drawdownHash(r) }, result: "SUCCESS" });
    return tx.opsDrawdownRequest.findUniqueOrThrow({ where: { id } });
  });
}

async function assertScheduleApprovalCurrent(r: OpsDrawdownRequest) {
  if (!r.scheduleApprovalId) return;
  const a = await db.opsScheduleApproval.findUnique({ where: { id: r.scheduleApprovalId } });
  if (!a || a.supersededAt) throw rule(`The paint schedule approval this request was based on is no longer current (${a?.supersededReason ?? "superseded"}). Create a new request from the re-approved schedule.`);
}

export async function approveDrawdown(actor: Actor, id: string, input: { expectedVersion: number; hash: string }) {
  const r = await load(id);
  await msGuard(actor, SEND, "drawdown.approve", r.projectId);
  if (r.status !== "PENDING_REVIEW") throw rule("Only a request pending review can be approved.");
  await assertScheduleApprovalCurrent(r);
  const hash = drawdownHash(r);
  if (r.version !== Number(input.expectedVersion) || input.hash !== hash) throw conflict("The request changed since you opened it. Review the current PDF, recipients and email before approving.");
  if (!r.generatedFileId || !(await getFileMeta(r.generatedFileId))) throw rule("The completed PDF is missing.");
  return db.$transaction(async (tx) => {
    const u = await tx.opsDrawdownRequest.updateMany({ where: { id, version: r.version, status: "PENDING_REVIEW" }, data: { status: "APPROVED", approvalHash: hash, approvedAt: new Date(), approvedById: actor.userId, version: { increment: 1 } } });
    if (!u.count) throw conflict("This request changed meanwhile.");
    await event(tx, id, actor, { kind: "APPROVED", from: "PENDING_REVIEW", to: "APPROVED", data: { hash, recipients: r.recipients, subject: r.subject, fileId: r.generatedFileId, sha256: r.generatedSha256 } });
    await recordAudit(tx, actor, { module: "ops", action: "drawdown.approve", entityType: "OpsDrawdownRequest", entityId: id, after: { hash, recipients: r.recipients, subject: r.subject, body: r.body, fileId: r.generatedFileId, sha256: r.generatedSha256 }, result: "SUCCESS" });
    return tx.opsDrawdownRequest.findUniqueOrThrow({ where: { id } });
  });
}

/** Explicit send of the approved request through the company email provider. Never resends an uncertain delivery. */
export async function sendDrawdown(actor: Actor, id: string, input: { expectedVersion: number; hash: string }) {
  const r = await load(id);
  await msGuard(actor, SEND, "drawdown.send", r.projectId);
  await assertIntegrationEnabled(SUPPLIER_EMAIL_SWITCH);
  if (LOCKED_SEND_STATES.includes(r.sendState)) throw conflict(r.sendState === "UNCERTAIN" ? "The previous delivery attempt has an uncertain outcome. It must be confirmed (Administration → Messages) before anything is sent again." : r.sendState === "QUEUED" ? "This request is already queued for sending." : "This request has already been sent.");
  if (r.status !== "APPROVED" || !r.approvalHash) throw rule("Approve the exact request before sending.");
  await assertScheduleApprovalCurrent(r);
  if (r.version !== Number(input.expectedVersion) || input.hash !== r.approvalHash || drawdownHash(r) !== r.approvalHash) throw conflict("The request changed after approval. Review and approve it again.");
  const meta = r.generatedFileId ? await getFileMeta(r.generatedFileId) : null;
  if (!meta || meta.sha256 !== r.generatedSha256) throw rule("The approved PDF is no longer available or does not match. Regenerate and approve again.");
  // Confirm the stored bytes are still the approved ones before attaching.
  if (sha256Hex((await readFileBytes(meta.id)).bytes) !== r.generatedSha256) throw rule("The approved PDF does not match its stored fingerprint.");
  const message = await db.$transaction(async (tx) => {
    const attempts = await tx.opsDrawdownEvent.count({ where: { requestId: id, kind: "SEND_REQUESTED" } });
    const u = await tx.opsDrawdownRequest.updateMany({ where: { id, version: r.version, status: "APPROVED", sendState: { in: ["NOT_SENT", "FAILED"] } }, data: { sendState: "QUEUED", sendError: null, version: { increment: 1 } } });
    if (!u.count) throw conflict("This request changed or is already being sent.");
    const { message, created } = await queueMessage(tx, {
      idempotencyKey: `drawdown:${id}:${r.approvalHash}:${attempts}`,
      correlationId: actor.correlationId,
      channel: "EMAIL",
      automationKey: null,
      integrationKey: SUPPLIER_EMAIL_SWITCH,
      toAddress: r.recipients.join(", "),
      subject: r.subject,
      body: r.body!,
      attachments: [{ fileId: meta.id, filename: meta.originalName, mimeType: meta.mimeType }],
      source: { module: "ops", type: "OpsDrawdownRequest", id },
    });
    if (!created) throw conflict("This exact request was already queued.");
    await tx.opsDrawdownRequest.update({ where: { id }, data: { messageId: message.id } });
    await event(tx, id, actor, { kind: "SEND_REQUESTED", data: { messageId: message.id, recipients: r.recipients, hash: r.approvalHash, fileId: meta.id, sha256: meta.sha256 } });
    await recordAudit(tx, actor, { module: "ops", action: "drawdown.send", entityType: "OpsDrawdownRequest", entityId: id, after: { messageId: message.id, hash: r.approvalHash, recipients: r.recipients, subject: r.subject, body: r.body, fileId: meta.id, sha256: meta.sha256 }, result: "SUCCESS" });
    return message;
  });
  const c = await sendMessage(message.id);
  if (c) await recordDrawdownDelivery(c);
  return db.opsDrawdownRequest.findUniqueOrThrow({ where: { id } });
}

/** Mirrors the outbound message outcome (after sending, from the worker and after reconciliation). */
export async function recordDrawdownDelivery(c: MessageChange) {
  if (c.sourceType !== "OpsDrawdownRequest" || !c.sourceId) return;
  const r = await db.opsDrawdownRequest.findUnique({ where: { id: c.sourceId } });
  if (!r || r.messageId !== c.id) return;
  const map: Record<string, "SENT" | "FAILED" | "UNCERTAIN" | "QUEUED" | undefined> = { SENT: "SENT", FAILED: "FAILED", CANCELLED: "FAILED", SUSPENDED: "FAILED", UNCERTAIN: "UNCERTAIN", QUEUED: "QUEUED" };
  const state = map[c.status];
  if (!state || state === r.sendState) return;
  await db.$transaction(async (tx) => {
    await tx.opsDrawdownRequest.update({
      where: { id: r.id },
      data: { sendState: state, sendError: state === "SENT" ? null : c.status === "QUEUED" ? (c.lastError ? `Will retry: ${c.lastError}` : null) : c.lastError, ...(state === "SENT" ? { status: "SENT", sentAt: new Date() } : {}) },
    });
    await event(tx, r.id, null, { kind: "DELIVERY", ...(state === "SENT" ? { from: r.status, to: "SENT" as const } : {}), note: c.lastError, data: { messageId: c.id, messageStatus: c.status, providerMessageId: c.providerMessageId } });
  });
  const { systemActor } = await import("@/modules/platform/context");
  await recordAudit(db, systemActor("message-delivery"), { module: "ops", action: "drawdown.delivery", entityType: "OpsDrawdownRequest", entityId: r.id, after: { messageId: c.id, status: c.status, error: c.lastError }, result: state === "SENT" ? "SUCCESS" : "FAILURE" });
}

/** When the email went out another way (e.g. supplier email switched off): record it, with a note. */
export async function markDrawdownSentOutside(actor: Actor, id: string, input: { note: string; expectedVersion: number }) {
  const r = await load(id);
  await msGuard(actor, SEND, "drawdown.sent_outside", r.projectId);
  if (r.status !== "APPROVED") throw rule("Only an approved request can be recorded as sent.");
  if (LOCKED_SEND_STATES.includes(r.sendState)) throw conflict("This request already has a delivery in progress or recorded.");
  const note = input.note?.trim();
  if (!note || note.length < 5) throw validation("Say how and to whom it was sent.");
  return db.$transaction(async (tx) => {
    const u = await tx.opsDrawdownRequest.updateMany({ where: { id, version: Number(input.expectedVersion), status: "APPROVED" }, data: { status: "SENT", sendState: "SENT_OUTSIDE", sentAt: new Date(), version: { increment: 1 } } });
    if (!u.count) throw conflict("This request changed meanwhile.");
    await event(tx, id, actor, { kind: "SENT_OUTSIDE", from: "APPROVED", to: "SENT", note });
    await recordAudit(tx, actor, { module: "ops", action: "drawdown.sent_outside", entityType: "OpsDrawdownRequest", entityId: id, reason: note, result: "SUCCESS" });
    return tx.opsDrawdownRequest.findUniqueOrThrow({ where: { id } });
  });
}

// ── Manual tracking ──

export async function setDrawdownStatus(actor: Actor, id: string, input: { to: OpsDrawdownStatus; note?: string; expectedVersion: number }) {
  const r = await load(id);
  await msGuard(actor, MANAGE, "drawdown.status", r.projectId);
  const allowed = allowedManualStatuses(r.status);
  if (!allowed.includes(input.to)) throw rule(`A ${STATUS_LABEL[r.status].toLowerCase()} request cannot be set to ${STATUS_LABEL[input.to] ?? input.to}.`);
  if (input.to === "CANCELLED" && ["QUEUED", "UNCERTAIN"].includes(r.sendState)) throw rule("A delivery is in progress or uncertain. Confirm it before cancelling.");
  const note = input.note?.trim() || null;
  if (["CANCELLED", "REJECTED", "REVISION_REQUIRED"].includes(input.to) && !note) throw validation("A note is required for this status.");
  return db.$transaction(async (tx) => {
    const u = await tx.opsDrawdownRequest.updateMany({ where: { id, version: Number(input.expectedVersion), status: r.status }, data: { status: input.to, version: { increment: 1 }, ...(input.to === "CANCELLED" ? { approvalHash: null } : {}) } });
    if (!u.count) throw conflict("This request was changed by someone else. Reload and try again.");
    await event(tx, id, actor, { kind: "STATUS", from: r.status, to: input.to, note });
    await recordAudit(tx, actor, { module: "ops", action: "drawdown.status", entityType: "OpsDrawdownRequest", entityId: id, before: { status: r.status }, after: { status: input.to }, reason: note ?? undefined, result: "SUCCESS" });
    return tx.opsDrawdownRequest.findUniqueOrThrow({ where: { id } });
  });
}

export async function addDrawdownAttachment(actor: Actor, id: string, input: { kind: string; note?: string; file: { bytes: Buffer; filename: string } }) {
  const r = await load(id);
  await msGuard(actor, MANAGE, "drawdown.attachment", r.projectId);
  const kind = z.enum(Object.keys(ATTACHMENT_KINDS) as [keyof typeof ATTACHMENT_KINDS]).parse(input.kind);
  const stored = await storeFile(actor, { bytes: input.file.bytes, filename: input.file.filename, ownerModule: "ops" });
  return db.$transaction(async (tx) => {
    await event(tx, id, actor, { kind: "ATTACHMENT", fileId: stored.id, attachmentKind: kind, note: input.note?.trim().slice(0, 1000) || null, data: { filename: stored.originalName, sha256: stored.sha256 } });
    await recordAudit(tx, actor, { module: "ops", action: "drawdown.attachment", entityType: "OpsDrawdownRequest", entityId: id, after: { kind, fileId: stored.id, sha256: stored.sha256, filename: stored.originalName }, result: "SUCCESS" });
  });
}

export async function addDrawdownNote(actor: Actor, id: string, note: string) {
  const r = await load(id);
  await msGuard(actor, MANAGE, "drawdown.note", r.projectId);
  const text = note?.trim();
  if (!text) throw validation("Write a note.");
  await db.$transaction(async (tx) => {
    await event(tx, id, actor, { kind: "NOTE", note: text.slice(0, 2000) });
    await recordAudit(tx, actor, { module: "ops", action: "drawdown.note", entityType: "OpsDrawdownRequest", entityId: id, after: { note: text.slice(0, 2000) }, result: "SUCCESS" });
  });
}

/** File-access resolver part for drawdown PDFs and tracking uploads. null = not a drawdown file. */
export async function canAccessDrawdownFile(actor: Actor, fileId: string, can: (p: string) => boolean, hasProjectAccess: (p: string) => Promise<boolean>): Promise<boolean | null> {
  const [req, ev] = await Promise.all([db.opsDrawdownRequest.findFirst({ where: { generatedFileId: fileId }, select: { projectId: true } }), db.opsDrawdownEvent.findFirst({ where: { fileId }, include: { request: { select: { projectId: true } } } })]);
  const projectId = req?.projectId ?? ev?.request.projectId;
  if (!projectId) return null;
  if (!can(MANAGE) && !can(SEND)) return false;
  return hasProjectAccess(projectId);
}
