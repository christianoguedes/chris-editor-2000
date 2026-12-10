import type { Msgs } from "./types.js";

export default {
  "renderSrv.outside": { en: "clip \"{id}\" is completely outside the frame — not drawn", pt: "clip \"{id}\" is completely outside the frame — not drawn", es: "el clip \"{id}\" está totalmente fuera del cuadro; no se dibuja", zh: "片段“{id}”完全在画面之外，未绘制" },
  "renderSrv.noSound": { en: "clip \"{id}\": sound \"{src}\" of the animation not found — left out", pt: "clip \"{id}\": sound \"{src}\" of the animation not found — left out", es: "clip \"{id}\": no se encontró el sonido \"{src}\" de la animación; se omitió", zh: "片段“{id}”：找不到动画的声音“{src}”，已略过" },
  "renderSrv.nothing": { en: "nothing to render: the project has no clips or captions", pt: "nothing to render: the project has no clips or subtitles", es: "nada que renderizar: el proyecto no tiene clips ni subtítulos", zh: "没有可渲染的内容：项目中没有片段或字幕" },
  "renderSrv.stageAnimations": { en: "animations", pt: "animações", es: "animaciones", zh: "动画" },
} satisfies Msgs;
