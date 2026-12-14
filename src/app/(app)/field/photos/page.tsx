import { notFound } from "next/navigation";
import { fieldContext } from "../i18n";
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
  const home = await pageData(() => fieldHome(actor));
  const work = home.work.find((w) => w.projectId === sp.projectId) ?? home.work[0];
  if (!work) {
    return (
      <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4">
        <FieldHeader back={t.back} title={t.uploadPhotos} />
        <p className="card p-5 text-center">{t.noWorkToday}</p>
      </div>
    );
  }
  const recent = (await pageData(() => listPhotos(actor, work.projectId, { take: 60 }))).filter((p) => p.uploadedById === user.id).slice(0, 12);
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.uploadPhotos} sub={`${work.projectName}${work.site ? ` · ${work.site.name}` : ""}`} />
      <PhotoUploader
        userId={user.id}
        projectId={work.projectId}
        siteId={work.site?.id ?? null}
        t={{ takePhoto: t.takePhoto, chooseFromPhone: t.chooseFromPhone, caption: t.caption, uploadNow: t.uploadNow, photoPending: t.photoPending, photoFailed: t.photoFailed, photoUploaded: t.photoUploaded, removeFromPhone: t.removeFromPhone, photosWaiting: t.photosWaiting, offline: t.offline }}
      />
      {recent.length > 0 && (
        <div>
          <p className="label">{t.photoUploaded}</p>
          <ul className="grid grid-cols-3 gap-2">
            {recent.map((p) => (
              <li key={p.id}>
                {/* eslint-disable-next-line @next/next/no-img-element -- authenticated private file route */}
                <img src={`/api/files/${p.fileId}?inline=1`} alt={p.caption ?? ""} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
