import Link from "next/link";
import { Languages } from "lucide-react";
import { fmt, languageName, type FieldDict } from "@/i18n/field";

/** Large, icon-first shortcut used across the employee portal (min. 96px tall touch target). */
export function BigButton({ href, icon, label, tone = "plain", badge }: { href: string; icon: React.ReactNode; label: string; tone?: "primary" | "dark" | "done" | "plain"; badge?: number }) {
  const tones = {
    primary: "bg-ops text-white",
    dark: "bg-navy-900 text-white dark:bg-navy-700",
    done: "bg-emerald-700 text-white",
    plain: "bg-white text-navy-900 ring-1 ring-slate-300 dark:bg-navy-800 dark:text-white dark:ring-navy-700",
  };
  return (
    <Link href={href} className={`relative flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl p-3 text-center text-base font-semibold shadow-sm active:scale-[0.98] ${tones[tone]}`}>
      {icon}
      <span>{label}</span>
      {badge ? <span className="absolute top-2 end-2 min-w-6 rounded-full bg-red-600 px-1.5 text-sm leading-6 text-white">{badge}</span> : null}
    </Link>
  );
}

/** Shown when translated project content does not exist: the original is displayed and clearly marked. */
export function MissingTranslation({ t, original }: { t: FieldDict; original: string }) {
  return (
    <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-navy-800 dark:text-slate-300">
      <Languages size={14} aria-hidden /> {fmt(t.translationMissing, { lang: languageName(original) })}
    </p>
  );
}

/** Text in the employee's language, or the original with the missing-translation marker. */
export function LocalizedText({ value, t, className = "" }: { value: { text: string | null; missing: boolean; originalLanguage: string }; t: FieldDict; className?: string }) {
  if (!value.text) return null;
  return (
    <div className={className}>
      <p dir="auto" lang={value.missing ? value.originalLanguage : undefined} className="whitespace-pre-line">{value.text}</p>
      {value.missing && <MissingTranslation t={t} original={value.originalLanguage} />}
    </div>
  );
}

export function StaffRole({ role, t }: { role: "MANAGER" | "SUPERINTENDENT"; t: FieldDict }) {
  return <>{role === "SUPERINTENDENT" ? t.superintendent : t.siteManager}</>;
}
