import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { conflict, forbidden, notFound, rule } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { isCeo } from "@/modules/platform/permissions/check";
import { recordAudit } from "@/modules/platform/audit/service";
import { readFileBytes } from "@/modules/platform/files/service";
import { limitFor } from "@/modules/platform/ratelimit";
import { getUsersBasic } from "@/modules/platform/users/service";
import { SAFETY_PROMPT_VERSION, SAFETY_TASKS, assertSafetyAiEnabled, readableMime, runSafetyAssistant, type SafetyOutput, type SafetySource } from "@/modules/platform/providers/ai-safety";
import { safetyGuard } from "./access";

/**
 * AI Safety Assistant (OFF by default). A person asks; the assistant drafts over approved documents the person
 * selected; a person reviews (accepts or rejects) the output before anything is used. Nothing here changes a document,
 * course, hazard, certification or package, and nothing is sent.
 */
const USE = "safety.ai.use";

const runInput = z.object({
  task: z.enum(SAFETY_TASKS),
  question: z.string().trim().min(5, "Describe what you need.").max(4000),
  revisionIds: z.array(z.string().min(1)).min(1, "Select at least one approved document.").max(20),
});

export type CitedSource = { label: string; revisionId: string; documentId: string; title: string; revision: number };

/** Drops anything that cites a source that was not provided, or (for text sources) quotes text the source does not contain. */
export function validateCitations(out: SafetyOutput, sources: (CitedSource & { text: string | null })[]) {
  const byLabel = new Map(sources.map((s) => [s.label, s]));
  const warnings: string[] = [];
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const ok = (c: { source: string; excerpt: string }) => {
    const s = byLabel.get(c.source);
    if (!s) return false;
    if (s.text !== null && c.excerpt.trim() && !norm(s.text).includes(norm(c.excerpt))) return false;
    return true;
  };
  const findings = out.findings.filter((f) => {
    const good = f.citations.length > 0 && f.citations.every(ok);
    if (!good) warnings.push(`Removed a finding with a missing or unverifiable citation: "${f.text.slice(0, 120)}"`);
    return good;
  });
  const gaps = out.gaps.map((g) => ({ ...g, citations: g.citations.filter((c) => ok(c) || (warnings.push(`Removed an unverifiable citation on a gap: "${g.description.slice(0, 120)}"`), false)) }));
  const questions = out.questions.filter((q) => {
    const good = ok(q.citation);
    if (!good) warnings.push(`Removed a drafted question with an unverifiable citation: "${q.prompt.slice(0, 120)}"`);
    return good;
  });
  const suggestedSources = out.suggestedSources.filter((l) => byLabel.has(l) || (warnings.push(`Removed a suggestion for unknown source ${l}.`), false));
  return { output: { ...out, findings, gaps, questions, suggestedSources }, warnings };
}

