import Link from "next/link";
import { notFound } from "next/navigation";
import { MessageSquarePlus } from "lucide-react";
import { fieldContext, dateFmt } from "../i18n";
import { FieldHeader } from "../back";
import { pageData } from "@/lib/server/page";
import { myThreads } from "@/modules/ops/messages";
import { can } from "@/modules/platform/permissions/check";

export const metadata = { title: "Messages" };

export default async function FieldMessages() {
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const threads = await pageData(() => myThreads(actor));
  const fmt = dateFmt(lang, { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.messages} />
      <p className="text-sm text-slate-600 dark:text-slate-300">{t.messagesHint}</p>
      <Link href="/field/messages/new" className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-navy-900 font-semibold text-white dark:bg-ops">
        <MessageSquarePlus aria-hidden /> {t.newMessage}
      </Link>
      {threads.length === 0 ? (
        <p className="card p-5 text-center text-slate-600 dark:text-slate-300">{t.noMessages}</p>
      ) : (
        <ul className="space-y-2">
          {threads.map((th) => (
            <li key={th.id}>
              <Link href={`/field/messages/${th.id}`} className="card flex min-h-16 items-start gap-3 p-3">
                <div className="flex-1">
                  <p className="text-xs text-slate-600 dark:text-slate-300">{t.topics[th.category]}</p>
                  <p dir="auto" className={th.unread ? "font-bold" : "font-medium"}>{th.subject}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{fmt.format(th.lastMessageAt)}{th.status === "CLOSED" ? ` · ${t.closed}` : ""}</p>
                </div>
                {th.unread && <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">{t.unread}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
