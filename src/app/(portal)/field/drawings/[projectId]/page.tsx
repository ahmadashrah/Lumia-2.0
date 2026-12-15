import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { pageData } from "@/lib/server/page";
import { listDocuments } from "@/modules/ops/documents";
import { can } from "@/modules/platform/permissions/check";

export const metadata = { title: "Drawings" };

export default async function FieldDrawings({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const docs = await pageData(() => listDocuments(actor, projectId));
  const visible = docs.filter((d) => ["DRAWING", "SPECIFICATION", "ADDENDUM", "PAINT_SCHEDULE", "SAFETY"].includes(d.category));
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.drawings} />
      {visible.length === 0 && <p className="card p-5 text-center text-slate-500">{t.noDrawings}</p>}
      <ul className="space-y-2">
        {visible.map((d) => {
          const latest = d.revisions[0];
          const ok = latest?.file && ["CLEAN", "UNSCANNED"].includes(latest.file.scanStatus);
          return (
            <li key={d.id} className="card flex items-center gap-3 p-3">
              <FileText className="shrink-0 text-ops" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium" dir="auto">{d.title}</p>
                <p className="text-xs text-slate-500">{d.category.replace("_", " ")}{latest?.label ? ` · ${latest.label}` : ""} · rev {latest?.revision}</p>
              </div>
              {ok ? (
                <a href={`/api/files/${latest.file!.id}?inline=1`} target="_blank" rel="noopener" className="rounded-lg bg-ops px-4 py-3 text-sm font-semibold text-white">{t.open}</a>
              ) : (
                <span className="text-xs text-red-600">Quarantined</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
