import type { Msgs } from "./types.js";

export default {
  "transcribeSrv.onlyAv": { en: "only videos and audio files can be transcribed", pt: "só dá para transcrever vídeos e áudios", es: "solo se pueden transcribir videos y audios", zh: "只能转录视频和音频" },
  "transcribeSrv.fileMissing": { en: "the file of \"{assetId}\" was not found", pt: "o arquivo de \"{assetId}\" não foi encontrado", es: "no se encontró el archivo de \"{assetId}\"", zh: "找不到“{assetId}”的文件" },
  "transcribeSrv.noAudio": { en: "this file has no audio", pt: "esse arquivo não tem áudio", es: "este archivo no tiene audio", zh: "此文件没有音频" },
  "transcribeSrv.running": { en: "this video's transcription is still running", pt: "a transcrição desse vídeo ainda está rodando", es: "la transcripción de este video todavía se está ejecutando", zh: "此视频的转录仍在进行中" },
  "transcribeSrv.notYet": { en: "this video has not been transcribed yet", pt: "esse vídeo ainda não foi transcrito", es: "este video todavía no se transcribió", zh: "此视频尚未转录" },
  "transcribeSrv.stageAudio": { en: "Extracting the audio", pt: "Extraindo o áudio", es: "Extrayendo el audio", zh: "正在提取音频" },
  "transcribeSrv.stageStt": { en: "Transcribing (ElevenLabs)", pt: "Transcrevendo (ElevenLabs)", es: "Transcribiendo (ElevenLabs)", zh: "正在转录（ElevenLabs）" },
  "transcribeSrv.stageAnalysis": { en: "Analyzing with Claude", pt: "Analisando com o Claude", es: "Analizando con Claude", zh: "正在用 Claude 分析" },
} satisfies Msgs;
