import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { pageData } from "@/lib/server/page";
import { listProjectMaterials } from "@/modules/ops/materials";
import { can } from "@/modules/platform/permissions/check";

export const metadata = { title: "Data sheets" };

export default async function FieldMaterials({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const links = await pageData(() => listProjectMaterials(actor, projectId));
  // The portal shows only active materials and the current revision of active documents, whatever else the user may see elsewhere.
  const materials = links.filter((l) => !l.material.archived).map((l) => ({ ...l.material, documents: l.material.documents.filter((d) => !d.archived && d.revisions[0]?.file) }));
  const typeLabel = (k: string) => (t as unknown as Record<string, string>)[`docType${k}`] ?? k;
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.dataSheets} />
      <p className="text-sm text-slate-600 dark:text-slate-300">{t.dataSheetsHint}</p>
      {materials.length === 0 && <p className="card p-5 text-center text-slate-500">{t.noDataSheets}</p>}
      {materials.map((m) => (
        <section key={m.id} className="card p-4">
          <h2 className="font-semibold" dir="auto">{m.manufacturer} · {m.productName}</h2>
          {m.productCode && <p className="text-xs text-slate-600 dark:text-slate-300" dir="ltr">{m.productCode}</p>}
          <ul className="mt-2 space-y-2">
            {m.documents.map((d) => {
              const rev = d.revisions[0]!;
              return (
                <li key={d.id} className="flex items-center gap-3 rounded-lg border border-slate-300 p-2 dark:border-navy-700">
                  <FileText className="shrink-0 text-ops" aria-hidden />
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium" dir="auto">{d.title}</span><span className="block text-xs text-slate-600 dark:text-slate-300">{typeLabel(d.type)} · {t.currentRevision}: {rev.revision}{rev.label ? ` (${rev.label})` : ""}</span></span>
                  <a href={`/api/files/${rev.fileId}?inline=1`} target="_blank" rel="noopener" className="rounded-lg bg-ops px-3 py-3 text-sm font-semibold text-white">{t.open}</a>
                  <a href={`/api/files/${rev.fileId}`} className="rounded-lg border border-slate-300 px-3 py-3 text-sm font-semibold dark:border-navy-700">{t.download}</a>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
