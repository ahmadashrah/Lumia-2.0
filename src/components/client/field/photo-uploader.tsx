"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, ImagePlus, RefreshCw } from "lucide-react";
import { store, type PendingPhoto } from "./offline-store";
import { newClientId, processQueue } from "./sync";
import { PhotoGrid } from "./report-form";

/** Standalone photo upload: photos are queued on the device first, then uploaded (idempotent per photo). */
export function PhotoUploader({ userId, projectId, siteId, t }: {
  userId: string;
  projectId: string;
  siteId: string | null;
  t: { takePhoto: string; chooseFromPhone: string; caption: string; uploadNow: string; photoPending: string; photoFailed: string; photoUploaded: string; removeFromPhone: string; photosWaiting: string; offline: string };
}) {
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const router = useRouter();
  const reload = useCallback(async () => setPhotos((await store.listPhotos(userId)).filter((p) => p.projectId === projectId && !p.reportClientId)), [userId, projectId]);
  useEffect(() => {
    let alive = true;
    store.listPhotos(userId).then((all) => alive && setPhotos(all.filter((p) => p.projectId === projectId && !p.reportClientId)));
    return () => {
      alive = false;
    };
  }, [userId, projectId]);

  async function upload() {
    setBusy(true);
    const r = await processQueue(userId);
    await reload();
    setBusy(false);
    if (r.photosFailed > 0) setMsg({ tone: "warn", text: r.lastError === "No connection" ? t.offline : (r.lastError ?? t.offline) });
    else if (r.photosUploaded > 0) setMsg({ tone: "ok", text: `${r.photosUploaded} ✓ ${t.photoUploaded}` });
    router.refresh();
  }

  async function add(files: FileList | null) {
    if (!files?.length) return;
    for (const f of Array.from(files)) {
      await store.putPhoto({ clientUploadId: newClientId(), userId, projectId, siteId: siteId ?? undefined, caption: caption || undefined, blob: f, filename: f.name || "photo.jpg", status: "waiting", createdAt: Date.now() });
    }
    setCaption("");
    await reload();
    await upload();
  }

  async function remove(id: string) {
    await store.deletePhoto(id);
    await reload();
  }

  return (
    <div className="space-y-3">
      <input dir="auto" className="input" placeholder={t.caption} value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={300} />
      <div className="grid grid-cols-2 gap-3">
        <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl bg-ops font-semibold text-white">
          <Camera size={30} /> {t.takePhoto}
          <input type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
        <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl bg-white font-semibold ring-1 ring-slate-200 dark:bg-navy-800 dark:ring-navy-700">
          <ImagePlus size={30} /> {t.chooseFromPhone}
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic" multiple className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      {msg && <p role="status" className={`rounded-lg p-3 text-sm ${msg.tone === "ok" ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" : "bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"}`}>{msg.text}</p>}
      {photos.length > 0 && (
        <div className="card p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">{photos.length} {t.photosWaiting}</p>
            <button type="button" onClick={upload} disabled={busy} className="inline-flex items-center gap-1 rounded-lg bg-ops px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
              <RefreshCw size={16} className={busy ? "animate-spin" : ""} /> {t.uploadNow}
            </button>
          </div>
          <PhotoGrid photos={photos} onRemove={remove} t={t} />
        </div>
      )}
    </div>
  );
}