export async function runAssistant(actor: Actor, raw: z.input<typeof runInput>) {
  await safetyGuard(actor, USE, "safety.ai.run");
  await assertSafetyAiEnabled();
  const input = runInput.parse(raw);
  await limitFor("aiPerUser", actor.userId ?? "anon");
  await limitFor("aiCompany", "all");
  const revs = await db.sfyDocumentRevision.findMany({ where: { id: { in: input.revisionIds } }, include: { document: true } });
  // Only current approved revisions of active documents are ever given to the AI.
  const usable = input.revisionIds.map((id) => revs.find((r) => r.id === id)).filter((r): r is NonNullable<typeof r> => !!r && r.status === "APPROVED" && !r.document.archivedAt);
  if (usable.length !== new Set(input.revisionIds).size) throw rule("Only current approved revisions of active documents can be given to the assistant.");
  const readable = usable.filter((r) => readableMime(r.mimeType));
  if (!readable.length) throw rule("None of the selected documents can be read (PDF, image or plain text only). Export Word or Excel files to PDF first.");
  const sources: (SafetySource & CitedSource & { text: string | null })[] = [];
  for (const [i, r] of readable.entries()) {
    const bytes = (await readFileBytes(r.fileId)).bytes;
    sources.push({ label: `S${i + 1}`, title: r.document.title, revision: r.revision, mimeType: r.mimeType, bytes, revisionId: r.id, documentId: r.documentId, text: r.mimeType === "text/plain" ? bytes.toString("utf8") : null });
  }
  const res = await runSafetyAssistant({ task: input.task, question: input.question, sources });
  const cited: CitedSource[] = sources.map(({ label, revisionId, documentId, title, revision }) => ({ label, revisionId, documentId, title, revision }));
  const validated = res.status === "SUCCEEDED" ? validateCitations(res.output, sources) : null;
  const skipped = usable.filter((r) => !readableMime(r.mimeType)).map((r) => r.document.title);
  return db.$transaction(async (tx) => {
    const run = await tx.sfyAiRun.create({
      data: {
        userId: actor.userId!,
        task: input.task,
        question: input.question,
        sourceRevisionIds: readable.map((r) => r.id),
        provider: res.providerKind,
        model: res.model,
        promptVersion: SAFETY_PROMPT_VERSION,
        status: res.status,
        output: validated ? ({ ...validated.output, sources: cited, warnings: validated.warnings, skipped } as unknown as Prisma.InputJsonValue) : ({ sources: cited, skipped } as unknown as Prisma.InputJsonValue),
        error: res.status === "SUCCEEDED" ? null : res.error,
      },
    });
    await recordAudit(tx, actor, { module: "safety", action: "safety.ai.run", entityType: "SfyAiRun", entityId: run.id, after: { task: input.task, sources: cited.map((c) => ({ revisionId: c.revisionId, revision: c.revision })), status: res.status, provider: res.providerKind, model: res.model, promptVersion: SAFETY_PROMPT_VERSION, removedByValidation: validated?.warnings.length ?? 0 }, result: res.status === "SUCCEEDED" ? "SUCCESS" : "FAILURE" });
    return run;
  });
}

/** A person accepts or rejects the output. Accepted output is still only a draft that a person copies into LUMIA. */
export async function reviewRun(actor: Actor, id: string, input: { outcome: "ACCEPTED" | "REJECTED"; note?: string | null }) {
  await safetyGuard(actor, USE, "safety.ai.review");
  const run = await db.sfyAiRun.findUnique({ where: { id } });
  if (!run) throw notFound("Assistant result");
  if (run.userId !== actor.userId && !isCeo(actor)) throw forbidden();
  if (run.status !== "SUCCEEDED") throw rule("Only a completed result can be reviewed.");
  if (run.reviewedAt) throw conflict("This result was already reviewed.");
  if (input.outcome === "REJECTED" && !input.note?.trim()) throw rule("Say why the result is rejected (for example an inaccuracy), so it is on record.");
  return db.$transaction(async (tx) => {
    const u = await tx.sfyAiRun.updateMany({ where: { id, reviewedAt: null }, data: { reviewedById: actor.userId!, reviewedAt: new Date(), reviewOutcome: input.outcome, reviewNote: input.note?.trim() || null } });
    if (!u.count) throw conflict("This result was already reviewed.");
    await recordAudit(tx, actor, { module: "safety", action: "safety.ai.review", entityType: "SfyAiRun", entityId: id, after: { outcome: input.outcome, note: input.note ?? null }, result: "SUCCESS" });
    return tx.sfyAiRun.findUniqueOrThrow({ where: { id } });
  });
}

export async function listRuns(actor: Actor) {
  await safetyGuard(actor, USE, "safety.ai.list");
  const rows = await db.sfyAiRun.findMany({ where: isCeo(actor) ? {} : { userId: actor.userId! }, orderBy: { createdAt: "desc" }, take: 50 });
  const names = Object.fromEntries((await getUsersBasic([...new Set(rows.map((r) => r.userId))])).map((u) => [u.id, u.name]));
  return rows.map((r) => ({ ...r, userName: names[r.userId] ?? "—" }));
}

export async function getRun(actor: Actor, id: string) {
  await safetyGuard(actor, USE, "safety.ai.view");
  const run = await db.sfyAiRun.findUnique({ where: { id } });
  if (!run || (run.userId !== actor.userId && !isCeo(actor))) throw notFound("Assistant result");
  type Stored = Partial<SafetyOutput> & { sources: CitedSource[]; warnings?: string[]; skipped?: string[] };
  return { ...run, result: (run.output ?? { sources: [] }) as unknown as Stored };
}
