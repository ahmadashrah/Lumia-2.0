import { cookies } from "next/headers";
import Link from "next/link";
import { Check, KeyRound, LogOut } from "lucide-react";
import { fieldContext } from "../i18n";
import { PORTAL_LANGUAGES } from "@/i18n/field";
import { ActionForm } from "@/components/client/action-form";
import { ThemeChoice } from "@/components/client/field/theme-choice";
import { logoutAction } from "@/app/login/actions";
import { setLanguageAction } from "../actions";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const { user, t, lang } = await fieldContext();
  const theme = (await cookies()).get("lumia_theme")?.value === "dark" ? "dark" : "light";
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-navy-900 dark:text-white">{t.profile}</h1>
      <section className="card p-4">
        <p className="text-lg font-semibold" dir="auto">{user.name}</p>
        <p className="text-sm text-slate-600 dark:text-slate-300"><span className="text-slate-500">{t.email}: </span><span dir="ltr">{user.email}</span></p>
        {user.phone && <p className="text-sm text-slate-600 dark:text-slate-300"><span className="text-slate-500">{t.phone}: </span><span dir="ltr">{user.phone}</span></p>}
      </section>
      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">{t.languageSetting}</h2>
        <ActionForm action={setLanguageAction} className="grid grid-cols-2 gap-3">
          {PORTAL_LANGUAGES.map((l) => (
            <button key={l.code} name="lang" value={l.code} lang={l.code} dir={l.dir} aria-pressed={lang === l.code} className={`flex min-h-14 items-center justify-center gap-2 rounded-xl text-lg font-semibold ${lang === l.code ? "bg-ops text-white" : "bg-white ring-1 ring-slate-300 dark:bg-navy-800 dark:ring-navy-700"}`}>
              {lang === l.code && <Check size={20} aria-hidden />} {l.name}
            </button>
          ))}
        </ActionForm>
      </section>
      <section className="card space-y-3 p-4">
        <h2 className="font-semibold">{t.appearance}</h2>
        <ThemeChoice initial={theme} labels={{ light: t.light, dark: t.dark }} />
      </section>
      <Link href="/field/profile/password" className="card flex min-h-14 items-center gap-3 p-4 font-semibold"><KeyRound size={22} aria-hidden /> {t.changePassword}</Link>
      <form action={logoutAction}>
        <button className="card flex min-h-14 w-full items-center gap-3 p-4 font-semibold text-red-700 dark:text-red-400"><LogOut size={22} aria-hidden /> {t.signOut}</button>
      </form>
    </div>
  );
}
