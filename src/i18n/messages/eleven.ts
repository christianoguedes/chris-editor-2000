import type { Msgs } from "./types.js";

export default {
  "eleven.noKey": { en: "No ElevenLabs key set up. Add one in ⚙ Settings → Transcription.", pt: "Nenhuma chave do ElevenLabs configurada. Adicione uma em ⚙ Configurações → Transcrição.", es: "No hay ninguna clave de ElevenLabs configurada. Agrega una en ⚙ Configuración → Transcripción.", zh: "尚未设置 ElevenLabs 密钥。请在 ⚙ 设置 → 转录 中添加。" },
  "eleven.noCredits": { en: "no credits", pt: "sem créditos", es: "sin créditos", zh: "额度不足" },
  "eleven.noStt": { en: "the key has no permission for Speech to Text", pt: "a chave não tem permissão para Speech to Text", es: "la clave no tiene permiso para Speech to Text", zh: "此密钥没有 Speech to Text 权限" },
  "eleven.invalid": { en: "invalid key", pt: "chave inválida", es: "clave no válida", zh: "密钥无效" },
  "eleven.noPerm": { en: "no permission{message}", pt: "sem permissão{message}", es: "sin permiso{message}", zh: "没有权限{message}" },
  "eleven.rate": { en: "usage limit reached (too many transcriptions at once); try later", pt: "limite de uso atingido (muitas transcrições ao mesmo tempo); tente mais tarde", es: "se alcanzó el límite de uso (demasiadas transcripciones a la vez); inténtalo más tarde", zh: "已达到使用上限（同时转录的任务过多）；请稍后再试" },
  "eleven.server": { en: "ElevenLabs is having problems (HTTP {status})", pt: "a ElevenLabs está com problemas (HTTP {status})", es: "ElevenLabs tiene problemas (HTTP {status})", zh: "ElevenLabs 出现问题（HTTP {status}）" },
  "eleven.refused": { en: "ElevenLabs refused the request (HTTP {status}{message})", pt: "a ElevenLabs recusou o pedido (HTTP {status}{message})", es: "ElevenLabs rechazó la solicitud (HTTP {status}{message})", zh: "ElevenLabs 拒绝了请求（HTTP {status}{message}）" },
  "eleven.error": { en: "Transcription: {message}", pt: "Transcrição: {message}", es: "Transcripción: {message}", zh: "转录：{message}" },
  "eleven.allFailed": { en: "No ElevenLabs key worked ({errors}). Check them in ⚙ Settings → Transcription.", pt: "Nenhuma chave da ElevenLabs funcionou ({errors}). Confira em ⚙ Configurações → Transcrição.", es: "Ninguna clave de ElevenLabs funcionó ({errors}). Revísalas en ⚙ Configuración → Transcripción.", zh: "所有 ElevenLabs 密钥都无法使用（{errors}）。请在 ⚙ 设置 → 转录 中检查。" },
  "eleven.validNoRead": { en: "valid key (no permission to read the credits)", pt: "chave válida (sem permissão para ler os créditos)", es: "clave válida (sin permiso para leer los créditos)", zh: "密钥有效（无权读取额度）" },
  "eleven.credits": { en: "{left} credits left of {total}{plan}", pt: "{left} créditos restantes de {total}{plan}", es: "{left} créditos restantes de {total}{plan}", zh: "剩余额度 {left} / {total}{plan}" },
  "eleven.plan": { en: " ({tier} plan)", pt: " (plano {tier})", es: " (plan {tier})", zh: "（{tier} 套餐）" },
} satisfies Msgs;
