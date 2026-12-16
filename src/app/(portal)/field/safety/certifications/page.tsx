import { notFound } from "next/navigation";
import { fieldContext, dateFmt } from "../../i18n";
import { FieldHeader } from "../../back";
import { pageData } from "@/lib/server/page";
import { can } from "@/modules/platform/permissions/check";
import { myCertifications } from "@/modules/safety/certifications";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { portalAddCertificationAction } from "../actions";

export const metadata = { title: "My certifications" };

export default async function MyCerts() {
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const certs = await pageData(() => myCertifications(actor));
  const d = dateFmt(lang, { dateStyle: "medium" });
  const big = "input min-h-12 text-base";
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.safetyMyCerts} href="/field/safety" />
      {certs.length === 0 && <p className="card p-5 text-center text-slate-500">{t.safetyNoCerts}</p>}
      <ul className="space-y-2">{certs.map((c) => (
        <li key={c.id} className="card p-3">
          <p className="font-medium" dir="auto">{c.name}</p>
          <p className="text-sm text-slate-600 dark:text-slate-300">{c.issuer && <span dir="auto">{c.issuer} · </span>}{c.expiresOn ? `${t.safetyCertExpires}: ${d.format(c.expiresOn)}` : ""}</p>
          <span className={`mt-1 inline-block rounded-full px-2 py-1 text-xs font-semibold ${c.verification === "VERIFIED" ? "bg-emerald-100 text-emerald-800" : c.verification === "REJECTED" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>{(t.safetyCertState as Record<string, string>)[c.verification]}</span>
        </li>
      ))}</ul>
      <div className="card p-4">
        <h2 className="font-semibold">{t.safetyAddCert}</h2>
        <ActionForm action={portalAddCertificationAction} resetOnSuccess>
          <label className="mt-2 block"><span className="label">{t.safetyCertName}</span><input name="name" required className={big} dir="auto" /></label>
          <label className="mt-3 block"><span className="label">{t.safetyCertIssuer}</span><input name="issuer" className={big} dir="auto" /></label>
          <label className="mt-3 block"><span className="label">{t.safetyCertNumber}</span><input name="number" className={big} dir="ltr" /></label>
          <label className="mt-3 block"><span className="label">{t.safetyCertCompleted}</span><input name="completedOn" type="date" className={big} /></label>
          <label className="mt-3 block"><span className="label">{t.safetyCertExpires}</span><input name="expiresOn" type="date" className={big} /></label>
          <label className="mt-3 block"><span className="label">{t.safetyCertFile}</span><input name="file" type="file" accept="image/*,application/pdf" capture="environment" className={big} /></label>
          <SubmitButton size="lg" className="mt-4 w-full">{t.safetyAddCert}</SubmitButton>
        </ActionForm>
      </div>
    </div>
  );
}
