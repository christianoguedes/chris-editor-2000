import type { Msgs } from "./types.js";

export default {
  "oauthPage.notFound": { en: "Page not found", pt: "Página não encontrada", es: "Página no encontrada", zh: "找不到页面" },
  "oauthPage.backToApp": { en: "Go back to ChrisCut.", pt: "Volte ao ChrisCut.", es: "Vuelve a ChrisCut.", zh: "请返回 ChrisCut。" },
  "oauthPage.badRequest": { en: "Invalid request", pt: "Pedido inválido", es: "Solicitud no válida", zh: "无效的请求" },
  "oauthPage.wrongState": { en: "This sign-in link is not the one ChrisCut opened. Try connecting again.", pt: "Este link de login não é o que o ChrisCut abriu. Tente conectar de novo.", es: "Este enlace de inicio de sesión no es el que abrió ChrisCut. Intenta conectar de nuevo.", zh: "此登录链接不是 ChrisCut 打开的。请重新连接。" },
  "oauthPage.canceled": { en: "Sign-in canceled", pt: "Login cancelado", es: "Inicio de sesión cancelado", zh: "已取消登录" },
  "oauthPage.canceledText": { en: "ChrisCut didn't get access to Google Drive. You can close this tab.", pt: "O ChrisCut não recebeu acesso ao Google Drive. Pode fechar esta aba.", es: "ChrisCut no recibió acceso a Google Drive. Puedes cerrar esta pestaña.", zh: "ChrisCut 未获得 Google Drive 的访问权限。可以关闭此标签页。" },
  "oauthPage.noCode": { en: "The authorization code is missing.", pt: "Faltou o código de autorização.", es: "Falta el código de autorización.", zh: "缺少授权码。" },
  "oauthPage.done": { en: "Done!", pt: "Pronto!", es: "¡Listo!", zh: "完成！" },
  "oauthPage.doneText": { en: "ChrisCut is connected to your Google Drive. You can close this tab and go back to the app.", pt: "O ChrisCut está conectado ao seu Google Drive. Pode fechar esta aba e voltar ao app.", es: "ChrisCut está conectado a tu Google Drive. Puedes cerrar esta pestaña y volver a la app.", zh: "ChrisCut 已连接到你的 Google Drive。可以关闭此标签页并返回应用。" },
  "oauthPage.failed": { en: "That didn't work", pt: "Não deu certo", es: "No funcionó", zh: "没有成功" },
  "oauthPage.failedText": { en: "{message} Go back to the app and try again.", pt: "{message} Volte ao app e tente de novo.", es: "{message} Vuelve a la app e inténtalo de nuevo.", zh: "{message} 请返回应用并重试。" },
} satisfies Msgs;
