import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { fieldContext } from "../i18n";
import { FieldHeader } from "../back";
import { pageData } from "@/lib/server/page";
import { myReports } from "@/modules/ops/reports";
import { can } from "@/modules/platform/permissions/check";
import { PendingSync } from "@/components/client/field/pending-sync";

export const metadata = { title: "My reports" };

export default async function FieldReports() {
  const { actor, t, lang, user } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const reports = await pageData(() => myReports(actor, 50));
  const fmt = new Intl.DateTimeFormat(lang === "ar" ? "ar" : "en-CA", { dateStyle: "medium", timeStyle: "short" });
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.myReports} />
      <PendingSync userId={user.id} t={{ pendingQueue: t.pendingQueue, sendAll: t.sendAll, photosWaiting: t.photosWaiting, waitingToSend: t.waitingToSend }} />
      <ul className="space-y-2">
        {reports.map((r) => (
          <li key={r.id}>
            <Link href={`/field/reports/${r.id}`} className="card flex items-center gap-3 p-3">
              <CheckCircle2 className="shrink-0 text-emerald-600" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{r.project.name} · {r.reportDate.toISOString().slice(0, 10)}</p>
                <p className="text-xs text-slate-500">{t.sentConfirmed}: {fmt.format(r.submittedAt)}{r.currentRevision > 1 ? ` · ${t.version} ${r.currentRevision}` : ""}{r.photos.length ? ` · ${r.photos.length} 📷` : ""}</p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
