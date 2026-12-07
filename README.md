# chris-editor-2000

Motor de edição de vídeo não linear pensado para dois tipos de usuário: **você**, editando numa timeline com preview leve, e **agentes de IA**, que montam a edição inteira escrevendo um `project.json`.

- **Preview rápido:** usa *proxies* de 480p com keyframe a cada 10 quadros, gerados automaticamente.
- **Render em qualidade máxima:** usa os arquivos originais (4K etc.) via ffmpeg.
- **Uma fonte da verdade:** o `project.json`. A UI, o render e os agentes leem e escrevem o mesmo arquivo.

> **Status: fase 1 de 4 (núcleo + render).** Já funciona pela linha de comando e pela API HTTP. A interface com timeline chega na fase 2. Veja o [roteiro](docs/ARQUITETURA.md#fases).

## O que já funciona

| Recurso | Status |
|---|---|
| Vários vídeos e PNGs em camadas (trilhas) | ✅ |
| Posição no tempo, trecho do arquivo (`in`/`out`) | ✅ |
| Posição, zoom, rotação, opacidade, modos `contain`/`cover`/`fill`/`none` | ✅ |
| Chroma key por clipe: presets verde, azul e magenta, ou qualquer `#RRGGBB` | ✅ |
| Legendas SRT (importar, posição, estilo, texto editável no JSON) | ✅ estáticas |
| 9:16 e 16:9 | ✅ |
| Proxies 480p automáticos (em cache) | ✅ |
| Render final (H.264 ou ProRes) e render de rascunho (`--draft`, a partir dos proxies) | ✅ |
| Servidor local: API HTTP + WebSocket + mídia com suporte a *range* | ✅ |
| Preview no navegador (canvas/WebGL) | ⏳ fase 2 |
| Timeline e inspetor | ⏳ fase 3 |
| Legendas animadas no render, Electron | ⏳ fase 4 |

## Instalação (Windows)

1. **Node.js 20 ou mais novo:** https://nodejs.org (versão LTS).
2. **ffmpeg** (no PowerShell):
   ```powershell
   winget install --id Gyan.FFmpeg -e
   ```
   Feche e abra o terminal, depois confirme com `ffmpeg -version`.
   Se preferir não mexer no PATH, coloque `ffmpeg.exe` e `ffprobe.exe` na pasta `bin\` do repositório, ou defina as variáveis `CHRIS_FFMPEG` e `CHRIS_FFPROBE` com o caminho completo de cada um.
3. **O projeto:**
   ```powershell
   git clone https://github.com/christianoguedes/chris-editor-2000
   cd chris-editor-2000
   npm install
   npm link   # opcional: deixa o comando `chris-editor` disponível em qualquer pasta
   ```

Sem o `npm link`, use `npx chris-editor ...` dentro da pasta do repositório.

## Teste rápido

```powershell
npm run example                                        # gera vídeos sintéticos + examples\sample\project.json
npx chris-editor validate examples\sample\project.json
npx chris-editor render examples\sample\project.json --draft   # rascunho ~480p, segundos
npx chris-editor render examples\sample\project.json           # final 1080x1920
```

O resultado fica em `examples\sample\out\`.

## Fluxo com seus arquivos

```powershell
mkdir C:\edicoes\video1; cd C:\edicoes\video1
chris-editor init project.json --aspect 9:16
chris-editor import project.json D:\brutos\entrevista.mp4 D:\brutos\broll.mp4 .\logo.png .\transicao.mp4
chris-editor srt project.json .\legenda.srt
# edite project.json (ou deixe um agente editar) adicionando os clipes
chris-editor proxy project.json     # opcional: pré-gera os proxies
chris-editor render project.json --draft
chris-editor render project.json
```

## Comandos

| Comando | O que faz |
|---|---|
| `init <project.json> [--aspect 9:16\|16:9] [--fps 30]` | Cria um projeto vazio com 3 trilhas |
| `import <project.json> <arquivos...>` | Adiciona assets (o id vem do nome do arquivo) |
| `srt <project.json> <arquivo.srt>` | Importa legendas |
| `validate <project.json> [--json]` | Valida e mostra duração e avisos |
| `probe <arquivo>` | Informações de mídia (JSON) |
| `proxy <project.json>` | Gera os proxies 480p |
| `render <project.json> [-o saida.mp4] [--draft] [--keep-temp]` | Renderiza |
| `plan <project.json> [--draft]` | Mostra o comando ffmpeg e o grafo de filtros, sem renderizar |
| `serve <project.json> [--port 4800]` | Servidor local (API para a UI e para agentes) |
| `schema [--out arquivo]` | JSON Schema do `project.json` |

## Documentação

- [Formato do projeto](docs/FORMATO-DO-PROJETO.md): manual do `project.json`, para pessoas e agentes.
- [Arquitetura](docs/ARQUITETURA.md): módulos, decisões e roteiro das fases.
- [JSON Schema](schema/project.schema.json): para validar em editores e agentes.

## Desenvolvimento

```bash
npm test          # testes, incluindo renders reais com checagem de pixels
npm run typecheck
npm run build
```
