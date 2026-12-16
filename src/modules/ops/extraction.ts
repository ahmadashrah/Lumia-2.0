import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { rule, validation } from "@/lib/errors";
import { sha256Hex } from "@/lib/crypto";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { readFileBytes } from "@/modules/platform/files/service";
import { limitFor } from "@/modules/platform/ratelimit";
import { assertMaterialsAiEnabled, EXTRACTION_PROMPT_VERSION, EXTRACTION_SWITCH, extractableMime, runPaintScheduleExtraction, type ExtractionDocument } from "@/modules/platform/providers/ai-materials";
import { msGuard } from "./materials-access";
import { _ensureSchedule, _refreshSchedule } from "./paint-schedules";

/**
 * AI paint schedule extraction (Phase 3). Runs only when the AI switch is ON and an authorized user explicitly asks,
 * on documents that user selected for the project. Results are proposals (PENDING_REVIEW); they never change an
 * approved schedule's approval except by superseding it once a person edits the reviewed entries.
 */
export async function requestExtraction(actor: Actor, projectId: string, input: { sourceIds: string[] }) {
  await msGuard(actor, "ops.ai.paint_extraction", "paint_schedule.extraction.request", projectId);
  const { sourceIds } = z.object({ sourceIds: z.array(z.string()).min(1, "Select at least one document.").max(20, "Select at most 20 documents.") }).parse(input);
  await assertMaterialsAiEnabled(EXTRACTION_SWITCH);
  await limitFor("aiPerUser", actor.userId ?? "anon");
  await limitFor("aiCompany", "all");

  const project = await db.opsProject.findUniqueOrThrow({ where: { id: projectId }, select: { name: true } });
  const sources = await db.opsSourceDocument.findMany({ where: { id: { in: sourceIds }, projectId, removedAt: null } });
  if (sources.length !== new Set(sourceIds).size) throw validation("A selected document is not part of this project's selected drawings and specifications.");

  const skipped: string[] = [];
  const docs: (ExtractionDocument & { sourceId: string })[] = [];
  for (const s of sources) {
    if (!extractableMime(s.mimeType)) {
      skipped.push(`${s.title} (v${s.version}) is not a PDF, image or text file and was not sent. Export it to PDF first.`);
      continue;
    }
    const { bytes } = await readFileBytes(s.fileId);
    if (sha256Hex(bytes) !== s.sha256) throw rule(`The stored file for "${s.title}" does not match the version that was selected. Re-select the document.`);
    docs.push({ sourceId: s.id, label: `D${docs.length + 1}`, title: s.title, docType: s.docType, version: s.version, mimeType: s.mimeType, bytes });
  }
  if (!docs.length) throw rule(`None of the selected documents can be read by the extractor. ${skipped.join(" ")}`);

  const result = await runPaintScheduleExtraction({ projectName: project.name, documents: docs });
  const sourceMeta = docs.map((d) => ({ label: d.label, sourceDocumentId: d.sourceId, ...(() => {
    const s = sources.find((x) => x.id === d.sourceId)!;
    return { versionRef: s.versionRef, version: s.version, sha256: s.sha256, title: s.title, origin: s.origin };
  })() }));

  return db.$transaction(async (tx) => {
    const schedule = await _ensureSchedule(tx, actor, projectId);
    const ok = result.status === "SUCCEEDED";
    const output = ok ? { ...result.output, notes: [...result.output.notes, ...skipped] } : null;
    const run = await tx.opsExtractionRun.create({
      data: {
        scheduleId: schedule.id,
        requestedById: actor.userId!,
        sources: sourceMeta as Prisma.InputJsonValue,
        promptVersion: EXTRACTION_PROMPT_VERSION,
        provider: result.providerKind,
        model: result.model,
        status: result.status,
        output: (output ?? result.raw ?? undefined) as Prisma.InputJsonValue | undefined,
        error: ok ? null : result.error,
        usage: (result.usage ?? undefined) as Prisma.InputJsonValue | undefined,
        itemCount: ok ? result.output.items.length : 0,
      },
    });
    if (ok) {
      const byLabel = new Map(docs.map((d) => [d.label, d.sourceId]));
      let order = (await tx.opsScheduleItem.count({ where: { scheduleId: schedule.id } })) * 10;
      for (const it of result.output.items) {
        const item = await tx.opsScheduleItem.create({
          data: {
            scheduleId: schedule.id,
            origin: "AI",
            extractionRunId: run.id,
            status: "PENDING_REVIEW",
            reference: it.reference,
            manufacturer: it.manufacturer,
            product: it.product,
            colourName: it.colourName,
            colourCode: it.colourCode,
            finish: it.finish,
            surfaceType: it.surfaceType,
            location: it.location,
            sourceDocumentId: byLabel.get(it.sourceDocument) ?? null,
            sheetOrPage: it.sheetOrPage,
            specSection: it.specSection,
            documentRevision: it.documentRevision,
            sourceExcerpt: it.sourceExcerpt,
            isSubstitution: it.isSubstitution,
            aiOriginal: it as unknown as Prisma.InputJsonValue,
            sortOrder: (order += 10),
            createdById: actor.userId!,
          },
        });
        await tx.opsScheduleItemChange.create({ data: { scheduleId: schedule.id, itemId: item.id, action: "AI_PROPOSED", after: it as unknown as Prisma.InputJsonValue, note: `Extraction run ${run.id}`, actorId: actor.userId! } });
      }
      await _refreshSchedule(tx, actor, schedule.id);
    }
    await recordAudit(tx, actor, {
      module: "ops",
      action: "paint_schedule.extraction.request",
      entityType: "OpsExtractionRun",
      entityId: run.id,
      after: { projectId, provider: run.provider, model: run.model, promptVersion: run.promptVersion, sources: sourceMeta, status: run.status, items: run.itemCount, conflicts: ok ? result.output.conflicts.length : 0 },
      reason: ok ? undefined : result.error,
      result: ok ? "SUCCESS" : "FAILURE",
    });
    return { run, skipped };
  });
}

/** Recent extraction runs on projects the actor can see. */
export async function listExtractionRuns(actor: Actor) {
  await msGuard(actor, ["ops.ai.paint_extraction", "ops.paint_schedules.manage"], "paint_schedule.extraction.list");
  const { visibleProjectIds } = await import("./access");
  const ids = await visibleProjectIds(actor);
  return db.opsExtractionRun.findMany({
    where: ids === "all" ? {} : { schedule: { projectId: { in: ids } } },
    include: { schedule: { select: { projectId: true, project: { select: { code: true, name: true } } } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}
