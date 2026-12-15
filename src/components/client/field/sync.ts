"use client";

import { submitReportAction } from "@/app/(app)/ops/actions";
import { store, uploadPendingPhoto, type QueuedReport } from "./offline-store";

export interface SyncResult {
  reportsSent: number;
  reportsFailed: number;
  photosUploaded: number;
  photosFailed: number;
  /** Server-confirmed submissions (only these may be shown as "received by the office"). */
  confirmed: Array<{ clientSubmissionId: string; reportId: string; submittedAt: string }>;
  lastError?: string;
}

/** RFC 4122 v4 id; works on plain-http LAN where crypto.randomUUID is unavailable. */
export function newClientId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Sends items the employee has explicitly submitted. Safe to repeat: the server deduplicates
 * by clientSubmissionId / clientUploadId, so a retry after a lost response never duplicates.
 */
export async function processQueue(userId: string, onPhotoProgress?: (clientUploadId: string, pct: number) => void): Promise<SyncResult> {
  const res: SyncResult = { reportsSent: 0, reportsFailed: 0, photosUploaded: 0, photosFailed: 0, confirmed: [] };
  const reports = await store.listReports(userId);
  for (const r of reports) {
    await store.putReport({ ...r, status: "sending" });
    const out = await sendReport(r);
    if (out.ok) {
      res.reportsSent++;
      res.confirmed.push({ clientSubmissionId: r.clientSubmissionId, reportId: out.reportId, submittedAt: out.submittedAt });
      await store.deleteReport(r.clientSubmissionId);
      // Link photos waiting on this report
      for (const p of await store.listPhotos(userId)) if (p.reportClientId === r.clientSubmissionId) await store.putPhoto({ ...p, reportId: out.reportId });
    } else {
      res.reportsFailed++;
      res.lastError = out.error;
      // No connection = still pending (it will be sent later); a server refusal = failed.
      await store.putReport({ ...r, status: out.error === "offline" ? "waiting" : "failed", error: out.error });
    }
  }
  for (const p of await store.listPhotos(userId)) {
    if (p.status === "uploaded") {
      await store.deletePhoto(p.clientUploadId);
      continue;
    }
    if (p.reportClientId && !p.reportId) continue; // report not sent yet
    await store.putPhoto({ ...p, status: "uploading" });
    const up = await uploadPendingPhoto(p, (pct) => onPhotoProgress?.(p.clientUploadId, pct));
    if (up.status === "uploaded") {
      res.photosUploaded++;
      await store.deletePhoto(p.clientUploadId);
    } else {
      res.photosFailed++;
      res.lastError = up.error;
      await store.putPhoto(up);
    }
  }
  return res;
}

async function sendReport(r: QueuedReport): Promise<{ ok: true; reportId: string; submittedAt: string } | { ok: false; error: string }> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return { ok: false, error: "offline" };
  try {
    const out = await submitReportAction({
      clientSubmissionId: r.clientSubmissionId,
      projectId: r.projectId,
      siteId: r.siteId,
      planId: r.planId,
      reportDate: r.reportDate,
      language: r.language,
      workCompleted: r.workCompleted,
      workRemaining: r.workRemaining,
      problems: r.problems,
      materialsNeeded: r.materialsNeeded,
      notes: r.notes,
    });
    // The server re-checks the session, account status and project access on every submission,
    // so a report saved offline by an employee who has since been suspended is refused here.
    return out.ok ? { ok: true, reportId: out.data.reportId, submittedAt: out.data.submittedAt } : { ok: false, error: out.code ?? "GENERIC" };
  } catch {
    return { ok: false, error: "offline" };
  }
}
