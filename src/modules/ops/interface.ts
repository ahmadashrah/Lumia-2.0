/**
 * System A — Operations: authorized integration surface.
 * Other modules may import ONLY this file. Every function validates permitted fields and its switch.
 */
import { db } from "@/lib/db";
import type { Actor } from "@/modules/platform/context";
import { can } from "@/modules/platform/permissions/check";
import { hasProjectAccess } from "./access";

/** File download authorization for files owned by OPS records. */
export async function canAccessOpsFile(actor: Actor, fileId: string): Promise<boolean | null> {
  const [rev, photo, score] = await Promise.all([
    db.opsDocumentRevision.findFirst({ where: { fileId }, include: { document: { select: { projectId: true } } } }),
    db.opsPhoto.findFirst({ where: { fileId } }),
    db.opsScoreEntry.findFirst({ where: { evidenceFileId: fileId } }),
  ]);
  if (!rev && !photo && !score) return null; // not an OPS file
  const anyOps = can(actor, "ops.field.use") || can(actor, "ops.projects.manage") || can(actor, "ops.projects.read_all") || can(actor, "ops.reports.read");
  if (!anyOps) return false;
  if (rev) return hasProjectAccess(actor, rev.document.projectId);
  if (photo) return hasProjectAccess(actor, photo.projectId);
  if (score) return score.userId === actor.userId || can(actor, "ops.scores.manage");
  return false;
}
