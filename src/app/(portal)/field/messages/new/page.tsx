import { notFound } from "next/navigation";
import { fieldContext } from "../../i18n";
import { FieldHeader } from "../../back";
import { pageData } from "@/lib/server/page";
import { employeeContacts, THREAD_CATEGORIES } from "@/modules/ops/messages";
import { can } from "@/modules/platform/permissions/check";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { startThreadAction } from "../../actions";

export const metadata = { title: "New message" };

/** Employee-initiated message to management. Related plan / point / photo ids are re-checked on the server. */
export default async function FieldNewMessage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { actor, t } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const contacts = await pageData(() => employeeContacts(actor));
  const fixed = sp.planId ? "PLAN_QUESTION" : sp.scoreEntryId ? "SCORE_CLARIFICATION" : sp.photoId ? "PHOTO_CORRECTION" : null;
  const category = fixed ?? (THREAD_CATEGORIES.includes(sp.category as never) ? sp.category : "WORK_INSTRUCTIONS");
  const choosable = THREAD_CATEGORIES.filter((c) => !["PLAN_QUESTION", "SCORE_CLARIFICATION", "PHOTO_CORRECTION"].includes(c) || c === category);
  const about = sp.planId ? t.aboutPlan : sp.scoreEntryId ? t.aboutPoints : sp.photoId ? t.aboutPhoto : null;
  const projectId = contacts.projects.some((p) => p.projectId === sp.projectId) ? sp.projectId : "";
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.newMessage} href="/field/messages" />
      <ActionForm action={startThreadAction} className="card space-y-4 p-4">
        {about && <p className="rounded-lg bg-slate-50 p-3 text-sm font-semibold dark:bg-navy-800">{about}</p>}
        <input type="hidden" name="planId" value={sp.planId ?? ""} />
        <input type="hidden" name="scoreEntryId" value={sp.scoreEntryId ?? ""} />
        <input type="hidden" name="photoId" value={sp.photoId ?? ""} />
        {fixed ? (
          <input type="hidden" name="category" value={fixed} />
        ) : (
          <label className="block"><span className="label">{t.topic}</span>
            <select name="category" defaultValue={category} className="input min-h-12 text-base">
              {choosable.map((c) => <option key={c} value={c}>{t.topics[c]}</option>)}
            </select>
          </label>
        )}
        {fixed && fixed !== "SCORE_CLARIFICATION" ? (
          <input type="hidden" name="projectId" value={projectId} />
        ) : (
          <label className="block"><span className="label">{t.project}</span>
            <select name="projectId" defaultValue={projectId} className="input min-h-12 text-base">
              <option value="">{t.noProject}</option>
              {contacts.projects.map((p) => <option key={p.projectId} value={p.projectId}>{p.projectName}</option>)}
            </select>
          </label>
        )}
        <label className="block"><span className="label">{t.subject}</span><input dir="auto" name="subject" maxLength={160} className="input min-h-12 text-base" /></label>
        <label className="block"><span className="label">{t.yourQuestion} *</span><textarea dir="auto" name="body" required rows={5} maxLength={4000} className="input text-base" /></label>
        <SubmitButton size="lg" className="w-full justify-center" pendingLabel={t.sending}>{t.send}</SubmitButton>
      </ActionForm>
    </div>
  );
}
