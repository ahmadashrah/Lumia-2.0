"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, CloudOff, Eye, ImagePlus, Pencil, Save, Send, Trash2, XCircle } from "lucide-react";
import type { FieldDict } from "@/i18n/field";
import { store, type DraftReport, type PendingPhoto, type QueuedReport } from "./offline-store";
import { newClientId, processQueue } from "./sync";

export interface ReportProject { id: string; name: string; siteId: string | null; planId: string | null }

type Phase = { kind: "editing" } | { kind: "preview" } | { kind: "sending" } | { kind: "confirmed"; at: string } | { kind: "queued"; error: string };

/** Message for a sync error code: "offline" explains the report is kept on the phone. */
export function syncErrorText(t: FieldDict, code?: string) {
  if (!code || code === "offline") return t.offline;
  return (t.errors as Record<string, string>)[code] ?? t.errors.GENERIC;
}

/**
 * Employee daily report. Drafts live on the phone (Save draft); Submit queues the report on the
 * phone first and then sends it. It is shown as received ONLY after the server confirms it.
 */
export function ReportForm({ userId, employeeName, projects, initialProjectId, date, defaultLanguage, languages, t, locale }: {
  userId: string;
  employeeName: string;
  projects: ReportProject[];
  initialProjectId: string;
  date: string;
  defaultLanguage: string;
  languages: Array<[string, string]>;
  t: FieldDict;
  locale: string;
}) {
  const [projectId, setProjectId] = useState(initialProjectId);
  const empty = useCallback(
    (pid: string): DraftReport => ({ key: `${userId}:${pid}:${date}`, projectId: pid, reportDate: date, language: defaultLanguage, workCompleted: "", workRemaining: "", problems: "", materialsNeeded: "", notes: "", savedAt: 0 }),
    [userId, date, defaultLanguage],
  );
  const [draft, setDraft] = useState<DraftReport>(() => empty(initialProjectId));
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [queued, setQueued] = useState<QueuedReport[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: "editing" });
  const [savedNotice, setSavedNotice] = useState(false);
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
    setSavedNotice(false);
    if (phase.kind !== "editing") setPhase({ kind: "editing" });
    void store.putDraft(next);
  }

  async function saveDraft() {
    const next = { ...draft, savedAt: Date.now() };
    await store.putDraft(next);
    setDraft(next);
    setSavedNotice(true);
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

  async function setCaption(id: string, caption: string) {
    const p = photos.find((x) => x.clientUploadId === id);
    if (!p) return;
    const next = { ...p, caption: caption || undefined };
    setPhotos((all) => all.map((x) => (x.clientUploadId === id ? next : x)));
    await store.putPhoto(next);
  }

  async function send() {
    if (!draft.workCompleted.trim()) return;
    setPhase({ kind: "sending" });
    const q: QueuedReport = {
      key: draft.key, projectId, siteId: project?.siteId ?? undefined, planId: project?.planId ?? undefined, reportDate: date, language: draft.language,
      workCompleted: draft.workCompleted, workRemaining: draft.workRemaining, problems: draft.problems, materialsNeeded: draft.materialsNeeded ?? "", notes: draft.notes,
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
      setPhase({ kind: "queued", error: res.lastError ?? "offline" });
    }
    await reload(projectId);
    if (mine) setDraft(empty(projectId));
  }

  async function retry() {
    setPhase({ kind: "sending" });
    const ids = queued.map((q) => q.clientSubmissionId);
    const res = await processQueue(userId);
    const mine = res.confirmed.find((c) => ids.includes(c.clientSubmissionId));
    setPhase(mine ? { kind: "confirmed", at: mine.submittedAt } : { kind: "queued", error: res.lastError ?? "offline" });
    if (mine) draftClientId.current = newClientId();
    await reload(projectId);
  }

  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  if (!loaded) return <p className="text-sm text-slate-500">…</p>;

  const fields: Array<{ key: "workCompleted" | "workRemaining" | "problems" | "materialsNeeded" | "notes"; label: string; hint?: string; rows: number; required?: boolean }> = [
    { key: "workCompleted", label: t.workCompleted, hint: t.workCompletedHint, rows: 5, required: true },
    { key: "workRemaining", label: t.workRemaining, rows: 3 },
    { key: "problems", label: t.problems, hint: t.problemsHint, rows: 3 },
    { key: "materialsNeeded", label: t.materialsNeeded, rows: 2 },
    { key: "notes", label: t.extraNotes, rows: 2 },
  ];
  const failed = queued.some((q) => q.status === "failed");
  const status =
    phase.kind === "confirmed" ? { tone: "bg-emerald-700 text-white", icon: <CheckCircle2 size={18} aria-hidden />, text: t.statusSent }
    : queued.length > 0 ? (failed ? { tone: "bg-red-700 text-white", icon: <XCircle size={18} aria-hidden />, text: t.statusFailed } : { tone: "bg-amber-600 text-white", icon: <CloudOff size={18} aria-hidden />, text: t.statusPending })
    : draft.savedAt > 0 ? { tone: "bg-slate-700 text-white", icon: <Save size={18} aria-hidden />, text: t.statusDraft }
    : null;

  return (
    <div className="space-y-4">
      {status && <p role="status" className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold ${status.tone}`}>{status.icon}{status.text}</p>}
      {phase.kind === "confirmed" && (
        <div role="status" className="flex items-center gap-3 rounded-xl bg-emerald-700 p-4 text-white">
          <CheckCircle2 size={28} aria-hidden />
          <div><p className="font-semibold">{t.sentConfirmed}</p><p className="text-sm opacity-90">{fmt.format(new Date(phase.at))}</p></div>
        </div>
      )}
      {queued.length > 0 && (
        <div role="alert" className="space-y-2 rounded-xl border-2 border-amber-400 bg-amber-50 p-4 dark:border-amber-500/40 dark:bg-amber-500/10">
          <p className="flex items-center gap-2 font-semibold"><CloudOff className="text-amber-700" aria-hidden /> {t.pendingQueue}</p>
          <p className="text-sm">{syncErrorText(t, phase.kind === "queued" ? phase.error : queued[0]?.error)}</p>
          {queued.map((q) => <p key={q.clientSubmissionId} className="text-xs">{q.status === "failed" ? t.failedToSend : t.waitingToSend} · {fmt.format(new Date(q.queuedAt))}</p>)}
          <button type="button" onClick={retry} disabled={phase.kind === "sending"} className="min-h-12 w-full rounded-lg bg-amber-700 font-semibold text-white disabled:opacity-50">{phase.kind === "sending" ? t.sending : t.tryAgain}</button>
        </div>
      )}

      {phase.kind === "preview" ? (
        <div className="card space-y-3 p-4">
          <p className="font-semibold">{t.checkBeforeSending}</p>
          <dl className="space-y-2 text-sm">
            <div><dt className="text-slate-600 dark:text-slate-300">{t.reportTitle}</dt><dd className="font-semibold" dir="auto">{employeeName} · {project?.name} · {date}</dd></div>
            <div><dt className="text-slate-600 dark:text-slate-300">{t.language}</dt><dd>{languages.find(([v]) => v === draft.language)?.[1] ?? draft.language}</dd></div>
            {fields.filter((f) => (draft[f.key] ?? "").trim()).map((f) => (
              <div key={f.key}><dt className="text-slate-600 dark:text-slate-300">{f.label}</dt><dd dir="auto" className="whitespace-pre-line">{draft[f.key]}</dd></div>
            ))}
          </dl>
          {photos.length > 0 && <PhotoGrid photos={photos} t={t} />}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setPhase({ kind: "editing" })} className="flex min-h-14 items-center justify-center gap-2 rounded-lg font-semibold ring-1 ring-slate-300 dark:ring-navy-700"><Pencil size={18} aria-hidden /> {t.backToEdit}</button>
            <button type="button" onClick={() => void send()} className="flex min-h-14 items-center justify-center gap-2 rounded-lg bg-navy-900 font-semibold text-white dark:bg-ops"><Send size={18} className="rtl:rotate-180" aria-hidden /> {t.sendReport}</button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); setPhase({ kind: "preview" }); }} className="card space-y-4 p-4">
          <div className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-navy-800">
            <p dir="auto" className="font-semibold">{employeeName}</p>
            {projects.length > 1 ? (
              <label className="mt-2 block"><span className="mb-1 block font-medium">{t.project}</span>
                <select className="input min-h-12 text-base" value={projectId} onChange={(e) => { setProjectId(e.target.value); setPhase({ kind: "editing" }); }}>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            ) : (
              <p dir="auto">{t.project}: {project?.name}</p>
            )}
            <p>{t.date}: <span dir="ltr">{date}</span></p>
          </div>
          <label className="block"><span className="mb-1 block font-medium">{t.language}</span>
            <select className="input min-h-12 text-base" value={draft.language} onChange={(e) => update({ language: e.target.value })}>
              {languages.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          {fields.map((f) => (
            <label key={f.key} className="block">
              <span className="mb-1 block font-medium">{f.label}{f.required && <> * <span className="font-normal text-slate-600 dark:text-slate-300">({t.required})</span></>}</span>
              <textarea dir="auto" required={f.required} rows={f.rows} maxLength={8000} className="input text-base" placeholder={f.hint} value={draft[f.key] ?? ""} onChange={(e) => update({ [f.key]: e.target.value })} />
            </label>
          ))}
          <div>
            <p className="mb-1 font-medium">{t.addPhotos}</p>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-lg bg-ops font-semibold text-white">
                <Camera size={20} aria-hidden /> {t.takePhoto}
                <input type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
              </label>
              <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-lg ring-1 ring-slate-300 dark:ring-navy-700">
                <ImagePlus size={20} aria-hidden /> {t.chooseFromPhone}
                <input type="file" accept="image/jpeg,image/png,image/webp,image/heic" multiple className="sr-only" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
              </label>
            </div>
            {photos.length > 0 && <PhotoGrid photos={photos} onRemove={removePhoto} onCaption={setCaption} t={t} />}
          </div>
          {draft.savedAt > 0 && phase.kind === "editing" && (
            <p role="status" className="flex items-center gap-1 text-sm text-amber-800 dark:text-amber-300"><CloudOff size={16} aria-hidden /> {t.savedOnDevice}{savedNotice && " ✓"} · {fmt.format(new Date(draft.savedAt))}</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => void saveDraft()} disabled={phase.kind === "sending"} className="flex min-h-14 items-center justify-center gap-2 rounded-lg font-semibold ring-1 ring-slate-300 dark:ring-navy-700"><Save size={18} aria-hidden /> {t.saveDraft}</button>
            <button type="submit" disabled={phase.kind === "sending" || !draft.workCompleted.trim()} className="flex min-h-14 items-center justify-center gap-2 rounded-lg bg-navy-900 font-semibold text-white disabled:opacity-50 dark:bg-ops"><Eye size={18} aria-hidden /> {t.preview}</button>
          </div>
          {draft.savedAt > 0 && (
            <button type="button" onClick={async () => { await store.deleteDraft(draft.key); setDraft(empty(projectId)); setSavedNotice(false); }} className="min-h-11 w-full rounded-lg text-sm text-slate-600 ring-1 ring-slate-200 dark:text-slate-300 dark:ring-navy-700">{t.clearDraft}</button>
          )}
        </form>
      )}
    </div>
  );
}

export function PhotoGrid({ photos, onRemove, onCaption, progress, t }: { photos: PendingPhoto[]; onRemove?: (id: string) => void; onCaption?: (id: string, caption: string) => void; progress?: Record<string, number>; t: FieldDict }) {
  return (
    <ul className="mt-2 grid grid-cols-2 gap-3">
      {photos.map((p) => <PhotoThumb key={p.clientUploadId} p={p} onRemove={onRemove} onCaption={onCaption} pct={progress?.[p.clientUploadId]} t={t} />)}
    </ul>
  );
}

function PhotoThumb({ p, onRemove, onCaption, pct, t }: { p: PendingPhoto; onRemove?: (id: string) => void; onCaption?: (id: string, caption: string) => void; pct?: number; t: FieldDict }) {
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const u = URL.createObjectURL(p.blob);
    if (img.current) img.current.src = u;
    return () => URL.revokeObjectURL(u);
  }, [p.blob]);
  const uploading = p.status === "uploading" || (pct !== undefined && pct < 100 && p.status !== "failed");
  const label = p.status === "failed" ? t.photoFailed : p.status === "uploaded" ? t.photoUploaded : uploading ? t.photoUploading : t.photoPending;
  return (
    <li className="overflow-hidden rounded-lg bg-slate-100 dark:bg-navy-800">
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
        <img ref={img} alt={p.caption ?? ""} className="aspect-square w-full object-cover" />
        <span className={`absolute start-1 top-1 rounded px-1.5 text-xs font-semibold text-white ${p.status === "failed" ? "bg-red-700" : p.status === "uploaded" ? "bg-emerald-700" : "bg-amber-700"}`}>{label}</span>
        {onRemove && p.status !== "uploaded" && !uploading && (
          <button type="button" aria-label={t.removeFromPhone} onClick={() => onRemove(p.clientUploadId)} className="absolute end-1 bottom-1 grid h-10 w-10 place-items-center rounded-lg bg-white/95 text-red-700"><Trash2 size={18} aria-hidden /></button>
        )}
      </div>
      {pct !== undefined && p.status !== "failed" && (
        <div className="h-2 bg-slate-200 dark:bg-navy-700" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t.photoUploading}><div className="h-2 bg-ops transition-[width]" style={{ width: `${pct}%` }} /></div>
      )}
      {onCaption && p.status !== "uploaded" ? (
        <input dir="auto" aria-label={t.caption} placeholder={t.caption} defaultValue={p.caption ?? ""} maxLength={300} onBlur={(e) => onCaption(p.clientUploadId, e.target.value.trim())} className="w-full border-0 bg-transparent px-2 py-2 text-sm focus:ring-2 focus:ring-ops" />
      ) : p.caption ? (
        <p dir="auto" className="truncate px-2 py-1 text-xs">{p.caption}</p>
      ) : null}
      {p.error && p.status === "failed" && <p className="px-2 pb-1 text-xs text-red-700 dark:text-red-400">{syncErrorText(t, p.error)}</p>}
    </li>
  );
}
