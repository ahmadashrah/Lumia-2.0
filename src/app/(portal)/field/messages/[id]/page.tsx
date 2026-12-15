import { notFound } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { fieldContext, dateFmt } from "../../i18n";
import { FieldHeader } from "../../back";
import { pageData } from "@/lib/server/page";
import { getThread } from "@/modules/ops/messages";
import { can } from "@/modules/platform/permissions/check";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { postMessageAction } from "../../actions";

export const metadata = { title: "Conversation" };

export default async function FieldThread({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sent?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const th = await pageData(() => getThread(actor, id));
  if (th.side !== "employee") notFound();
  const fmt = dateFmt(lang, { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={th.thread.subject} sub={`${t.topics[th.thread.category]}${th.project ? ` · ${th.project.name}` : ""}`} href="/field/messages" />
      {sp.sent && (
        <p role="status" className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
          <CheckCircle2 size={18} aria-hidden /> {th.thread.category === "PLAN_QUESTION" ? t.clarificationSent : t.messageSent}
        </p>
      )}
      <ol className="space-y-3" aria-label={t.messages}>
        {th.messages.map((m) => (
          <li key={m.id} className={`max-w-[85%] rounded-2xl p-3 ${m.mine ? "ms-auto bg-navy-900 text-white dark:bg-ops" : "me-auto bg-white ring-1 ring-slate-200 dark:bg-navy-800 dark:ring-navy-700"}`}>
            <p className={`text-xs ${m.mine ? "text-white/80" : "text-slate-600 dark:text-slate-300"}`}><span dir="auto">{m.mine ? t.you : m.authorName}</span> · {fmt.format(m.createdAt)}</p>
            <p dir="auto" className="whitespace-pre-line">{m.body}</p>
          </li>
        ))}
      </ol>
      {th.thread.status === "OPEN" ? (
        <ActionForm action={postMessageAction} resetOnSuccess className="card space-y-3 p-4">
          <input type="hidden" name="threadId" value={th.thread.id} />
          <label className="block"><span className="label">{t.reply}</span><textarea dir="auto" name="body" required rows={3} maxLength={4000} className="input text-base" /></label>
          <SubmitButton size="lg" className="w-full justify-center" pendingLabel={t.sending}>{t.send}</SubmitButton>
        </ActionForm>
      ) : (
        <p className="card p-4 text-sm">{t.threadClosed}</p>
      )}
    </div>
  );
}
