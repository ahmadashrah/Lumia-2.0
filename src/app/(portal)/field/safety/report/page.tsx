import { notFound } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { tryData } from "@/lib/server/page";
import { can } from "@/modules/platform/permissions/check";
import { projectsForSafety } from "@/modules/ops/interface";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { portalReportHazardAction } from "../actions";

export const metadata = { title: "Report a hazard" };

export default async function ReportHazard() {
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const projects = await tryData(() => projectsForSafety(actor));
  const big = "input min-h-12 text-base";
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.safetyReportHazard} href="/field/safety" />
      <p role="alert" className="flex items-start gap-2 rounded-xl border-2 border-red-600 bg-red-50 p-3 font-medium text-red-900 dark:bg-red-500/10 dark:text-red-100"><AlertTriangle className="shrink-0" aria-hidden /> {t.safetyEmergencyText}</p>
      <p className="text-sm text-slate-600 dark:text-slate-300">{t.safetyNoBlame}</p>
      <div className="card p-4">
        <ActionForm action={portalReportHazardAction} resetOnSuccess>
          <label className="block"><span className="label">{t.safetyHazardProject}</span>
            <select name="projectId" className={big}>{projects.ok && projects.data.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="">{t.safetyHazardOtherSite}</option></select>
          </label>
          <label className="mt-3 block"><span className="label">{t.safetyHazardSite}</span><input name="siteLabel" className={big} dir="auto" /></label>
          <label className="mt-3 block"><span className="label">{t.safetyHazardLocation}</span><input name="location" required className={big} dir="auto" /></label>
          <label className="mt-3 block"><span className="label">{t.safetyHazardWhat}</span><textarea name="description" required rows={4} className={big} dir="auto" /></label>
          <label className="mt-3 block"><span className="label">{t.safetyHazardActivity}</span><input name="activity" className={big} dir="auto" /></label>
          <label className="mt-3 block"><span className="label">{t.safetyHazardControls}</span><textarea name="existingControls" rows={2} className={big} dir="auto" /></label>
          <label className="mt-3 block"><span className="label">{t.safetyHazardPhotos}</span><input type="file" name="photos" multiple accept="image/*" capture="environment" className={big} /></label>
          <label className="mt-4 flex min-h-12 items-center gap-3 rounded-lg bg-red-50 px-3 text-base font-semibold text-red-900 dark:bg-red-500/10 dark:text-red-100"><input type="checkbox" name="immediateAttention" className="h-6 w-6" /> {t.safetyHazardUrgent}</label>
          <SubmitButton size="lg" className="mt-4 w-full">{t.safetyHazardSend}</SubmitButton>
        </ActionForm>
      </div>
    </div>
  );
}
