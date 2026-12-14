import { notFound } from "next/navigation";
import { fieldContext } from "../i18n";
import { FieldHeader } from "../back";
import { pageData } from "@/lib/server/page";
import { fieldHome } from "@/modules/ops/field";
import { can } from "@/modules/platform/permissions/check";
import { ReportForm } from "@/components/client/field/report-form";
import { REPORT_LANGUAGES } from "@/i18n/field";

export const metadata = { title: "Daily report" };

export default async function FieldReport({ searchParams }: { searchParams: Promise<{ projectId?: string }> }) {
  const sp = await searchParams;
  const { actor, t, lang, user } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const home = await pageData(() => fieldHome(actor));
  const projects = home.work.map((w) => ({ id: w.projectId, name: w.projectName, siteId: w.site?.id ?? null, planId: w.plan?.id ?? null }));
  const initial = projects.find((p) => p.id === sp.projectId)?.id ?? projects[0]?.id;
  const already = home.work.find((w) => w.projectId === initial)?.reportSubmitted;
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.reportTitle} />
      {!initial ? (
        <p className="card p-5 text-center">{t.noWorkToday}</p>
      ) : (
        <>
          {already && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">✓ {t.sentConfirmed}: {new Intl.DateTimeFormat(lang === "ar" ? "ar" : "en-CA", { timeStyle: "short" }).format(already.submittedAt)}</p>}
          <ReportForm
            userId={user.id}
            projects={projects}
            initialProjectId={initial}
            date={home.date}
            defaultLanguage={lang}
            languages={REPORT_LANGUAGES}
            locale={lang === "ar" ? "ar" : "en-CA"}
            t={{
              reportTitle: t.reportTitle, project: t.project, date: t.date, language: t.language, workCompleted: t.workCompleted, workCompletedHint: t.workCompletedHint,
              workRemaining: t.workRemaining, problems: t.problems, problemsHint: t.problemsHint, extraNotes: t.extraNotes, addPhotos: t.addPhotos, takePhoto: t.takePhoto,
              chooseFromPhone: t.chooseFromPhone, savedOnDevice: t.savedOnDevice, sendReport: t.sendReport, sending: t.sending, sentConfirmed: t.sentConfirmed, offline: t.offline,
              waitingToSend: t.waitingToSend, failedToSend: t.failedToSend, tryAgain: t.tryAgain, photoPending: t.photoPending, photoFailed: t.photoFailed, photoUploaded: t.photoUploaded,
              removeFromPhone: t.removeFromPhone, clearDraft: t.clearDraft, required: t.required,
            }}
          />
        </>
      )}
    </div>
  );
}
