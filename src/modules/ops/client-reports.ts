import { createHash } from "node:crypto";
import { z } from "zod";
import type { OpsClientReport, OpsClientReportStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, notFound, rule, validation } from "@/lib/errors";
import { parseDateOnly, toDateOnlyString } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { can, recordDenied } from "@/modules/platform/permissions/check";
import { forbidden } from "@/lib/errors";
import { isSwitchOn } from "@/modules/platform/switches/service";
import { getUsersBasic } from "@/modules/platform/users/service";
import { getFileMeta } from "@/modules/platform/files/service";
import { queueMessage, sendMessage, type MessageChange } from "@/modules/platform/messages/service";
import { runClientReportWriter, assertReportWriterEnabled, aiProviderView, REPORT_WRITER_PROMPT_VERSION, REPORT_WRITER_SWITCH, type ReportWriterInput } from "@/modules/platform/providers/ai";
import { opsGuard } from "./access";
import { limitFor } from "@/modules/platform/ratelimit";
import { projectClientInfo } from "./contacts";

/**
 * Client daily reports (spec §4). A manager/CEO selects employee report text and client-approved photos; the email is
 * prepared manually, or drafted by the restricted AI writer when its switch is ON. Nothing is sent until a person with
 * "Approve & send" approves the exact subject, body, recipients and attachments; any change clears that approval.
 */

const PREPARE = "ops.client_reports.prepare";
const SEND = "ops.client_reports.send";
/** AI drafting needs its own permission on top of PREPARE (PERMISSIONS.md; deny by default). */
const AI_USE = "ops.ai.use";

async function requireAiPermission(actor: Actor, action: string, entityId?: string) {
  if (can(actor, AI_USE)) return;
  await recordDenied(actor, { module: "ops", action, entityType: "OpsClientReport", entityId, reason: `missing ${AI_USE}` });
  throw forbidden("You do not have permission to use the AI report writer. Prepare the email manually.");
}
export const SECTIONS = { workCompleted: "Work completed", workRemaining: "Work remaining", problems: "Problems / issues", notes: "Notes" } as const;
type SectionKey = keyof typeof SECTIONS;
const MAX_SOURCE_CHARS = 30_000;

export interface SourceItem { reportId: string; revision: number; authorName: string; language: string; section: SectionKey; text: string }
export interface Recipient { contactId: string; name: string; email: string }
export interface Clarification { source: "AI" | "CHECK" | "SYSTEM"; text: string }

// ─────────────── Sources available for a project day ───────────────

async function photosFor(projectId: string) {
  const photos = await db.opsPhoto.findMany({ where: { projectId, approvedForClient: true }, orderBy: { uploadedAt: "desc" }, take: 60 });
  const metas = await Promise.all(photos.map((p) => getFileMeta(p.fileId)));
  return photos.map((p, i) => ({ ...p, file: metas[i] })).filter((p) => p.file && (p.file.scanStatus === "CLEAN" || p.file.scanStatus === "UNSCANNED"));
}

/** Client PMs/superintendents of the project with an email address (the only permitted recipients — DECISIONS D-52). */
async function recipientOptions(actor: Actor, projectId: string): Promise<{ available: boolean; options: Recipient[] }> {
  const info = await projectClientInfo(actor, projectId);
  if (!info.available) return { available: false, options: [] };
  const seen = new Set<string>();
  const options: Recipient[] = [];
  for (const l of info.links) {
    const c = l.contact;
    if (!c || !c.email || c.status !== "ACTIVE" || seen.has(c.id)) continue;
    seen.add(c.id);
    options.push({ contactId: c.id, name: c.name, email: c.email });
  }
  return { available: true, options };
}

export async function aiStatus(actor?: Actor) {
  const [on, shutdown, ops, provider] = await Promise.all([isSwitchOn(REPORT_WRITER_SWITCH), isSwitchOn("global.automation_shutdown"), isSwitchOn("module.ops"), aiProviderView()]);
  const reason = !on ? "The AI report writer is switched off." : shutdown ? "Emergency shutdown is active." : !ops ? "Operations is off." : !provider ? "No AI provider is configured." : actor && !can(actor, AI_USE) ? "You do not have the “Use AI report writer” permission." : null;
  return { available: reason === null, reason, provider };
}

