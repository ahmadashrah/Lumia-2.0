import { notFound } from "next/navigation";
import { Camera, FileText, PlayCircle } from "lucide-react";
import { fieldContext, dateFmt } from "../../../i18n";
import { FieldHeader } from "../../../back";
import { MissingTranslation } from "../../../ui";
import { pageData } from "@/lib/server/page";
import { can } from "@/modules/platform/permissions/check";
import { getCourseForLearner } from "@/modules/safety/training";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { portalCompleteCourseAction, portalSubmitTestAction } from "../../actions";

export const metadata = { title: "Training" };

/** Course content is authored in English; other languages show a manager-entered translation or the original, marked. */
const ORIGINAL = "en";

export default async function LearnerCourse({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const c = await pageData(() => getCourseForLearner(actor, id));
  const d = dateFmt(lang, { dateStyle: "medium" });
  const tr = lang === ORIGINAL ? undefined : c.version.translations[lang];
  const pick = (orig: string | null, alt?: string) => ({ text: alt || orig, missing: lang !== ORIGINAL && !!orig && !alt });
  const title = pick(c.version.title, tr?.title);
  const description = pick(c.version.description, tr?.description);
  const instructions = pick(c.version.instructions, tr?.instructions);
  const anyMissing = title.missing || description.missing || instructions.missing;
  const canTest = c.questions.length > 0 && !c.passedAttempt && c.status !== "AWAITING_GRADING" && (c.attemptsLeft === null || c.attemptsLeft > 0) && c.status !== "COMPLETED";
  const canSign = c.status !== "COMPLETED" && c.status !== "AWAITING_GRADING" && (!c.questions.length || !!c.passedAttempt);
  const statusLabel = (t.safetyTrainingStatus as Record<string, string>)[c.status] ?? c.status;
  const attemptLabel = t.safetyAttempt as Record<string, string>;
  const big = "input min-h-12 text-base";

  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={title.text ?? c.course.title} href="/field/safety" />
      {anyMissing && <MissingTranslation t={t} original={ORIGINAL} />}
      <p><span className="rounded-full bg-amber-100 px-2 py-1 text-sm font-semibold text-amber-900">{statusLabel}</span>{c.assignment?.dueDate && <span className="ms-2 text-sm text-slate-600 dark:text-slate-300">{t.safetyDue}: {d.format(c.assignment.dueDate)}</span>}</p>
      {c.course.requalifyReason && c.status === "RETRAINING_REQUIRED" && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">{t.safetyCourseRetrain} <span dir="auto">{c.course.requalifyReason}</span></p>}
      {description.text && <p dir="auto" className="whitespace-pre-line">{description.text}</p>}
      {instructions.text && <p dir="auto" className="card whitespace-pre-line p-3 text-sm">{instructions.text}</p>}

      {c.reading.length > 0 && (
        <section className="card p-4">
          <h2 className="font-semibold">{t.safetyCourseRead}</h2>
          <ul className="mt-2 space-y-2">{c.reading.map((r) => (
            <li key={r.revisionId}><a href={`/api/files/${r.fileId}?inline=1`} target="_blank" rel="noreferrer" className="flex min-h-12 items-center gap-2 rounded-lg px-2 ring-1 ring-slate-200 dark:ring-navy-700"><FileText size={20} aria-hidden /><span dir="auto">{r.title}</span><span className="ms-auto text-xs text-slate-500">{t.safetyRevision} {r.revision}</span></a></li>
          ))}</ul>
        </section>
      )}
      {c.version.mediaFileIds.length > 0 && (
        <section className="card p-4">
          <h2 className="font-semibold">{t.safetyCourseMedia}</h2>
          <ul className="mt-2 space-y-2">{c.version.mediaFileIds.map((f, i) => (
            <li key={f}><a href={`/api/files/${f}?inline=1`} target="_blank" rel="noreferrer" className="flex min-h-12 items-center gap-2 rounded-lg px-2 ring-1 ring-slate-200 dark:ring-navy-700"><PlayCircle size={20} aria-hidden /> {i + 1}</a></li>
          ))}</ul>
        </section>
      )}

      {c.questions.length > 0 && (
        <section className="card p-4">
          <h2 className="font-semibold">{t.safetyCourseTest}</h2>
          {c.attemptsLeft !== null && <p className="text-sm text-slate-600 dark:text-slate-300">{t.safetyCourseAttemptsLeft}: {c.attemptsLeft}</p>}
          {c.attempts.length === 0 ? <p className="mt-1 text-sm text-slate-500">{t.safetyCourseNoAttempts}</p> : (
            <ul className="mt-2 space-y-1 text-sm">{c.attempts.map((a) => (
              <li key={a.id}>{t.safetyCourseAttempt} {a.attemptNo} · {attemptLabel[a.status] ?? a.status}{a.scorePercent !== null && ` · ${t.safetyCourseScore}: ${a.scorePercent}%`}</li>
            ))}</ul>
          )}
          {c.status === "AWAITING_GRADING" && <p className="mt-2 rounded-lg bg-slate-100 p-2 text-sm dark:bg-navy-800">{t.safetyCourseAwaiting}</p>}
          {canTest && (
            <ActionForm action={portalSubmitTestAction}>
              <input type="hidden" name="courseId" value={c.course.id} />
              <input type="hidden" name="courseVersionId" value={c.version.id} />
              <ol className="mt-3 space-y-4">{c.questions.map((q, i) => {
                const qt = lang === ORIGINAL ? undefined : q.translations?.[lang];
                const prompt = qt?.prompt || q.prompt;
                const options = q.options?.map((o, j) => qt?.options?.[j] || o);
                return (
                  <li key={q.id} className="space-y-2">
                    <p className="font-medium" dir="auto">{i + 1}. {prompt}</p>
                    {lang !== ORIGINAL && !qt?.prompt && <MissingTranslation t={t} original={ORIGINAL} />}
                    {q.photoFileId && <a href={`/api/files/${q.photoFileId}?inline=1`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center"><Camera size={22} aria-label="photo" /></a>}
                    {q.type === "TF" && ["true", "false"].map((v) => (
                      <label key={v} className="flex min-h-12 items-center gap-3 rounded-lg px-3 ring-1 ring-slate-200 dark:ring-navy-700"><input type="radio" name={`q:${q.id}`} value={v} required className="h-5 w-5" /> {v === "true" ? t.safetyCourseTrue : t.safetyCourseFalse}</label>
                    ))}
                    {q.type === "MC" && options?.map((o, j) => (
                      <label key={j} className="flex min-h-12 items-center gap-3 rounded-lg px-3 ring-1 ring-slate-200 dark:ring-navy-700"><input type="radio" name={`q:${q.id}`} value={j} required className="h-5 w-5" /> <span dir="auto">{o}</span></label>
                    ))}
                    {q.type === "WRITTEN" && <label className="block"><span className="label">{t.safetyCourseYourAnswer}</span><textarea name={`q:${q.id}`} required rows={3} className={big} dir="auto" /></label>}
                  </li>
                );
              })}</ol>
              <SubmitButton size="lg" className="mt-4 w-full">{t.safetyCourseSubmitTest}</SubmitButton>
            </ActionForm>
          )}
        </section>
      )}

      {c.status === "COMPLETED" ? (
        <p className="card p-4 text-sm">{t.safetyCourseDone}{c.validUntil && ` · ${d.format(c.validUntil)}`}<br /><span className="text-slate-500">{t.safetyCourseNotCert}</span></p>
      ) : canSign && (
        <section className="card p-4">
          <h2 className="font-semibold">{t.safetyCourseSign}</h2>
          <p className="mt-1 text-sm">{t.safetyCourseSignText}</p>
          <p className="mt-1 text-xs text-slate-500">{t.safetyCourseNotCert}</p>
          <ActionForm action={portalCompleteCourseAction}>
            <input type="hidden" name="courseId" value={c.course.id} />
            <input type="hidden" name="courseVersionId" value={c.version.id} />
            <label className="mt-3 block"><span className="label">{t.safetyPassword}</span><input type="password" name="password" required autoComplete="current-password" className={big} /></label>
            <SubmitButton size="lg" className="mt-4 w-full">{t.safetyCourseSignButton}</SubmitButton>
          </ActionForm>
        </section>
      )}
    </div>
  );
}
