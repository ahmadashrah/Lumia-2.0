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
  const home = await pageData(() => fieldHome(actor, undefined, lang));
  const projects = home.work.map((w) => ({ id: w.projectId, name: w.projectName, siteId: w.site?.id ?? null, planId: w.plan?.id ?? null }));
  const initial = projects.find((p) => p.id === sp.projectId)?.id ?? projects[0]?.id;
  const already = home.work.find((w) => w.projectId === initial)?.reportSubmitted;
  const locale = lang === "ar" ? "ar" : "en-CA";
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.reportTitle} />
      {!initial ? (
        <p className="card p-5 text-center">{t.noWorkToday}</p>
      ) : (
        <>
          {already && (
            <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
              ✓ {t.sentConfirmed}: {new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(already.submittedAt)}
            </p>
          )}
          <ReportForm
            userId={user.id}
            employeeName={home.employeeName}
            projects={projects}
            initialProjectId={initial}
            date={home.date}
            defaultLanguage={lang}
            languages={REPORT_LANGUAGES}
            locale={locale}
            t={t}
          />
        </>
      )}
    </div>
  );
}
