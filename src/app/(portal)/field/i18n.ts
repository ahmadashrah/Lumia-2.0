import "server-only";
import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/server/session";
import { fieldDict, portalLang } from "@/i18n/field";

/**
 * Signed-in employee + their dictionary. Until the employee has chosen a language once,
 * every portal page sends them to the language picker first.
 */
export async function fieldContext(opts: { skipLanguageCheck?: boolean } = {}) {
  const { actor, user } = await requireAuth();
  if (!opts.skipLanguageCheck && !user.languageConfirmedAt) redirect("/field/welcome");
  const lang = portalLang(user.preferredLanguage);
  return { actor, user, t: fieldDict(lang), lang };
}

export function dateFmt(lang: string, opts: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(lang === "ar" ? "ar" : "en-CA", opts);
}
