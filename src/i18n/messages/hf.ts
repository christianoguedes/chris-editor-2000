import type { Msgs } from "./types.js";

export default {
  "hf.noId": { en: "not a HyperFrames composition: the element with data-composition-id is missing", pt: "não é uma composição HyperFrames: falta o elemento com data-composition-id", es: "no es una composición HyperFrames: falta el elemento con data-composition-id", zh: "不是 HyperFrames 合成：缺少带 data-composition-id 的元素" },
  "hf.noSize": { en: "HyperFrames composition without data-width/data-height", pt: "composição HyperFrames sem data-width/data-height", es: "composición HyperFrames sin data-width/data-height", zh: "HyperFrames 合成缺少 data-width/data-height" },
  "hf.noDuration": { en: "HyperFrames composition without data-duration", pt: "composição HyperFrames sem data-duration", es: "composición HyperFrames sin data-duration", zh: "HyperFrames 合成缺少 data-duration" },
  "hf.notConfigured": { en: "HyperFrames is not set up in this editor", pt: "o HyperFrames não está configurado neste editor", es: "HyperFrames no está configurado en este editor", zh: "此编辑器尚未设置 HyperFrames" },
  "hf.failed": { en: "HyperFrames failed ({code}): {message}", pt: "HyperFrames falhou ({code}): {message}", es: "HyperFrames falló ({code}): {message}", zh: "HyperFrames 失败（{code}）：{message}" },
} satisfies Msgs;