export async function clientReportSources(actor: Actor, projectId: string, date: string) {
  await opsGuard(actor, PREPARE, "client_report.sources", projectId);
  const day = parseDateOnly(date);
  const project = await db.opsProject.findUnique({ where: { id: projectId }, include: { sites: { where: { isPrimary: true } } } });
  if (!project) throw notFound("Project");
  const reports = await db.opsReport.findMany({ where: { projectId, reportDate: day }, include: { revisions: { orderBy: { revision: "desc" }, take: 1 } }, orderBy: { submittedAt: "asc" } });
  const authors = await getUsersBasic([...new Set(reports.map((r) => r.authorId))]);
  const [photos, recipients, ai] = await Promise.all([photosFor(projectId), recipientOptions(actor, projectId), aiStatus(actor)]);
  return {
    project: { id: project.id, name: project.name, code: project.code, companyReference: project.companyReference },
    date: toDateOnlyString(day)!,
    reports: reports.map((r) => {
      const cur = r.revisions[0];
      const t = cur ?? r;
      return {
        id: r.id, revision: cur?.revision ?? r.currentRevision, language: t.language, authorName: authors.find((a) => a.id === r.authorId)?.name ?? "Unknown",
        sections: (Object.keys(SECTIONS) as SectionKey[]).map((k) => ({ key: k, label: SECTIONS[k], text: (t[k] ?? "").trim() })).filter((s) => s.text),
      };
    }),
    photos,
    recipients,
    ai,
  };
}

// ─────────────── Create (manual or AI) ───────────────

const createInput = z.object({
  projectId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** "reportId:section" */
  selections: z.array(z.string().regex(/^[a-z0-9]+:(workCompleted|workRemaining|problems|notes)$/)).min(1, "Select at least one report section."),
  photoIds: z.array(z.string()).max(20).default([]),
  mode: z.enum(["MANUAL", "AI"]),
});

function manualDraft(projectName: string, date: string, items: SourceItem[]) {
  const body = `Hello,\n\nPlease find below the site progress update for ${date}.\n\n${items.map((i) => `${SECTIONS[i.section]} (${i.authorName}):\n${i.text}`).join("\n\n")}\n\nKind regards,`;
  return { subject: `Daily report — ${projectName} — ${date}`, body };
}

export function approvalHash(r: Pick<OpsClientReport, "subject" | "body" | "photoIds"> & { recipients: unknown }) {
  const recipients = ((r.recipients as Recipient[]) ?? []).map((x) => x.email.toLowerCase()).sort();
  return createHash("sha256").update(JSON.stringify({ s: r.subject, b: r.body, r: recipients, a: [...r.photoIds].sort() })).digest("hex");
}

/**
 * Conventional fact check (no AI): every number in the selected original text must still appear in the draft, and the
 * draft must not contain links, email addresses or phone numbers that are absent from the original.
 */
