import type { Tx } from "@/lib/db";
import { db } from "@/lib/db";
import { conflict } from "@/lib/errors";
import type { Actor } from "../context";
import { recordAudit } from "../audit/service";

export function formatReference(year: number, seq: number) {
  return `AP-${year}-${String(seq).padStart(4, "0")}`;
}

/**
 * Allocate the next permanent company project reference inside the caller's transaction.
 * Sequence allocation is atomic (row-level upsert) so concurrent awards never collide.
 */
export async function allocateCompanyReference(tx: Tx, actor: Actor, title: string, year = new Date().getUTCFullYear()) {
  const rows = await tx.$queryRaw<{ lastSeq: number }[]>`
    INSERT INTO plat_project_ref_seq (year, "lastSeq") VALUES (${year}, 1)
    ON CONFLICT (year) DO UPDATE SET "lastSeq" = plat_project_ref_seq."lastSeq" + 1
    RETURNING "lastSeq"`;
  const seq = Number(rows[0].lastSeq);
  const reference = formatReference(year, seq);
  const cp = await tx.companyProject.create({ data: { reference, year, sequence: seq, title, createdById: actor.userId ?? actor.name } });
  await recordAudit(tx, actor, { module: "platform", action: "registry.reference.assign", entityType: "CompanyProject", entityId: cp.id, after: { reference, title }, result: "SUCCESS" });
  return cp;
}

/** Record that a module's own record corresponds to a company project. Each module keeps its own ID. */
export async function mapModuleRecord(tx: Tx, actor: Actor, companyProjectId: string, module: string, recordType: string, recordId: string) {
  const existing = await tx.projectReferenceMapping.findUnique({ where: { companyProjectId_module_recordType: { companyProjectId, module, recordType } } });
  if (existing) {
    if (existing.recordId === recordId) return existing;
    throw conflict(`This company project is already mapped to a different ${module} ${recordType}.`);
  }
  const other = await tx.projectReferenceMapping.findUnique({ where: { module_recordType_recordId: { module, recordType, recordId } } });
  if (other) throw conflict(`This ${module} ${recordType} is already linked to another company project.`);
  const m = await tx.projectReferenceMapping.create({ data: { companyProjectId, module, recordType, recordId } });
  await recordAudit(tx, actor, { module: "platform", action: "registry.mapping.create", entityType: "ProjectReferenceMapping", entityId: m.id, after: { companyProjectId, module, recordType, recordId }, result: "SUCCESS" });
  return m;
}

export async function getCompanyProject(id: string) {
  return db.companyProject.findUnique({ where: { id }, include: { mappings: true } });
}

export async function findByReference(reference: string) {
  return db.companyProject.findUnique({ where: { reference }, include: { mappings: true } });
}

export async function listCompanyProjects() {
  return db.companyProject.findMany({ orderBy: [{ year: "desc" }, { sequence: "desc" }], include: { mappings: true } });
}
