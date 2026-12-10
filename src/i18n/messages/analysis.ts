import type { Msgs } from "./types.js";

export default {
  "analysis.claudeError": { en: "Claude error", pt: "erro do Claude", es: "error de Claude", zh: "Claude 出错" },
  "analysis.badFormat": { en: "Claude answered in an invalid format twice: {detail}", pt: "O Claude respondeu num formato inválido duas vezes: {detail}", es: "Claude respondió en un formato no válido dos veces: {detail}", zh: "Claude 连续两次以无效格式回复：{detail}" },
  "analysis.noSpeech": { en: "There is no speech in the transcription.", pt: "Não há fala na transcrição.", es: "No hay habla en la transcripción.", zh: "转录中没有语音。" },
} satisfies Msgs;
