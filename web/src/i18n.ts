/**
 * The pages' language: asked to the server before the page's code loads
 * (boot-*.ts), so every t() — even in module-level constants — already sees
 * it. Changing the language reloads the page. Static HTML marks its texts
 * with data-i18n (text) and data-i18n-<attr> (title, placeholder, aria-label,
 * data-tip), filled by translateDom().
 */
import { getLocale, isLocale, setLocale, t, type MessageKey } from "../../src/i18n/index.js";

export * from "../../src/i18n/index.js";

const ATTRS = ["title", "placeholder", "aria-label", "data-tip", "data-key", "alt"];

export async function initI18n(): Promise<void> {
  try {
    const r = await fetch("/api/locale");
    const { locale } = (await r.json()) as { locale?: string };
    if (isLocale(locale)) setLocale(locale);
  } catch {
    /* no server (tests of isolated pieces): stays in English */
  }
  document.documentElement.lang = getLocale();
  translateDom(document);
}

export function translateDom(root: ParentNode): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-i18n]")) el.textContent = t(el.dataset.i18n as MessageKey);
  for (const a of ATTRS) {
    for (const el of root.querySelectorAll<HTMLElement>(`[data-i18n-${a}]`)) el.setAttribute(a, t(el.getAttribute(`data-i18n-${a}`) as MessageKey));
  }
  if (document.title && root === document) {
    const k = document.querySelector("title")?.dataset.i18n;
    if (k) document.title = t(k as MessageKey);
  }
}
