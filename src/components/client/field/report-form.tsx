"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, CloudOff, ImagePlus, Send, Trash2 } from "lucide-react";
import { store, type DraftReport, type PendingPhoto, type QueuedReport } from "./offline-store";
import { newClientId, processQueue } from "./sync";

type T = Record<
  "reportTitle" | "project" | "date" | "language" | "workCompleted" | "workCompletedHint" | "workRemaining" | "problems" | "problemsHint" | "extraNotes" | "addPhotos" | "takePhoto" | "chooseFromPhone" | "savedOnDevice" | "sendReport" | "sending" | "sentConfirmed" | "offline" | "waitingToSend" | "failedToSend" | "tryAgain" | "photoPending" | "photoFailed" | "photoUploaded" | "removeFromPhone" | "clearDraft" | "required",
  string
>;

export interface ReportProject { id: string; name: string; siteId: string | null; planId: string | null }

type Phase = { kind: "editing" } | { kind: "sending" } | { kind: "confirmed"; at: string } | { kind: "queued"; error: string };

export function ReportForm({ userId, projects, initialProjectId, date, defaultLanguage, languages, t, locale }: {
  userId: string;
  projects: ReportProject[];
  initialProjectId: string;
  date: string;
  defaultLanguage: string;
  languages: Array<[string, string]>;
  t: T;
  locale: string;
}) {
  const [projectId, setProjectId] = useState(initialProjectId);
  const empty = useCallback((pid: string): DraftReport => ({ key: `${userId}:${pid}:${date}`, projectId: pid, reportDate: date, language: defaultLanguage, workCompleted: "", workRemaining: "", problems: "", notes: "", savedAt: 0 }), [userId, date, defaultLanguage]);
  const [draft, setDraft] = useState<DraftReport>(() => empty(initialProjectId));
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [queued, setQueued] = useState<QueuedReport[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: "editing" });
  const [loaded, setLoaded] = useState(false);
  const draftClientId = useRef<string>(newClientId());
  const project = projects.find((p) => p.id === projectId);

  const reload = useCallback(async (pid: string) => {
    const [d, ph, q] = await Promise.all([store.getDraft(`${userId}:${pid}:${date}`), store.listPhotos(userId), store.listReports(userId)]);
    setDraft(d ?? empty(pid));
    setPhotos(ph.filter((p) => p.projectId === pid && p.reportClientId === draftClientId.current));
    setQueued(q.filter((r) => r.projectId === pid && r.reportDate === date));
    setLoaded(true);
  }, [userId, date, empty]);

  useEffect(() => {
    let alive = true;
    Promise.all([store.getDraft(`${userId}:${projectId}:${date}`), store.listPhotos(userId), store.listReports(userId)]).then(([d, ph, q]) => {
      if (!alive) return;
      // Re-attach photos the user added to this draft before leaving the page.
      const draftPhotos = ph.filter((p) => p.projectId === projectId && !p.reportId && p.reportClientId && !q.some((r) => r.clientSubmissionId === p.reportClientId));
      if (draftPhotos[0]?.reportClientId) draftClientId.current = draftPhotos[0].reportClientId;
      setDraft(d ?? empty(projectId));
      setPhotos(draftPhotos);
      setQueued(q.filter((r) => r.projectId === projectId && r.reportDate === date));
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [userId, projectId, date, empty]);

  function update(patch: Partial<DraftReport>) {
    const next = { ...draft, ...patch, savedAt: Date.now() };
    setDraft(next);
    if (phase.kind !== "editing") setPhase({ kind: "editing" });
    void store.putDraft(next);
  }

  async function addFiles(files: FileList | null) {
    if (!files) return;
    for (const f of Array.from(files)) {
      const p: PendingPhoto = { clientUploadId: newClientId(), userId, projectId, siteId: project?.siteId ?? undefined, reportClientId: draftClientId.current, blob: f, filename: f.name || "photo.jpg", status: "waiting", createdAt: Date.now() };
      await store.putPhoto(p);
    }
    await reload(projectId);
  }

  async function removePhoto(id: string) {
    await store.deletePhoto(id);
    await reload(projectId);
  }

  async function send() {
    if (!draft.workCompleted.trim()) return;
    setPhase({ kind: "sending" });
    const q: QueuedReport = {
      key: draft.key, projectId, siteId: project?.siteId ?? undefined, planId: project?.planId ?? undefined, reportDate: date, language: draft.language,
      workCompleted: draft.workCompleted, workRemaining: draft.workRemaining, problems: draft.problems, notes: draft.notes,
      clientSubmissionId: draftClientId.current, userId, status: "waiting", queuedAt: Date.now(),
    };
    // Queue first: from this moment the report survives closing the app or losing signal.
    await store.putReport(q);
    await store.deleteDraft(draft.key);
    const res = await processQueue(userId);
    const mine = res.confirmed.find((c) => c.clientSubmissionId === q.clientSubmissionId);
    if (mine) {
      setPhase({ kind: "confirmed", at: mine.submittedAt });
      draftClientId.current = newClientId();
    } else {
      setPhase({ kind: "queued", error: res.lastError === "offline" || !res.lastError ? t.offline : res.lastError });
    }
    await reload(projectId);
    if (mine) setDraft(empty(projectId));
  }

  async function retry() {
    setPhase({ kind: "sending" });
    const ids = queued.map((q) => q.clientSubmissionId);
    const res = await processQueue(userId);
    const mine = res.confirmed.find((c) => ids.includes(c.clientSubmissionId));
    setPhase(mine ? { kind: "confirmed", at: mine.submittedAt } : { kind: "queued", error: res.lastError === "offline" || !res.lastError ? t.offline : res.lastError });
    if (mine) draftClientId.current = newClientId();
    await reload(projectId);
  }

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  if (!loaded) return <p className="text-sm text-slate-500">…</p>;

  return (
    <div className="space-y-4">
      {phase.kind === "confirmed" && (
        <div role="status" className="flex items-center gap-3 rounded-xl bg-emerald-600 p-4 text-white">
          <CheckCircle2 size={28} />
          <div><p className="font-semibold">{t.sentConfirmed}</p><p className="text-sm opacity-90">{fmt.format(new Date(phase.at))}</p></div>
        </div>
      )}
      {queued.length > 0 && (
        <div role="alert" className="space-y-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-4 dark:border-amber-500/40 dark:bg-amber-500/10">
          <p className="flex items-center gap-2 font-semibold"><CloudOff className="text-amber-600" /> {t.savedOnDevice}</p>
          <p className="text-sm">{phase.kind === "queued" ? phase.error : t.offline}</p>
          {queued.map((q) => <p key={q.clientSubmissionId} className="text-xs">{q.status === "failed" ? t.failedToSend : t.waitingToSend} · {fmt.format(new Date(q.queuedAt))}{q.error && q.error !== "offline" ? ` · ${q.error}` : ""}</p>)}
          <button type="button" onClick={retry} disabled={phase.kind === "sending"} className="w-full rounded-lg bg-amber-600 py-3 font-semibold text-white disabled:opacity-50">{phase.kind === "sending" ? t.sending : t.tryAgain}</button>
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="card space-y-4 p-4">
        {projects.length > 1 && (
          <label className="block"><span className="label">{t.project}</span>
            <select className="input" value={projectId} onChange={(e) => { setProjectId(e.target.value); setPhase({ kind: "editing" }); }}>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        <div className="flex gap-3 text-sm"><span className="text-slate-500">{t.date}:</span><span className="font-medium">{date}</span></div>
        <label className="block"><span className="label">{t.language}</span>
          <select className="input" value={draft.language} onChange={(e) => update({ language: e.target.value })}>
            {languages.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">{t.workCompleted} * <span className="font-normal text-slate-500">({t.required})</span></span>
          <textarea dir="auto" required rows={5} className="input text-base" placeholder={t.workCompletedHint} value={draft.workCompleted} onChange={(e) => update({ workCompleted: e.target.value })} />
        </label>
        <label className="block"><span className="label">{t.workRemaining}</span>
          <textarea dir="auto" rows={3} className="input text-base" value={draft.workRemaining} onChange={(e) => update({ workRemaining: e.target.value })} />
        </label>
        <label className="block"><span className="label">{t.problems}</span>
          <textarea dir="auto" rows={3} className="input text-base" placeholder={t.problemsHint} value={draft.problems} onChange={(e) => update({ problems: e.target.value })} />
        </label>
        <label className="block"><span className="label">{t.extraNotes}</span>
          <textarea dir="auto" rows={2} className="input text-base" value={draft.notes} onChange={(e) => update({ notes: e.target.value })} />
        </label>
        <div>
          <p className="label">{t.addPhotos}</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-lg bg-ops font-semibold text-white">
              <Camera size={20} /> {t.takePhoto}
              <input type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
            </label>
            <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-lg ring-1 ring-slate-300 dark:ring-navy-700">
              <ImagePlus size={20} /> {t.chooseFromPhone}
              <input type="file" accept="image/jpeg,image/png,image/webp,image/heic" multiple className="sr-only" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
            </label>
          </div>
          {photos.length > 0 && <PhotoGrid photos={photos} onRemove={removePhoto} t={t} />}
        </div>
        {draft.savedAt > 0 && phase.kind === "editing" && <p className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"><CloudOff size={14} /> {t.savedOnDevice} · {fmt.format(new Date(draft.savedAt))}</p>}
        <div className="flex gap-2">
          <button type="submit" disabled={phase.kind === "sending" || !draft.workCompleted.trim()} className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-navy-900 py-4 text-base font-semibold text-white disabled:opacity-50 dark:bg-ops">
            <Send size={18} className="rtl:rotate-180" /> {phase.kind === "sending" ? t.sending : t.sendReport}
          </button>
          {draft.savedAt > 0 && (
            <button type="button" onClick={async () => { await store.deleteDraft(draft.key); setDraft(empty(projectId)); }} className="rounded-lg px-3 text-sm text-slate-500 ring-1 ring-slate-200 dark:ring-navy-700">{t.clearDraft}</button>
          )}
        </div>
      </form>
    </div>
  );
}

export function PhotoGrid({ photos, onRemove, t }: { photos: PendingPhoto[]; onRemove: (id: string) => void; t: Pick<T, "photoPending" | "photoFailed" | "photoUploaded" | "removeFromPhone"> }) {
  return (
    <ul className="mt-2 grid grid-cols-3 gap-2">
      {photos.map((p) => <PhotoThumb key={p.clientUploadId} p={p} onRemove={onRemove} t={t} />)}
    </ul>
  );
}

function PhotoThumb({ p, onRemove, t }: { p: PendingPhoto; onRemove: (id: string) => void; t: Pick<T, "photoPending" | "photoFailed" | "photoUploaded" | "removeFromPhone"> }) {
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const u = URL.createObjectURL(p.blob);
    if (img.current) img.current.src = u;
    return () => URL.revokeObjectURL(u);
  }, [p.blob]);
  const label = p.status === "failed" ? t.photoFailed : p.status === "uploaded" ? t.photoUploaded : t.photoPending;
  return (
    <li className="relative overflow-hidden rounded-lg bg-slate-100 dark:bg-navy-800">
      {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
      <img ref={img} alt="" className="aspect-square w-full object-cover" />
      <span className={`absolute start-1 top-1 rounded px-1 text-[10px] font-semibold text-white ${p.status === "failed" ? "bg-red-600" : p.status === "uploaded" ? "bg-emerald-600" : "bg-amber-600"}`}>{label}</span>
      {p.status !== "uploaded" && (
        <button type="button" aria-label={t.removeFromPhone} onClick={() => onRemove(p.clientUploadId)} className="absolute end-1 bottom-1 rounded bg-white/90 p-1 text-red-600"><Trash2 size={14} /></button>
      )}
      {p.error && p.status === "failed" && <span className="block truncate px-1 text-[10px] text-red-700">{p.error}</span>}
    </li>
  );
}
