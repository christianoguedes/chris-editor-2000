import type { Msgs } from "./types.js";

export default {
  "exportSrv.missing": { en: "\"{label}\": file not found ({src}); the exported project still points to it.", pt: "\"{label}\": arquivo não encontrado ({src}); o projeto exportado continua apontando para ele.", es: "\"{label}\": archivo no encontrado ({src}); el proyecto exportado sigue apuntando a él.", zh: "“{label}”：找不到文件（{src}）；导出的项目仍指向它。" },
  "exportSrv.part": { en: "{label} (part {n})", pt: "{label} (trecho {n})", es: "{label} (fragmento {n})", zh: "{label}（片段 {n}）" },
  "exportSrv.notTaken": { en: "{label} won't be taken: {files} used on the timeline keep pointing to the original path on this computer.", pt: "{label} não serão levados: {files} arquivo(s) usados na timeline continuam apontando para o caminho original neste computador.", es: "{label} no se llevarán: {files} usados en la línea de tiempo siguen apuntando a la ruta original en esta computadora.", zh: "{label} 不会被带走：时间线上使用的 {files} 仍指向这台电脑上的原始路径。" },
  "exportSrv.transcripts": { en: "The transcriptions refer to the original files: with the media trimmed, their timings don't match the parts.", pt: "As transcrições se referem aos arquivos originais: com as mídias cortadas, os tempos delas não batem com os trechos.", es: "Las transcripciones se refieren a los archivos originales: con los medios recortados, sus tiempos no coinciden con los fragmentos.", zh: "转录对应的是原始文件：媒体被裁剪后，转录时间与片段不一致。" },
  "exportSrv.name": { en: "{name} - exported", pt: "{name} - exportado", es: "{name} - exportado", zh: "{name} - 已导出" },
  "exportSrv.chooseDest": { en: "choose a destination folder (full path)", pt: "escolha uma pasta de destino (caminho completo)", es: "elige una carpeta de destino (ruta completa)", zh: "请选择目标文件夹（完整路径）" },
  "exportSrv.preparing": { en: "Preparing{detail}", pt: "Preparando{detail}", es: "Preparando{detail}", zh: "正在准备{detail}" },
} satisfies Msgs;
