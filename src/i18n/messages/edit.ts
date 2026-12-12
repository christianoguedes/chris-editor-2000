import type { Msgs } from "./types.js";

export default {
  "edit.noClip": { en: "clip \"{id}\" does not exist", pt: "clip \"{id}\" não existe", es: "el clip \"{id}\" no existe", zh: "片段“{id}”不存在" },
  "edit.speedVideoOnly": { en: "Speed only applies to video and audio clips", pt: "A velocidade só vale para clipes de vídeo e de áudio", es: "La velocidad solo se aplica a clips de video y de audio", zh: "速度仅适用于视频和音频片段" },
  "edit.noAsset": { en: "asset \"{assetId}\" does not exist", pt: "asset \"{assetId}\" não existe", es: "el asset \"{assetId}\" no existe", zh: "素材“{assetId}”不存在" },
  "edit.trackN": { en: "Track {n}", pt: "Trilha {n}", es: "Pista {n}", zh: "轨道 {n}" },
  "edit.noTrackId": { en: "track \"{id}\" does not exist", pt: "trilha \"{id}\" não existe", es: "la pista \"{id}\" no existe", zh: "轨道“{id}”不存在" },
  "edit.noCaption": { en: "caption {index} does not exist", pt: "legenda {index} não existe", es: "el subtítulo {index} no existe", zh: "字幕 {index} 不存在" },
  "edit.newCaption": { en: "New caption", pt: "Nova legenda", es: "Nuevo subtítulo", zh: "新字幕" },
} satisfies Msgs;
