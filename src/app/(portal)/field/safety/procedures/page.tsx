import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { pageData } from "@/lib/server/page";
import { can } from "@/modules/platform/permissions/check";
import { listCurrentApproved } from "@/modules/safety/library";

export const metadata = { title: "Safety procedures" };

/** Current approved procedures only (emergency access: readable even when the Safety Hub is switched off). */
export default async function FieldProcedures({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const { q } = await searchParams;
  const docs = await pageData(() => listCurrentApproved(actor, { q }));
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.safetyAllProcedures} href="/field/safety" />
      <form className="flex gap-2"><input name="q" defaultValue={q} aria-label={t.safetySearch} className="input min-h-12 flex-1" /><button className="min-h-12 rounded-lg bg-navy-900 px-4 font-semibold text-white">{t.safetySearch}</button></form>
      {docs.length === 0 && <p className="card p-5 text-center text-slate-500">{t.safetyNoProcedures}</p>}
      <ul className="space-y-2">{docs.map((doc) => (
        <li key={doc.id} className="card flex items-center gap-3 p-3">
          <FileText className={`shrink-0 ${doc.isEmergency ? "text-red-700" : "text-amber-700"}`} aria-hidden />
          <span className="min-w-0 flex-1"><span className="block font-medium" dir="auto">{doc.title}</span><span className="block text-xs text-slate-600 dark:text-slate-300">{doc.category.name} · {t.safetyRevision} {doc.current.revision}</span></span>
          <a href={`/api/files/${doc.current.fileId}?inline=1`} target="_blank" rel="noopener" className="rounded-lg bg-amber-700 px-3 py-3 text-sm font-semibold text-white">{t.open}</a>
        </li>
      ))}</ul>
    </div>
  );
}
