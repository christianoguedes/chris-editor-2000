import type { Msgs } from "./types.js";

export default {
  "remotionSeq.readOnly": { en: "Read-only: Remotion animations are code. Change it in the code editor or ask the assistant.", pt: "Somente leitura: animações Remotion são código. Mude no editor de código ou peça ao assistente.", es: "Solo lectura: las animaciones de Remotion son código. Cámbiala en el editor de código o pídeselo al asistente.", zh: "只读：Remotion 动画是代码。请在代码编辑器中修改或让助手修改。" },
  "remotionSeq.callAt": { en: "Read-only: computed by the code at {where}.", pt: "Somente leitura: calculado pelo código em {where}.", es: "Solo lectura: calculado por el código en {where}.", zh: "只读：由 {where} 处的代码计算。" },
  "remotionSeq.callUnknown": { en: "Read-only: computed by the animation's code.", pt: "Somente leitura: calculado pelo código da animação.", es: "Solo lectura: calculado por el código de la animación.", zh: "只读：由动画代码计算。" },
  "remotionSeq.warning": { en: "Remotion animation: the sequence is shown read-only (tracks, sounds and keyframes read from the code).", pt: "Animação Remotion: a sequência aparece somente para leitura (trilhas, sons e keyframes lidos do código).", es: "Animación de Remotion: la secuencia se muestra solo para lectura (pistas, sonidos y fotogramas clave leídos del código).", zh: "Remotion 动画：序列以只读方式显示（轨道、声音和关键帧从代码中读取）。" },
  "remotionSeq.value": { en: "value", pt: "valor", es: "valor", zh: "值" },

} satisfies Msgs;
