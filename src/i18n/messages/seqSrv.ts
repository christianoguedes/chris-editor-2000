import type { Msgs } from "./types.js";

export default {
  "seqSrv.notHf": { en: "the asset is not a HyperFrames animation", pt: "o asset não é uma animação HyperFrames", es: "el asset no es una animación HyperFrames", zh: "该素材不是 HyperFrames 动画" },
  "seqSrv.outside": { en: "file outside the animation's folder", pt: "arquivo fora da pasta da animação", es: "archivo fuera de la carpeta de la animación", zh: "文件不在动画文件夹中" },
  "seqSrv.noComposition": { en: "composition file not found", pt: "arquivo da composição não encontrado", es: "no se encontró el archivo de la composición", zh: "找不到合成文件" },
  "seqSrv.badPath": { en: "invalid path: only files inside the animation's folder", pt: "caminho inválido: só arquivos dentro da pasta da animação", es: "ruta no válida: solo archivos dentro de la carpeta de la animación", zh: "路径无效：只能是动画文件夹中的文件" },
  "seqSrv.textOnly": { en: "only text files (.html, .css, .js, .json, .svg, .md, .txt)", pt: "só arquivos de texto (.html, .css, .js, .json, .svg, .md, .txt)", es: "solo archivos de texto (.html, .css, .js, .json, .svg, .md, .txt)", zh: "只能是文本文件（.html、.css、.js、.json、.svg、.md、.txt）" },
  "seqSrv.noFolder": { en: "the animation is not in a folder of its own: only its HTML can be edited", pt: "a animação não está numa pasta própria: só o HTML dela pode ser editado", es: "la animación no está en una carpeta propia: solo se puede editar su HTML", zh: "该动画没有独立的文件夹：只能编辑它的 HTML" },
  "seqSrv.linkOut": { en: "invalid path: the file points outside the animation's folder", pt: "caminho inválido: o arquivo aponta para fora da pasta da animação", es: "ruta no válida: el archivo apunta fuera de la carpeta de la animación", zh: "路径无效：文件指向动画文件夹之外" },
  "seqSrv.tooBig": { en: "file too big for the code editor (maximum 1 MB)", pt: "arquivo grande demais para o editor de código (máximo 1 MB)", es: "archivo demasiado grande para el editor de código (máximo 1 MB)", zh: "文件太大，代码编辑器无法打开（最大 1 MB）" },
  "seqSrv.fileChanged": { en: "the file was changed by another program", pt: "o arquivo foi alterado por outro programa", es: "otro programa cambió el archivo", zh: "文件已被其他程序修改" },
  "seqSrv.cantDetach": { en: "the animation is not in a folder of its own; it can't be separated", pt: "a animação não está numa pasta própria; não dá para separar", es: "la animación no está en una carpeta propia; no se puede separar", zh: "该动画没有独立的文件夹；无法分离" },
  "seqSrv.animChanged": { en: "the animation was changed by another program", pt: "a animação foi alterada por outro programa", es: "otro programa cambió la animación", zh: "动画已被其他程序修改" },
  "seqSrv.remotionReadOnly": { en: "Remotion animations are code: their sequence is read-only. Change the code instead.", pt: "Animações Remotion são código: a sequência é somente leitura. Mude o código.", es: "Las animaciones de Remotion son código: la secuencia es de solo lectura. Cambia el código.", zh: "Remotion 动画是代码：其序列为只读。请修改代码。" },
} satisfies Msgs;
