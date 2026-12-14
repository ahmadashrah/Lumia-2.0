import { notFound } from "next/navigation";
import { Trophy } from "lucide-react";
import { fieldContext } from "../i18n";
import { FieldHeader } from "../back";
import { pageData } from "@/lib/server/page";
import { scoreHistory } from "@/modules/ops/scores";
import { can } from "@/modules/platform/permissions/check";

export const metadata = { title: "My score" };

export default async function FieldScore() {
  const { actor, t, lang } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const h = await pageData(() => scoreHistory(actor, actor.userId!));
  const fmt = new Intl.DateTimeFormat(lang === "ar" ? "ar" : "en-CA", { dateStyle: "medium" });
  return (
    <div dir={t.dir} lang={lang} className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.myScore} />
      <div className="card flex items-center gap-4 p-5">
        <Trophy size={40} className="text-amber-500" />
        <p className="text-4xl font-bold">{h.total}</p>
        <p className="text-slate-500">{t.points}</p>
      </div>
      <h2 className="font-semibold">{t.scoreHistory}</h2>
      <ul className="space-y-2">
        {h.entries.map((e) => (
          <li key={e.id} className={`card flex items-start gap-3 p-3 ${e.reversed ? "opacity-60" : ""}`}>
            <span className={`min-w-12 text-center text-lg font-bold ${e.points > 0 ? "text-emerald-600" : "text-red-600"}`}>{e.points > 0 ? `+${e.points}` : e.points}</span>
            <div className="flex-1 text-sm">
              <p dir="auto" className={e.reversed ? "line-through" : ""}>{e.reason}</p>
              <p className="text-xs text-slate-500">{fmt.format(e.createdAt)} · {t.by} {e.responsibleName}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
