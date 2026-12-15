import Link from "next/link";
import { notFound } from "next/navigation";
import { MessageCircleQuestion, Trophy } from "lucide-react";
import { fieldContext, dateFmt } from "../i18n";
import { FieldHeader } from "../back";
import { pageData } from "@/lib/server/page";
import { scoreHistory } from "@/modules/ops/scores";
import { can } from "@/modules/platform/permissions/check";

export const metadata = { title: "My points" };

/** The employee's own points only. Read-only: no rankings, no comparison with others. */
export default async function FieldScore() {
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const h = await pageData(() => scoreHistory(actor, actor.userId!));
  const fmt = dateFmt(lang, { dateStyle: "medium" });
  const num = new Intl.NumberFormat(lang === "ar" ? "ar" : "en-CA", { signDisplay: "exceptZero" });
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.myPoints} />
      <div className="card p-5">
        <div className="flex items-center gap-4">
          <Trophy size={40} className="text-amber-500" aria-hidden />
          <div>
            <p className="text-sm text-slate-600 dark:text-slate-300">{t.totalPoints}</p>
            <p className="text-4xl font-bold">{num.format(h.total).replace(/^\+/, "")}</p>
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-center">
          <div className="rounded-lg bg-emerald-50 p-3 dark:bg-emerald-500/10"><dt className="text-sm">{t.earned}</dt><dd className="text-2xl font-bold text-emerald-700 dark:text-emerald-300">{num.format(h.earned)}</dd></div>
          <div className="rounded-lg bg-red-50 p-3 dark:bg-red-500/10"><dt className="text-sm">{t.deducted}</dt><dd className="text-2xl font-bold text-red-700 dark:text-red-300">{h.deducted === 0 ? "0" : num.format(h.deducted)}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">{t.pointsPrivate}</p>
      </div>
      <h2 className="font-semibold">{t.scoreHistory}</h2>
      {h.entries.length === 0 ? (
        <p className="card p-5 text-center text-slate-600 dark:text-slate-300">{t.noPoints}</p>
      ) : (
        <ul className="space-y-2">
          {h.entries.map((e) => (
            <li key={e.id} className="card p-3">
              <div className="flex items-start gap-3">
                <span className={`min-w-14 text-center text-xl font-bold ${e.points > 0 ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"} ${e.reversed ? "line-through opacity-60" : ""}`}>{num.format(e.points)}</span>
                <div className="flex-1 space-y-0.5 text-sm">
                  {e.reversesEntryId && <p className="text-xs font-semibold uppercase text-slate-600 dark:text-slate-300">{t.reversal}</p>}
                  <p dir="auto" className={e.reversed ? "line-through" : ""}>{e.reason}</p>
                  {e.reversed && <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">{t.reversedNote}</p>}
                  <p className="text-xs text-slate-600 dark:text-slate-300">{fmt.format(e.createdAt)} · {t.issuedBy} <span dir="auto">{e.responsibleName}</span></p>
                  {e.projectName && <p className="text-xs text-slate-600 dark:text-slate-300">{t.project}: <span dir="auto">{e.projectName}</span></p>}
                </div>
              </div>
              <Link
                href={e.question ? `/field/messages/${e.question.id}` : `/field/messages/new?category=SCORE_CLARIFICATION&scoreEntryId=${e.id}`}
                className="mt-2 flex min-h-11 items-center justify-center gap-2 rounded-lg text-sm font-semibold text-ops ring-1 ring-slate-200 dark:ring-navy-700"
              >
                <MessageCircleQuestion size={16} aria-hidden /> {e.question ? t.viewQuestion : t.askAboutThis}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
