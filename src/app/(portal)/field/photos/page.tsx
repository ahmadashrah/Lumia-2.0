import Link from "next/link";
import { notFound } from "next/navigation";
import { MessageSquareWarning } from "lucide-react";
import { fieldContext, dateFmt } from "../i18n";
import { FieldHeader } from "../back";
import { pageData } from "@/lib/server/page";
import { fieldHome } from "@/modules/ops/field";
import { listPhotos } from "@/modules/ops/documents";
import { can } from "@/modules/platform/permissions/check";
import { PhotoUploader } from "@/components/client/field/photo-uploader";

export const metadata = { title: "Upload photos" };

export default async function FieldPhotos({ searchParams }: { searchParams: Promise<{ projectId?: string }> }) {
  const sp = await searchParams;
  const { actor, t, lang, user } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const home = await pageData(() => fieldHome(actor, undefined, lang));
  const work = home.work.find((w) => w.projectId === sp.projectId) ?? home.work[0];
  if (!work) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <FieldHeader back={t.back} title={t.uploadPhotos} />
        <p className="card p-5 text-center">{t.noWorkToday}</p>
      </div>
    );
  }
  const mine = await pageData(() => listPhotos(actor, work.projectId, { take: 30, mine: true }));
  const when = dateFmt(lang, { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.uploadPhotos} sub={`${work.projectName}${work.site ? ` · ${work.site.name}` : ""}`} />
      {home.work.length > 1 && (
        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label={t.project}>
          {home.work.map((w) => (
            <Link key={w.projectId} href={`/field/photos?projectId=${w.projectId}`} aria-current={w.projectId === work.projectId ? "page" : undefined} className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold ${w.projectId === work.projectId ? "bg-navy-900 text-white dark:bg-ops" : "bg-white ring-1 ring-slate-200 dark:bg-navy-800 dark:ring-navy-700"}`}>{w.projectName}</Link>
          ))}
        </nav>
      )}
      <PhotoUploader userId={user.id} projectId={work.projectId} siteId={work.site?.id ?? null} todayReportId={work.reportSubmitted?.id ?? null} t={t} />
      <section aria-labelledby="my-photos">
        <h2 id="my-photos" className="label">{t.myPhotos}</h2>
        {mine.length === 0 ? (
          <p className="text-sm text-slate-600 dark:text-slate-300">—</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-slate-600 dark:text-slate-300">{t.correctionHint}</p>
            <ul className="grid grid-cols-2 gap-3">
              {mine.map((p) => (
                <li key={p.id} className="overflow-hidden rounded-lg bg-white ring-1 ring-slate-200 dark:bg-navy-800 dark:ring-navy-700">
                  {/* eslint-disable-next-line @next/next/no-img-element -- authenticated private file route */}
                  <img src={`/api/files/${p.fileId}?inline=1`} alt={p.caption ?? ""} loading="lazy" className="aspect-square w-full object-cover" />
                  <div className="space-y-1 p-2 text-xs">
                    {p.caption && <p dir="auto" className="truncate">{p.caption}</p>}
                    <p className="text-slate-600 dark:text-slate-300">{when.format(p.uploadedAt)}</p>
                    <Link href={`/field/messages/new?category=PHOTO_CORRECTION&photoId=${p.id}&projectId=${p.projectId}`} className="flex min-h-10 items-center gap-1 font-semibold text-ops">
                      <MessageSquareWarning size={14} aria-hidden /> {t.requestCorrection}
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
