import type { Msgs } from "./types.js";

export default {
  "skills.notFound": { en: "no skill named \"{name}\" (list_skills lists them)", pt: "nenhuma skill chamada \"{name}\" (list_skills lista as que existem)", es: "ninguna skill llamada \"{name}\" (list_skills las lista)", zh: "没有名为“{name}”的技能（list_skills 会列出可用技能）" },
  "skills.outside": { en: "that path is outside the skill's folder", pt: "esse caminho fica fora da pasta da skill", es: "esa ruta está fuera de la carpeta de la skill", zh: "该路径在技能文件夹之外" },
  "skills.noFile": { en: "the skill \"{name}\" has no file \"{file}\"", pt: "a skill \"{name}\" não tem o arquivo \"{file}\"", es: "la skill \"{name}\" no tiene el archivo \"{file}\"", zh: "技能“{name}”中没有文件“{file}”" },
  "skills.tooBig": { en: "{file} is too big to read", pt: "{file} é grande demais para ler", es: "{file} es demasiado grande para leer", zh: "{file} 太大，无法读取" },
} satisfies Msgs;
