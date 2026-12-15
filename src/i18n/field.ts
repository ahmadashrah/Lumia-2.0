/**
 * Employee portal localization. Texts live in manually maintained JSON files under ./locales
 * (no machine or AI translation). To add a language:
 *   1. copy locales/en.json to locales/<code>.json and translate every value;
 *   2. add the file to DICTS and an entry to PORTAL_LANGUAGES below.
 * A key missing from a language falls back to English (tests check en and ar are complete).
 */
import en from "./locales/en.json";
import ar from "./locales/ar.json";

export type FieldLang = "en" | "ar";
export type FieldDict = typeof en;

export const PORTAL_LANGUAGES: Array<{ code: FieldLang; name: string; dir: "ltr" | "rtl" }> = [
  { code: "en", name: "English", dir: "ltr" },
  { code: "ar", name: "العربية", dir: "rtl" },
];

const DICTS: Record<FieldLang, Partial<FieldDict>> = { en, ar };

function merge<T extends Record<string, unknown>>(base: T, over: Partial<T>): T {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(base[k] as Record<string, unknown>, v as Record<string, unknown>) : v;
  }
  return out as T;
}

export function portalLang(lang: string | null | undefined): FieldLang {
  return PORTAL_LANGUAGES.some((l) => l.code === lang) ? (lang as FieldLang) : "en";
}

export function fieldDict(lang: string | null | undefined): FieldDict {
  const code = portalLang(lang);
  return code === "en" ? en : merge(en, DICTS[code]);
}

/** Fill {placeholders} in a translated template. */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}

/** Localized message for an action error code (server messages are English-only). */
export function errorText(t: FieldDict, code?: string): string {
  return (t.errors as Record<string, string>)[code ?? ""] ?? t.errors.GENERIC;
}

/** Languages an employee may write a report in (the report is stored in the language chosen). */
export const REPORT_LANGUAGES: Array<[string, string]> = [
  ["en", "English"],
  ["ar", "العربية"],
  ["fr", "Français"],
  ["es", "Español"],
  ["pt", "Português"],
  ["other", "Other"],
];

export function languageName(code: string): string {
  return REPORT_LANGUAGES.find(([c]) => c === code)?.[1] ?? code;
}
