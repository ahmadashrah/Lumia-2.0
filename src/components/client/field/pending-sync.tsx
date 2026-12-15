"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CloudOff, RefreshCw } from "lucide-react";
import type { FieldDict } from "@/i18n/field";
import { store } from "./offline-store";
import { processQueue } from "./sync";
import { syncErrorText } from "./report-form";

/** Reports and photos still on this phone. Sending re-checks the session and permissions on the server. */
export function PendingSync({ userId, t }: { userId: string; t: FieldDict }) {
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
    if (r.lastError) setErr(syncErrorText(t, r.lastError));
    await refresh();
    setBusy(false);
    router.refresh();
  }
  return (
    <div role="status" className="flex items-center gap-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
      <CloudOff className="shrink-0 text-amber-700" aria-hidden />
      <div className="flex-1 text-sm">
        <p className="font-semibold">{t.pendingQueue}</p>
        <p>{counts.reports > 0 && `${counts.reports} × ${t.waitingToSend}`}{counts.reports > 0 && counts.photos > 0 && " · "}{counts.photos > 0 && `${counts.photos} ${t.photosWaiting}`}</p>
        {err && <p className="text-xs text-red-700 dark:text-red-400">{err}</p>}
      </div>
      <button onClick={send} disabled={busy} className="inline-flex min-h-12 items-center gap-1 rounded-lg bg-amber-700 px-3 text-sm font-semibold text-white disabled:opacity-50">
        <RefreshCw size={16} className={busy ? "animate-spin" : ""} aria-hidden /> {t.sendAll}
      </button>
    </div>
  );
}
