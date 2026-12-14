"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CloudOff, RefreshCw } from "lucide-react";
import { store } from "./offline-store";
import { processQueue } from "./sync";

export function PendingSync({ userId, t }: { userId: string; t: { pendingQueue: string; sendAll: string; photosWaiting: string; waitingToSend: string } }) {
  const [counts, setCounts] = useState({ reports: 0, photos: 0 });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  const refresh = useCallback(async () => {
    const [r, p] = await Promise.all([store.listReports(userId), store.listPhotos(userId)]);
    setCounts({ reports: r.length, photos: p.filter((x) => x.status !== "uploaded").length });
  }, [userId]);
  useEffect(() => {
    let alive = true;
    Promise.all([store.listReports(userId), store.listPhotos(userId)]).then(([r, p]) => {
      if (alive) setCounts({ reports: r.length, photos: p.filter((x) => x.status !== "uploaded").length });
    });
    return () => {
      alive = false;
    };
  }, [userId]);
  if (counts.reports + counts.photos === 0) return null;
  async function send() {
    setBusy(true);
    setErr(null);
    const r = await processQueue(userId);
    if (r.lastError) setErr(r.lastError === "offline" ? "No connection" : r.lastError);
    await refresh();
    setBusy(false);
    router.refresh();
  }
  return (
    <div className="flex items-center gap-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
      <CloudOff className="shrink-0 text-amber-600" />
      <div className="flex-1 text-sm">
        <p className="font-semibold">{t.pendingQueue}</p>
        <p>{counts.reports > 0 && `${counts.reports} × ${t.waitingToSend}`}{counts.reports > 0 && counts.photos > 0 && " · "}{counts.photos > 0 && `${counts.photos} ${t.photosWaiting}`}</p>
        {err && <p className="text-xs text-red-700">{err}</p>}
      </div>
      <button onClick={send} disabled={busy} className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
        <RefreshCw size={16} className={busy ? "animate-spin" : ""} /> {t.sendAll}
      </button>
    </div>
  );
}