export function factCheck(sourceTexts: string[], draft: string): Clarification[] {
  const norm = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  const src = norm(sourceTexts.join("\n"));
  const out = norm(draft);
  const nums = (s: string) => new Set((s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", ".")));
  const draftNums = nums(out);
  const issues: Clarification[] = [];
  for (const n of nums(src)) if (!draftNums.has(n)) issues.push({ source: "CHECK", text: `“${n}” appears in the original report but not in the draft.` });
  const extras = (s: string) => new Set((s.match(/https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+\.[\w.-]+|\+?\d[\d\s().-]{8,}\d/gi) ?? []).map((x) => (/[@/]|^www\./i.test(x) ? x.toLowerCase().replace(/[.,;:)]+$/, "") : x.replace(/\D/g, ""))));
  const srcExtras = extras(src);
  for (const x of extras(out)) if (!srcExtras.has(x)) issues.push({ source: "CHECK", text: `The draft contains “${x}”, which is not in the original report.` });
  return issues;
}

async function loadSelections(projectId: string, date: Date, selections: string[]): Promise<SourceItem[]> {
  const ids = [...new Set(selections.map((s) => s.split(":")[0]))];
  const reports = await db.opsReport.findMany({ where: { id: { in: ids } }, include: { revisions: { orderBy: { revision: "desc" }, take: 1 } } });
  if (reports.length !== ids.length || reports.some((r) => r.projectId !== projectId || r.reportDate.getTime() !== date.getTime())) throw validation("Select reports of this project and date only.");
  const authors = await getUsersBasic(reports.map((r) => r.authorId));
  const items: SourceItem[] = [];
  for (const sel of selections) {
    const [id, section] = sel.split(":") as [string, SectionKey];
    const r = reports.find((x) => x.id === id)!;
    const t = r.revisions[0] ?? r;
    const text = (t[section] ?? "").trim();
    if (!text) continue;
    items.push({ reportId: r.id, revision: r.revisions[0]?.revision ?? r.currentRevision, authorName: authors.find((a) => a.id === r.authorId)?.name ?? "Unknown", language: t.language, section, text });
  }
  if (!items.length) throw validation("The selected sections are empty.");
  if (items.reduce((a, i) => a + i.text.length, 0) > MAX_SOURCE_CHARS) throw validation("Too much text selected; select fewer sections.");
  return items;
}

async function validPhotoIds(projectId: string, photoIds: string[]) {
  if (!photoIds.length) return [];
  const ok = await photosFor(projectId);
  const set = new Set(ok.map((p) => p.id));
  if (photoIds.some((id) => !set.has(id))) throw validation("Only client-approved photos of this project can be attached.");
  return [...new Set(photoIds)];
}

export async function createClientReport(actor: Actor, input: z.input<typeof createInput>) {
  const d = createInput.parse(input);
  await opsGuard(actor, PREPARE, "client_report.create", d.projectId);
  const day = parseDateOnly(d.date);
  const project = await db.opsProject.findUnique({ where: { id: d.projectId } });
  if (!project) throw notFound("Project");
  const items = await loadSelections(d.projectId, day, d.selections);
  const photoIds = await validPhotoIds(d.projectId, d.photoIds);
  const recipients = (await recipientOptions(actor, d.projectId)).options;
  if (d.mode === "AI") {
    // Check the AI permission and gate before anything is stored, so an unavailable writer leaves no orphan draft.
    await requireAiPermission(actor, "client_report.ai");
    await assertReportWriterEnabled();
    if (!(await aiProviderView())) throw rule("No AI provider is active. The CEO configures one in Administration → Providers; until then prepare the email manually.");
  }
  const draft = manualDraft(project.name, d.date, items);
  const report = await db.$transaction(async (tx) => {
    const r = await tx.opsClientReport.create({
      data: { projectId: d.projectId, reportDate: day, preparation: "MANUAL", sourceSnapshot: items as object, subject: draft.subject, body: draft.body, recipients: recipients as object, photoIds, createdById: actor.userId ?? actor.name },
    });
    await recordAudit(tx, actor, { module: "ops", action: "client_report.create", entityType: "OpsClientReport", entityId: r.id, after: { projectId: d.projectId, date: d.date, sources: items.map((i) => `${i.reportId}:${i.section}@r${i.revision}`), photoIds, mode: d.mode }, result: "SUCCESS" });
    return r;
  });
  // The draft exists from here on: an AI failure is reported, not thrown, and the manual draft stays usable.
  let aiError: string | null = null;
  if (d.mode === "AI") {
    try {
      const res = await draftWithAi(actor, report.id);
      aiError = res.error;
    } catch (e) {
      aiError = (e as Error).message;
    }
  }
  return { ...(await db.opsClientReport.findUniqueOrThrow({ where: { id: report.id } })), aiError };
}

/** Runs the restricted AI writer on the stored source snapshot. Only for drafts; the result stays a draft. */
export async function draftWithAi(actor: Actor, id: string) {
  const r = await db.opsClientReport.findUnique({ where: { id }, include: { project: { include: { sites: { where: { isPrimary: true } } } } } });
  if (!r) throw notFound("Client report");
  await opsGuard(actor, PREPARE, "client_report.ai", r.projectId);
  await requireAiPermission(actor, "client_report.ai", id);
  if (r.status !== "DRAFT") throw rule("Only drafts can be rewritten. Edit the report to return it to draft first.");
  const items = r.sourceSnapshot as unknown as SourceItem[];
  const input: ReportWriterInput = {
    projectName: r.project.name, siteName: r.project.sites[0]?.name ?? null, reportDate: toDateOnlyString(r.reportDate)!,
    sections: items.map((i) => ({ label: `${SECTIONS[i.section]} — ${i.authorName}`, language: i.language, text: i.text })),
  };
  // Cost and abuse control before any provider call (DECISIONS D-58).
  await limitFor("aiPerUser", actor.userId ?? actor.name);
  await limitFor("aiCompany", "all");
  let result;
  try {
    result = await runClientReportWriter(input);
  } catch (e) {
    await recordAudit(db, actor, { module: "ops", action: "client_report.ai", entityType: "OpsClientReport", entityId: id, reason: (e as Error).message, result: "FAILURE" });
    throw e;
  }
  return db.$transaction(async (tx) => {
    const run = await tx.opsClientReportAiRun.create({
      data: {
        clientReportId: id, promptVersion: REPORT_WRITER_PROMPT_VERSION, providerKind: result.providerKind, model: result.model, input: result.request as object,
        output: (result.raw ?? undefined) as object | undefined, status: result.status, error: result.status === "SUCCEEDED" ? null : result.error, usage: (result.usage ?? undefined) as object | undefined, requestedById: actor.userId ?? actor.name,
      },
    });
    if (result.status !== "SUCCEEDED") {
      await recordAudit(tx, actor, { module: "ops", action: "client_report.ai", entityType: "OpsClientReport", entityId: id, after: { runId: run.id, status: result.status, promptVersion: REPORT_WRITER_PROMPT_VERSION }, reason: result.error, result: "FAILURE" });
      return { run, applied: false as const, error: result.error };
    }
    const checks = factCheck(items.map((i) => i.text), `${result.draft.subject}\n${result.draft.body}`);
    const clarifications: Clarification[] = [...result.draft.clarifications.map((t) => ({ source: "AI" as const, text: t })), ...checks];
    const u = await tx.opsClientReport.updateMany({
      where: { id, version: r.version, status: "DRAFT" },
      data: { subject: result.draft.subject, body: result.draft.body, clarifications: clarifications as object, preparation: "AI", approvedAt: null, approvedById: null, approvalHash: null, version: { increment: 1 } },
    });
    if (!u.count) throw conflict("The report changed while the AI was writing. Run it again.");
    await recordAudit(tx, actor, { module: "ops", action: "client_report.ai", entityType: "OpsClientReport", entityId: id, after: { runId: run.id, status: "SUCCEEDED", promptVersion: REPORT_WRITER_PROMPT_VERSION, model: result.model, provider: result.providerKind, clarifications: clarifications.length }, result: "SUCCESS" });
    return { run, applied: true as const, error: null };
  });
}

// ─────────────── Edit, approve, send ───────────────

const editInput = z.object({
  subject: z.string().trim().min(3, "Enter a subject").max(200),
  body: z.string().trim().min(10, "Enter the email text").max(15000),
  recipientContactIds: z.array(z.string()).max(20),
  photoIds: z.array(z.string()).max(20),
});

const EDITABLE: OpsClientReportStatus[] = ["DRAFT", "APPROVED", "FAILED"];

/** Any change returns the report to DRAFT and clears the approval (spec: "Any modification invalidates approval"). */
export async function updateClientReport(actor: Actor, id: string, expectedVersion: number, input: z.input<typeof editInput>) {
  const r = await db.opsClientReport.findUnique({ where: { id } });
  if (!r) throw notFound("Client report");
  await opsGuard(actor, PREPARE, "client_report.update", r.projectId);
  const d = editInput.parse(input);
  if (!EDITABLE.includes(r.status)) throw rule(`A ${r.status.toLowerCase()} report cannot be edited.`);
  const opts = await recipientOptions(actor, r.projectId);
  if (!opts.available) throw rule("Client contacts are unavailable (CRM or the OPS ↔ CRM integration is off).");
  const recipients = d.recipientContactIds.map((cid) => {
    const o = opts.options.find((x) => x.contactId === cid);
    if (!o) throw validation("Recipients must be client contacts of this project with an email address.", { recipients: "Invalid recipient" });
    return o;
  });
  const photoIds = await validPhotoIds(r.projectId, d.photoIds);
  const changed = r.subject !== d.subject || r.body !== d.body || approvalHash(r) !== approvalHash({ subject: d.subject, body: d.body, photoIds, recipients });
  return db.$transaction(async (tx) => {
    const u = await tx.opsClientReport.updateMany({
      where: { id, version: expectedVersion },
      data: { subject: d.subject, body: d.body, recipients: recipients as object, photoIds, ...(changed ? { status: "DRAFT", approvedAt: null, approvedById: null, approvalHash: null, sendError: null } : {}), version: { increment: 1 } },
    });
    if (!u.count) throw conflict("This report was changed by someone else. Reload and try again.");
    await recordAudit(tx, actor, {
      module: "ops", action: "client_report.update", entityType: "OpsClientReport", entityId: id,
      before: { subject: r.subject, body: r.body, recipients: r.recipients, photoIds: r.photoIds, status: r.status },
      after: { subject: d.subject, body: d.body, recipients, photoIds, approvalCleared: changed && r.status === "APPROVED" }, result: "SUCCESS",
    });
    return tx.opsClientReport.findUniqueOrThrow({ where: { id } });
  });
}

export async function approveClientReport(actor: Actor, id: string, expectedVersion: number) {
  const r = await db.opsClientReport.findUnique({ where: { id } });
  if (!r) throw notFound("Client report");
  await opsGuard(actor, SEND, "client_report.approve", r.projectId);
  if (r.status !== "DRAFT") throw rule("Only a draft can be approved.");
  if (r.version !== expectedVersion) throw conflict("The report changed since you opened it. Review the current version before approving.");
  if (!(r.recipients as unknown as Recipient[]).length) throw validation("Choose at least one recipient.", { recipients: "Required" });
  const hash = approvalHash(r);
  return db.$transaction(async (tx) => {
    const u = await tx.opsClientReport.updateMany({ where: { id, version: expectedVersion, status: "DRAFT" }, data: { status: "APPROVED", approvedAt: new Date(), approvedById: actor.userId, approvalHash: hash, version: { increment: 1 } } });
    if (!u.count) throw conflict("The report changed since you opened it.");
    await recordAudit(tx, actor, { module: "ops", action: "client_report.approve", entityType: "OpsClientReport", entityId: id, after: { approvalHash: hash, subject: r.subject, recipients: r.recipients, photoIds: r.photoIds }, result: "SUCCESS" });
    return tx.opsClientReport.findUniqueOrThrow({ where: { id } });
  });
}

/** Explicit sending of the approved email. The approval hash shown to the user must match the stored content. */
export async function sendClientReport(actor: Actor, id: string, expectedVersion: number, confirmedHash: string) {
  const r = await db.opsClientReport.findUnique({ where: { id }, include: { project: true } });
  if (!r) throw notFound("Client report");
  await opsGuard(actor, SEND, "client_report.send", r.projectId);
  if (r.status !== "APPROVED" || !r.approvalHash) throw rule("Approve the exact email before sending.");
  if (r.version !== expectedVersion || confirmedHash !== r.approvalHash || approvalHash(r) !== r.approvalHash) throw conflict("The email changed after approval. Review and approve it again.");
  const recipients = r.recipients as unknown as Recipient[];
  const photos = r.photoIds.length ? await db.opsPhoto.findMany({ where: { id: { in: r.photoIds } } }) : [];
  const metas = await Promise.all(photos.map((p) => getFileMeta(p.fileId)));
  const attachments = metas.map((f) => {
    if (!f) throw rule("An attached photo is no longer available. Edit the report.");
    return { fileId: f.id, filename: f.originalName, mimeType: f.mimeType };
  });
  const message = await db.$transaction(async (tx) => {
    const u = await tx.opsClientReport.updateMany({ where: { id, version: expectedVersion, status: "APPROVED" }, data: { version: { increment: 1 } } });
    if (!u.count) throw conflict("The report changed meanwhile.");
    const { message } = await queueMessage(tx, {
      idempotencyKey: `client-report:${id}:${r.approvalHash}`, correlationId: actor.correlationId, channel: "EMAIL", automationKey: null,
      toAddress: recipients.map((x) => x.email).join(", "), subject: r.subject, body: r.body, attachments, source: { module: "ops", type: "OpsClientReport", id },
    });
    await tx.opsClientReport.update({ where: { id }, data: { messageId: message.id } });
    await recordAudit(tx, actor, { module: "ops", action: "client_report.send", entityType: "OpsClientReport", entityId: id, after: { messageId: message.id, approvalHash: r.approvalHash, recipients: recipients.map((x) => x.email), attachments: attachments.length }, result: "SUCCESS" });
    return message;
  });
  const c = await sendMessage(message.id);
  if (c) await recordClientReportDelivery(c);
  return db.opsClientReport.findUniqueOrThrow({ where: { id } });
}

/** Mirrors the outbound message outcome onto the report (called after sending and by the worker / reconciliation). */
export async function recordClientReportDelivery(c: MessageChange) {
  if (c.sourceType !== "OpsClientReport" || !c.sourceId) return;
  const status: OpsClientReportStatus | null = c.status === "SENT" ? "SENT" : c.status === "UNCERTAIN" ? "UNCERTAIN" : c.status === "FAILED" || c.status === "CANCELLED" || c.status === "SUSPENDED" ? "FAILED" : null;
  if (status) await db.opsClientReport.update({ where: { id: c.sourceId }, data: { status, sendError: status === "SENT" ? null : c.lastError, ...(status === "SENT" ? { sentAt: new Date() } : {}) } });
  else if (c.status === "QUEUED") await db.opsClientReport.update({ where: { id: c.sourceId }, data: { sendError: c.lastError ? `Will retry: ${c.lastError}` : null } });
}

export async function cancelClientReport(actor: Actor, id: string, reason: string) {
  const r = await db.opsClientReport.findUnique({ where: { id } });
  if (!r) throw notFound("Client report");
  await opsGuard(actor, PREPARE, "client_report.cancel", r.projectId);
  const why = reason?.trim() ?? "";
  if (why.length < 3) throw validation("A reason is required.", { reason: "Required" });
  if (!EDITABLE.includes(r.status)) throw rule(`A ${r.status.toLowerCase()} report cannot be cancelled.`);
  return db.$transaction(async (tx) => {
    await tx.opsClientReport.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: why, approvalHash: null, version: { increment: 1 } } });
    await recordAudit(tx, actor, { module: "ops", action: "client_report.cancel", entityType: "OpsClientReport", entityId: id, reason: why, result: "SUCCESS" });
  });
}

