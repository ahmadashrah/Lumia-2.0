import { notFound } from "next/navigation";
import { fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { pageData } from "@/lib/server/page";
import { listPaintItems } from "@/modules/ops/documents";
import { can } from "@/modules/platform/permissions/check";

export const metadata = { title: "Paint colours" };

export default async function FieldPaint({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const items = await pageData(() => listPaintItems(actor, projectId));
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.paintColours} />
      {items.length === 0 && <p className="card p-5 text-center text-slate-500">{t.noPaint}</p>}
      <ul className="space-y-2">
        {items.map((p) => (
          <li key={p.id} className="card p-4">
            <p className="text-lg font-semibold" dir="auto">{p.location}{p.surface ? ` · ${p.surface}` : ""}</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-slate-500">{t.product}</dt><dd dir="auto">{[p.manufacturer, p.product].filter(Boolean).join(" — ")}</dd>
              {p.colourName && <><dt className="text-slate-500">{t.colour}</dt><dd dir="auto">{p.colourName}</dd></>}
              {p.colourCode && <><dt className="text-slate-500">{t.code}</dt><dd className="font-mono font-semibold select-all">{p.colourCode}</dd></>}
              {p.finish && <><dt className="text-slate-500">{t.finish}</dt><dd dir="auto">{p.finish}</dd></>}
              {p.coats != null && <><dt className="text-slate-500">{t.coats}</dt><dd>{p.coats}</dd></>}
            </dl>
            {p.notes && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300" dir="auto">{p.notes}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
