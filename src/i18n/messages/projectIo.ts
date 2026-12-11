import type { Msgs } from "./types.js";

export default {
  "projectIo.none": { en: "no project (*{ext} or {legacy}) in {dir}", pt: "nenhum projeto (*{ext} ou {legacy}) em {dir}", es: "ningún proyecto (*{ext} o {legacy}) en {dir}", zh: "{dir} 中没有项目（*{ext} 或 {legacy}）" },
  "docVersion.tooNew": {
    en: "This project was saved by a newer ChrisCut (project format {doc}; this version opens up to {app}). Update ChrisCut to open it: {url}",
    pt: "Este projeto foi salvo por um ChrisCut mais novo (formato do projeto {doc}; esta versão abre até o {app}). Atualize o ChrisCut para abri-lo: {url}",
    es: "Este proyecto se guardó con un ChrisCut más nuevo (formato del proyecto {doc}; esta versión abre hasta el {app}). Actualiza ChrisCut para abrirlo: {url}",
    zh: "此项目由更新版本的 ChrisCut 保存（项目格式 {doc}；当前版本最高支持 {app}）。请更新 ChrisCut 后再打开：{url}",
  },
  "docVersion.tooOld": {
    en: "This project uses an old project format ({doc}) that this version of ChrisCut no longer opens (oldest supported: {min}).",
    pt: "Este projeto usa um formato antigo ({doc}) que esta versão do ChrisCut não abre mais (o mais antigo aceito: {min}).",
    es: "Este proyecto usa un formato antiguo ({doc}) que esta versión de ChrisCut ya no abre (el más antiguo admitido: {min}).",
    zh: "此项目使用旧的项目格式（{doc}），当前版本的 ChrisCut 已不再支持（最低支持：{min}）。",
  },
  "docVersion.title": { en: "Update ChrisCut", pt: "Atualize o ChrisCut", es: "Actualiza ChrisCut", zh: "请更新 ChrisCut" },
  "docVersion.download": { en: "Download the update", pt: "Baixar a atualização", es: "Descargar la actualización", zh: "下载更新" },
  "docVersion.cancel": { en: "Not now", pt: "Agora não", es: "Ahora no", zh: "以后再说" },
} satisfies Msgs;
