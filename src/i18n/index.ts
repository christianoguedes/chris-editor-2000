/**
 * Translations of everything the app shows: the web UI, the server's
 * messages, the desktop app's menus and dialogs. Pure TypeScript (the browser
 * uses it too). One language per process or page: the server and the desktop
 * app follow the user's setting (settings.locale, "auto" = the system's
 * language), the pages ask the server which one at start (web/src/i18n.ts).
 *
 * Messages live in ./messages/<area>.ts, each key with its four languages side
 * by side (a missing translation does not compile). Placeholders are {name};
 * plurals are keys ending in .one/.other (tn picks one with Intl.PluralRules).
 */
import { MESSAGES, type MessageKey, type PluralKey } from "./messages/index.js";

export type { MessageKey, PluralKey };
export type Locale = "en-US" | "pt-BR" | "es" | "zh-CN";
type Field = "en" | "pt" | "es" | "zh";
const FIELD: Record<Locale, Field> = { "en-US": "en", "pt-BR": "pt", es: "es", "zh-CN": "zh" };

/** The languages offered, each named in itself. */
export const LOCALES: { id: Locale; name: string }[] = [
  { id: "en-US", name: "English (US)" },
  { id: "pt-BR", name: "Português (Brasil)" },
  { id: "es", name: "Español" },
  { id: "zh-CN", name: "简体中文" },
];
export const DEFAULT_LOCALE: Locale = "en-US";

let current: Locale = DEFAULT_LOCALE;
const listeners = new Set<(l: Locale) => void>();

export function isLocale(v: unknown): v is Locale {
  return LOCALES.some((l) => l.id === v);
}

export function getLocale(): Locale {
  return current;
}

export function setLocale(l: Locale): void {
  if (l === current) return;
  current = l;
  for (const fn of listeners) fn(l);
}

export function onLocaleChange(fn: (l: Locale) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The setting ("auto" or a locale) and the system's preferred languages → the language to use. */
export function resolveLocale(pref: string | undefined, system: readonly string[] = []): Locale {
  if (isLocale(pref)) return pref;
  for (const tag of system) {
    const lang = tag.toLowerCase().replace("_", "-").split("-")[0];
    if (lang === "en") return "en-US";
    if (lang === "pt") return "pt-BR";
    if (lang === "es") return "es";
    if (lang === "zh") return "zh-CN";
  }
  return DEFAULT_LOCALE;
}

export type Params = Record<string, string | number | null | undefined>;

function fill(text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k] ?? "") : m));
}

/** The text of a key in the current language (English if missing), with {placeholders} filled. */
export function t(key: MessageKey, params?: Params): string {
  const m = MESSAGES[key] as Record<Field, string> | undefined;
  if (!m) return key;
  return fill(m[FIELD[current]] || m.en, params);
}

/** Plural: tn("x.count", n) uses "x.count.one" or "x.count.other"; {n} is the number, formatted. */
export function tn(key: PluralKey, n: number, params?: Params): string {
  const cat = new Intl.PluralRules(current).select(n);
  const k = (cat === "one" && `${key}.one` in MESSAGES ? `${key}.one` : `${key}.other`) as MessageKey;
  return t(k, { n: fmtNumber(n), ...params });
}

/** A key's text in a given language (tests, and the language picker). */
export function tIn(locale: Locale, key: MessageKey, params?: Params): string {
  const m = MESSAGES[key] as Record<Field, string> | undefined;
  return m ? fill(m[FIELD[locale]] || m.en, params) : key;
}

export function fmtNumber(n: number, o?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(current, o).format(n);
}

export function fmtDate(d: Date | number, o?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(current, o).format(d);
}

/** The language's name in English, for the assistant's instructions ("answer in …"). */
export function localeEnglishName(l: Locale = current): string {
  return { "en-US": "English", "pt-BR": "Brazilian Portuguese", es: "Spanish", "zh-CN": "Simplified Chinese" }[l];
}