// ─────────────── Reads ───────────────

export async function listClientReports(actor: Actor, filter: { status?: string } = {}) {
  await opsGuard(actor, [PREPARE, SEND], "client_report.list");
  const { visibleProjectIds } = await import("./access");
  const ids = await visibleProjectIds(actor);
  return db.opsClientReport.findMany({
    where: { ...(ids === "all" ? {} : { projectId: { in: ids } }), ...(filter.status && filter.status !== "ALL" ? { status: filter.status as OpsClientReportStatus } : {}) },
    include: { project: { select: { id: true, name: true, code: true } } },
    orderBy: [{ reportDate: "desc" }, { createdAt: "desc" }],
    take: 200,
  });
}

export async function getClientReport(actor: Actor, id: string) {
  const r = await db.opsClientReport.findUnique({ where: { id }, include: { project: { select: { id: true, name: true, code: true } }, aiRuns: { orderBy: { createdAt: "desc" } } } });
  if (!r) throw notFound("Client report");
  await opsGuard(actor, [PREPARE, SEND], "client_report.view", r.projectId);
  const [photos, recipients, ai, people] = await Promise.all([
    photosFor(r.projectId),
    recipientOptions(actor, r.projectId),
    aiStatus(actor),
    getUsersBasic([r.createdById, r.approvedById, ...r.aiRuns.map((x) => x.requestedById)].filter((x): x is string => !!x)),
  ]);
  return {
    ...r,
    sources: r.sourceSnapshot as unknown as SourceItem[],
    recipientList: r.recipients as unknown as Recipient[],
    clarificationList: r.clarifications as unknown as Clarification[],
    currentHash: approvalHash(r),
    photoOptions: photos,
    recipientOptions: recipients,
    ai,
    people,
    canSend: can(actor, SEND),
    canPrepare: can(actor, PREPARE),
  };
}

/** Command Centre / OPS overview: client reports waiting for approval or sending, and delivery problems. */
export async function clientReportCounts() {
  const rows = await db.opsClientReport.groupBy({ by: ["status"], _count: { _all: true } });
  return Object.fromEntries(rows.map((r) => [r.status, r._count._all])) as Partial<Record<OpsClientReportStatus, number>>;
}

/** Projects the preparer may write client reports for (picker on the "new" page). */
export async function clientReportProjectOptions(actor: Actor) {
  await opsGuard(actor, PREPARE, "client_report.projects");
  const { visibleProjectIds } = await import("./access");
  const ids = await visibleProjectIds(actor);
  return db.opsProject.findMany({
    where: { status: { in: ["ACTIVE", "PENDING_SETUP", "ON_HOLD"] }, ...(ids === "all" ? {} : { id: { in: ids } }) },
    select: { id: true, code: true, name: true },
    orderBy: { name: "asc" },
    take: 500,
  });
}
