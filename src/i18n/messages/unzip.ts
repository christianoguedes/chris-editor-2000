import type { Msgs } from "./types.js";

export default {
  "unzip.notZip": { en: "the file is not a valid .zip", pt: "o arquivo não é um .zip válido", es: "el archivo no es un .zip válido", zh: "该文件不是有效的 .zip" },
  "unzip.badDir": { en: "corrupted .zip directory", pt: "diretório do .zip corrompido", es: "directorio del .zip dañado", zh: ".zip 目录已损坏" },
  "unzip.badPaths": { en: "the .zip has invalid paths (outside the folder)", pt: "o .zip tem caminhos inválidos (fora da pasta)", es: "el .zip tiene rutas no válidas (fuera de la carpeta)", zh: ".zip 中有无效路径（在文件夹之外）" },
  "unzip.method": { en: "the .zip uses a compression the app can't read ({r})", pt: "o .zip usa uma compressão que o app não lê ({r})", es: "el .zip usa una compresión que la app no puede leer ({r})", zh: ".zip 使用了应用无法读取的压缩方式（{r}）" },
  "unzip.badEntry": { en: "corrupted .zip entry", pt: "entrada do .zip corrompida", es: "entrada del .zip dañada", zh: ".zip 条目已损坏" },
  "unzip.truncated": { en: "the .zip is incomplete", pt: "o .zip está incompleto", es: "el .zip está incompleto", zh: ".zip 不完整" },
} satisfies Msgs;
