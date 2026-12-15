"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, ImagePlus, Upload } from "lucide-react";
import type { FieldDict } from "@/i18n/field";
import { store, type PendingPhoto } from "./offline-store";
import { newClientId, processQueue } from "./sync";
import { PhotoGrid, syncErrorText } from "./report-form";

/**
 * Standalone photo upload. Photos are kept on the phone first so the employee can check them and add
 * descriptions; "Upload" sends each one with its own idempotency key, so a retry after a dropped
 * connection never creates a duplicate.
 */
export function PhotoUploader({ userId, projectId, siteId, todayReportId, t }: {
  userId: string;
  projectId: string;
  siteId: string | null;
  todayReportId: string | null;
  t: FieldDict;
}) {
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [attach, setAttach] = useState(Boolean(todayReportId));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const router = useRouter();
  const mine = useCallback((all: PendingPhoto[]) => all.filter((p) => p.projectId === projectId && !p.reportClientId), [projectId]);
  const reload = useCallback(async () => setPhotos(mine(await store.listPhotos(userId))), [userId, mine]);
  useEffect(() => {
    let alive = true;
    store.listPhotos(userId).then((all) => alive && setPhotos(mine(all)));
    return () => {
      alive = false;
    };
  }, [userId, mine]);

  async function upload() {
    setBusy(true);
    setMsg(null);
    if (attach && todayReportId) {
      for (const p of photos) if (p.status !== "uploaded" && !p.reportId) await store.putPhoto({ ...p, reportId: todayReportId });
    }
    const r = await processQueue(userId, (id, pct) => setProgress((cur) => ({ ...cur, [id]: pct })));
    await reload();
    setProgress({});
    setBusy(false);
    if (r.photosFailed > 0) setMsg({ tone: "warn", text: syncErrorText(t, r.lastError) });
    else if (r.photosUploaded > 0) setMsg({ tone: "ok", text: `${r.photosUploaded} ✓ ${t.photoUploaded}` });
    router.refresh();
  }

  async function add(files: FileList | null) {
    if (!files?.length) return;
    for (const f of Array.from(files)) {
      await store.putPhoto({ clientUploadId: newClientId(), userId, projectId, siteId: siteId ?? undefined, blob: f, filename: f.name || "photo.jpg", status: "waiting", createdAt: Date.now() });
    }
    setMsg(null);
    await reload();
  }

  async function remove(id: string) {
    await store.deletePhoto(id);
    await reload();
  }

  async function setCaption(id: string, caption: string) {
    const p = photos.find((x) => x.clientUploadId === id);
    if (!p) return;
    const next = { ...p, caption: caption || undefined };
    setPhotos((all) => all.map((x) => (x.clientUploadId === id ? next : x)));
    await store.putPhoto(next);
  }

  const waiting = photos.filter((p) => p.status !== "uploaded");
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl bg-ops font-semibold text-white">
          <Camera size={30} aria-hidden /> {t.takePhoto}
          <input type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
        <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl bg-white font-semibold ring-1 ring-slate-200 dark:bg-navy-800 dark:ring-navy-700">
          <ImagePlus size={30} aria-hidden /> {t.chooseFromPhone}
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic" multiple className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      {msg && <p role="status" className={`rounded-lg p-3 text-sm ${msg.tone === "ok" ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" : "bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"}`}>{msg.text}</p>}
      {waiting.length > 0 && (
        <div className="card space-y-3 p-3">
          <p className="text-sm font-semibold">{t.photoPreview} · {waiting.length} {t.photosWaiting}</p>
          <PhotoGrid photos={waiting} onRemove={busy ? undefined : remove} onCaption={busy ? undefined : setCaption} progress={busy ? progress : undefined} t={t} />
          {todayReportId && (
            <label className="flex min-h-12 items-center gap-3 text-sm">
              <input type="checkbox" className="h-5 w-5" checked={attach} onChange={(e) => setAttach(e.target.checked)} /> {t.attachToReport}
            </label>
          )}
          <button type="button" onClick={upload} disabled={busy} className="flex min-h-14 w-full items-center justify-center gap-2 rounded-lg bg-navy-900 font-semibold text-white disabled:opacity-50 dark:bg-ops">
            <Upload size={18} className={busy ? "animate-pulse" : ""} aria-hidden /> {busy ? t.photoUploading : t.uploadNow}
          </button>
        </div>
      )}
    </div>
  );
}
