/**
 * The language of the server process (its messages, the assistant's
 * instructions): the user's setting, or the system's when "auto".
 * CHRISCUT_LOCALE stands in for the system's language (the tests run in
 * en-US); the desktop app passes the system's languages in
 * CHRISCUT_SYSTEM_LANGS (Electron knows them better than Node).
 */
import { resolveLocale, setLocale, type Locale } from "../i18n/index.js";
import type { UserSettings } from "./settings.js";

export function systemLanguages(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.CHRISCUT_LOCALE) return [env.CHRISCUT_LOCALE];
  const langs = (env.CHRISCUT_SYSTEM_LANGS ?? "").split(",").filter(Boolean);
  if (langs.length) return langs;
  const fromEnv = [env.LC_ALL, env.LC_MESSAGES, env.LANG].filter((v): v is string => !!v && v !== "C" && !v.startsWith("C."));
  return [...fromEnv, Intl.DateTimeFormat().resolvedOptions().locale];
}

/** Applies the setting now and whenever it changes. */
export function followLocaleSetting(settings: UserSettings): Locale {
  const apply = () => {
    const l = resolveLocale(settings.value.locale, systemLanguages());
    setLocale(l);
    return l;
  };
  settings.on(apply);
  return apply();
}
