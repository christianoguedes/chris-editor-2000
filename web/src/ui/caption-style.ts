/**
 * Caption look of a transcription: animation (cards), the settings of the
 * chosen animation, font, size and words per phrase. Used by the
 * transcription screen, where the person sees the result in its preview
 * before putting it on the timeline.
 */
import { CAPTION_ANIMATIONS, CAPTION_PARAM_LABEL, type CaptionParam } from "../../../src/core/captions.js";
import type { SubtitleStyle } from "../../../src/schema/project.js";
import { h } from "./dom.js";
import { t } from "../../../src/i18n/index.js";

export const CAPTION_FONTS = ["Work Sans", "Inter", "Montserrat", "Poppins", "Roboto", "Open Sans", "Arial", "Impact"];

/** Builds the controls; `change` gets only the fields that changed. */
export function captionStyleControls(st: SubtitleStyle, change: (patch: Partial<SubtitleStyle>) => void): HTMLElement {
  const cards = h(
    "div",
    { class: "cs-anims" },
    ...[{ id: "none" as const, label: t("captionStyle.noAnimation"), hint: t("captionStyle.noAnimationHint") }, ...CAPTION_ANIMATIONS].map((a) =>
      h(
        "button",
        {
          class: `cs-anim${st.animation === a.id ? " on" : ""}`,
          "data-anim": a.id,
          "data-tip": a.hint,
          onclick: () => change({ animation: a.id }),
        },
        h("span", { class: `cs-demo d-${a.id}` }, h("i", {}, "Aa"), h("i", {}, "Bb"), h("i", {}, "Cc")),
        h("span", { class: "cs-name" }, a.label),
      ),
    ),
  );
  const params = CAPTION_ANIMATIONS.find((a) => a.id === st.animation)?.params ?? [];
  const param = (name: CaptionParam): HTMLElement => {
    if (name === "highlightColor" || name === "boxColor") {
      const input = h("input", { type: "color", value: st[name].toLowerCase(), "data-param": name });
      input.addEventListener("change", () => change({ [name]: input.value.toUpperCase() }));
      return h("label", { class: "f" }, h("span", {}, CAPTION_PARAM_LABEL[name]), input);
    }
    const pct = name === "dimOpacity";
    const value = pct ? Math.round(st.dimOpacity * 100) : Math.round(st.emphasisScale * 100);
    const range = h("input", { type: "range", min: pct ? "0" : "100", max: pct ? "100" : "250", step: "5", value: String(value), "data-param": name });
    const out = h("em", {}, `${value}%`);
    range.addEventListener("input", () => (out.textContent = `${range.value}%`));
    range.addEventListener("change", () => change({ [name]: Number(range.value) / 100 }));
    return h("label", { class: "f slider" }, h("span", {}, CAPTION_PARAM_LABEL[name]), range, out);
  };

  const font = h("select", { class: "cs-font" }, ...[...new Set([st.fontFamily, ...CAPTION_FONTS])].map((f) => h("option", { value: f, selected: f === st.fontFamily }, f)));
  font.addEventListener("change", () => change({ fontFamily: font.value }));
  const size = h("input", { type: "range", min: "24", max: "180", step: "1", value: String(Math.round(st.fontSize)), class: "cs-size" });
  const sizeOut = h("em", {}, `${Math.round(st.fontSize)} px`);
  size.addEventListener("input", () => (sizeOut.textContent = `${size.value} px`));
  size.addEventListener("change", () => change({ fontSize: Number(size.value) }));
  const words = h("input", { type: "range", min: "1", max: "8", step: "1", value: String(st.wordsPerGroup), class: "cs-words" });
  const wordsOut = h("em", {}, String(st.wordsPerGroup));
  words.addEventListener("input", () => (wordsOut.textContent = words.value));
  words.addEventListener("change", () => change({ wordsPerGroup: Number(words.value) }));
  const color = h("input", { type: "color", value: st.color.toLowerCase() });
  color.addEventListener("change", () => change({ color: color.value.toUpperCase() }));

  return h(
    "div",
    { class: "cs" },
    h("div", { class: "cs-label" }, t("captionStyle.animation")),
    cards,
    params.length ? h("div", { class: "cs-params" }, ...params.map(param)) : null,
    h("div", { class: "cs-label" }, t("captionStyle.text")),
    h("label", { class: "f" }, h("span", {}, t("captionStyle.font")), font),
    h("label", { class: "f slider" }, h("span", {}, t("captionStyle.size")), size, sizeOut),
    h("label", { class: "f" }, h("span", {}, t("captionStyle.color")), color),
    st.animation !== "none" ? h("label", { class: "f slider" }, h("span", {}, t("captionStyle.wordsPerLine")), words, wordsOut) : null,
  );
}
