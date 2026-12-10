import type { Msgs } from "./types.js";

export default {
  "acp.startError": { en: "could not start the agent: {message}", pt: "não consegui iniciar o agente: {message}", es: "no pude iniciar el agente: {message}", zh: "无法启动智能体：{message}" },
  "acp.exited": { en: "the agent exited (code {code})", pt: "o agente encerrou (código {code})", es: "el agente terminó (código {code})", zh: "智能体已退出（代码 {code}）" },
  "acp.notRunning": { en: "the agent is not running", pt: "o agente não está rodando", es: "el agente no se está ejecutando", zh: "智能体未运行" },
  "acp.unsupported": { en: "unsupported method: {method}", pt: "método não suportado: {method}", es: "método no compatible: {method}", zh: "不支持的方法：{method}" },
  "acp.timeout": { en: "the agent did not answer in time ({method})", pt: "o agente não respondeu a tempo ({method})", es: "el agente no respondió a tiempo ({method})", zh: "智能体未及时响应（{method}）" },
  "acp.permDelete": { en: "Delete: {path}", pt: "Apagar: {path}", es: "Borrar: {path}", zh: "删除：{path}" },
  "acp.signIn": { en: "Sign in to your {name} account (Settings › AI assistants) or enter an API key.", pt: "Entre na sua conta {name} (Configurações › Assistentes de IA) ou informe uma chave da API.", es: "Inicia sesión en tu cuenta de {name} (Configuración › Asistentes de IA) o ingresa una clave de API.", zh: "请登录你的 {name} 账户（设置 › AI 助手），或输入 API 密钥。" },
} satisfies Msgs;
