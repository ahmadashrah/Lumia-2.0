"use client";

/**
 * Small IndexedDB wrapper for controlled offline work on the employee's device.
 * Stores: report drafts (never sent automatically), queued report submissions (explicitly
 * submitted by the user, idempotent by clientSubmissionId) and pending photo uploads (idempotent by clientUploadId).
 */
const DB_NAME = "lumia-field";
const VERSION = 1;

export interface DraftReport {
  key: string; // userId:projectId:date
  projectId: string;
  siteId?: string;
  planId?: string;
  reportDate: string;
  language: string;
  workCompleted: string;
  workRemaining: string;
  problems: string;
  /** Added with the employee portal; absent on drafts saved by older versions. */
  materialsNeeded?: string;
  notes: string;
  savedAt: number;
}

export interface QueuedReport extends Omit<DraftReport, "savedAt"> {
  clientSubmissionId: string;
  userId: string;
  status: "waiting" | "sending" | "failed";
  /** Error code (e.g. "offline", "FORBIDDEN", "UNAUTHENTICATED"), translated on screen. */
  error?: string;
  queuedAt: number;
}

export interface PendingPhoto {
  clientUploadId: string;
  userId: string;
  projectId: string;
  siteId?: string;
  /** Links the photo to a report that is queued or already submitted. */
  reportClientId?: string;
  reportId?: string;
  caption?: string;
  blob: Blob;
  filename: string;
  status: "waiting" | "uploading" | "failed" | "uploaded";
  error?: string;
  createdAt: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("drafts")) db.createObjectStore("drafts", { keyPath: "key" });
      if (!db.objectStoreNames.contains("reports")) db.createObjectStore("reports", { keyPath: "clientSubmissionId" });
      if (!db.objectStoreNames.contains("photos")) db.createObjectStore("photos", { keyPath: "clientUploadId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r ? (r as IDBRequest<T>).result : undefined);
    t.onerror = () => reject(t.error);
  });
}

export const store = {
  getDraft: (key: string) => tx<DraftReport>("drafts", "readonly", (s) => s.get(key)),
  putDraft: (d: DraftReport) => tx("drafts", "readwrite", (s) => void s.put(d)),
  deleteDraft: (key: string) => tx("drafts", "readwrite", (s) => void s.delete(key)),
  listReports: async (userId: string) => ((await tx<QueuedReport[]>("reports", "readonly", (s) => s.getAll())) ?? []).filter((r) => r.userId === userId),
  putReport: (r: QueuedReport) => tx("reports", "readwrite", (s) => void s.put(r)),
  deleteReport: (id: string) => tx("reports", "readwrite", (s) => void s.delete(id)),
  listPhotos: async (userId: string) => ((await tx<PendingPhoto[]>("photos", "readonly", (s) => s.getAll())) ?? []).filter((p) => p.userId === userId),
  putPhoto: (p: PendingPhoto) => tx("photos", "readwrite", (s) => void s.put(p)),
  deletePhoto: (id: string) => tx("photos", "readwrite", (s) => void s.delete(id)),
};

/** Upload one queued photo, reporting progress (0–100). Error values are codes, translated on screen. */
export async function uploadPendingPhoto(p: PendingPhoto, onProgress?: (pct: number) => void): Promise<PendingPhoto> {
  const fd = new FormData();
  fd.set("file", p.blob, p.filename);
  fd.set("projectId", p.projectId);
  if (p.siteId) fd.set("siteId", p.siteId);
  if (p.reportId) fd.set("reportId", p.reportId);
  if (p.caption) fd.set("caption", p.caption);
  fd.set("clientUploadId", p.clientUploadId);
  if (typeof navigator !== "undefined" && !navigator.onLine) return { ...p, status: "waiting", error: "offline" };
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/ops/photos");
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onerror = () => resolve({ ...p, status: "waiting", error: "offline" });
    xhr.onload = () => {
      let json: { ok?: boolean; code?: string } = {};
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        /* non-JSON response */
      }
      if (xhr.status >= 200 && xhr.status < 300 && json.ok) resolve({ ...p, status: "uploaded", error: undefined });
      else resolve({ ...p, status: "failed", error: json.code ?? (xhr.status === 401 ? "UNAUTHENTICATED" : xhr.status === 429 ? "RATE_LIMITED" : "GENERIC") });
    };
    xhr.send(fd);
  });
}
