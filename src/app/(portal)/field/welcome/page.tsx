import { redirect } from "next/navigation";
import { Languages } from "lucide-react";
import { requireAuth } from "@/lib/server/session";
import { fieldDict, PORTAL_LANGUAGES } from "@/i18n/field";
import { chooseLanguageAction } from "../actions";

export const metadata = { title: "Language" };

/** First sign-in: the employee chooses the portal language. Labels are shown in every language. */
export default async function WelcomePage() {
  const { user } = await requireAuth();
  if (user.languageConfirmedAt) redirect("/field");
  return (
    <div className="space-y-6 pt-6 text-center">
      <Languages size={48} className="mx-auto text-ops" aria-hidden />
      {PORTAL_LANGUAGES.map((l) => (
        <p key={l.code} dir={l.dir} lang={l.code} className="text-xl font-bold text-navy-900 dark:text-white">{fieldDict(l.code).chooseLanguage}</p>
      ))}
      <form action={chooseLanguageAction} className="space-y-3">
        {PORTAL_LANGUAGES.map((l) => (
          <button key={l.code} name="lang" value={l.code} lang={l.code} dir={l.dir} className="flex min-h-16 w-full items-center justify-center rounded-xl bg-navy-900 text-xl font-semibold text-white active:scale-[0.99] dark:bg-ops">
            {l.name}
          </button>
        ))}
      </form>
      <p className="text-sm text-slate-500">{fieldDict(user.preferredLanguage).chooseLanguageHint}</p>
    </div>
  );
}
