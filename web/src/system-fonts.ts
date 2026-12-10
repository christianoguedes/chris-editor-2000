/**
 * The fonts a caption can use: the one that comes with the editor (Work Sans)
 * and every font installed on this computer (Local Font Access API, available
 * in the app's Chromium; in a browser that does not offer it, a short list of
 * common ones). The render runs on the same computer, so a system font looks
 * the same there.
 */
import { h } from "./ui/dom.js";

const BUNDLED = ["Work Sans"];
const COMMON = ["Inter", "Arial", "Helvetica", "Roboto", "Montserrat", "Open Sans", "Poppins", "Segoe UI", "Verdana", "Impact"];

let cache: Promise<string[]> | null = null;

/** Font families, bundled first, then the system's in alphabetical order. */
export function systemFonts(): Promise<string[]> {
  cache ??= (async () => {
    const q = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
    let families: string[] = [];
    if (q) {
      try {
        families = (await q()).map((f) => f.family);
      } catch {
        // Permission refused or not available here: the common list below.
      }
    }
    if (!families.length) families = COMMON;
    const uniq = [...new Set(families)].filter((f) => !BUNDLED.includes(f)).sort((a, b) => a.localeCompare(b));
    return [...BUNDLED, ...uniq];
  })();
  return cache;
}

/** A font field: type or pick from the list (filled as soon as the fonts are known). */
export function fontInput(value: string, onChange: (family: string) => void, o: { cls?: string } = {}): HTMLElement {
  const id = `fonts-${Math.random().toString(36).slice(2, 8)}`;
  const list = h("datalist", { id });
  const input = h("input", { type: "text", value, list: id, class: o.cls ?? "", spellcheck: false, autocomplete: "off" });
  // The family shown in its own face helps choose.
  input.style.fontFamily = `"${value}", sans-serif`;
  input.addEventListener("change", () => {
    const v = input.value.trim();
    if (!v) return;
    input.style.fontFamily = `"${v}", sans-serif`;
    onChange(v);
  });
  void systemFonts().then((fonts) => list.replaceChildren(...fonts.map((f) => h("option", { value: f }))));
  return h("span", { class: "font-input" }, input, list);
}
