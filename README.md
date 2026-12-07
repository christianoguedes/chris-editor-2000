# chris-editor-2000

Motor de edição de vídeo não linear pensado para dois tipos de usuário: **você**, editando numa timeline com preview leve, e **agentes de IA**, que montam a edição inteira escrevendo um `project.json`.

- **Preview rápido:** usa *proxies* de 480p com keyframe a cada 10 quadros, gerados automaticamente.
- **Render em qualidade máxima:** usa os arquivos originais (4K etc.) via ffmpeg.
- **Uma fonte da verdade:** o `project.json`. A UI, o render e os agentes leem e escrevem o mesmo arquivo.

> **Status: fase 3 de 4 (edição pela interface).** Render, preview e edição pela timeline, preview e inspetor funcionam. Legendas animadas e o app Electron chegam na fase 4. Veja o [roteiro](docs/ARQUITETURA.md#fases).

![Editor com preview](docs/preview.png)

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
| Preview no navegador (WebGL): camadas, chroma key, zoom, legendas, play/pausa quadro a quadro | ✅ |
| "Original ao pausar": mostra o quadro do arquivo original (4K) quando o vídeo está parado | ✅ |
| Troca 9:16/16:9, botões de render | ✅ |
| Atualização automática quando um agente edita o `project.json` | ✅ |
| Timeline editável: arrastar no tempo e entre trilhas, aparar bordas, cortar, duplicar, excluir, ímã, zoom | ✅ |
| Trilhas: criar, excluir, reordenar, ocultar, silenciar, travar | ✅ |
| Alças no preview: mover, redimensionar (zoom) e girar o clipe, com guias de centro | ✅ |
| Inspetor: posição, zoom, rotação, opacidade, encaixe, volume, chroma key (presets, RGB, conta-gotas, tolerância, suavidade) | ✅ |
| Legendas: editar o texto com duplo clique no preview, arrastar a posição, estilo, adicionar/excluir, importar e exportar SRT | ✅ |
| Biblioteca de mídia: importar arquivos do computador (sem copiar) ou arrastar do Explorer (copia para `media/`) | ✅ |
| Desfazer/refazer e salvamento automático no `project.json` | ✅ |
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
npx chris-editor serve examples\sample\project.json --open   # abre o editor no navegador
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
chris-editor serve project.json --open   # editor no navegador (os proxies são gerados em segundo plano)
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
| `serve <project.json> [--port 4800] [--open]` | Abre o editor: servidor local + interface em http://127.0.0.1:4800 |
| `schema [--out arquivo]` | JSON Schema do `project.json` |

## Usando o editor

| Atalho | Ação |
|---|---|
| Espaço | Play / pausa |
| ← / → | Quadro anterior / seguinte |
| Shift + ← / → | 1 segundo para trás / para frente |
| Home / End | Início / fim |
| Clique ou arraste na régua | Posiciona o cursor |
| S | Corta o clipe selecionado no cursor |
| Delete / Backspace | Exclui o clipe ou a legenda selecionada |
| Ctrl + D | Duplica o clipe selecionado |
| Ctrl + Z / Ctrl + Y (ou Ctrl + Shift + Z) | Desfazer / refazer |
| N | Liga/desliga o ímã (encaixe) da timeline |
| Alt (segurando, ao arrastar) | Desliga o ímã só durante o arraste |
| Ctrl + roda do mouse na timeline | Zoom da timeline |
| Esc | Tira a seleção / cancela o arraste ou o conta-gotas |

**Editando:**
- **Adicionar mídia:** "+ Importar…" na biblioteca (à esquerda) abre um navegador de arquivos do seu computador; o projeto passa a apontar para o arquivo onde ele está, sem copiar. Arrastar arquivos do Explorer para a biblioteca envia uma cópia para a pasta `media/` do projeto. Depois arraste o item da biblioteca para a timeline (ou use o **＋**, que insere no cursor numa trilha nova).
- **Timeline:** a trilha de cima fica por cima no vídeo. Arraste o meio do clipe para mover (inclusive para outra trilha) e as bordas para aparar. Passe o mouse no nome da trilha para ver os botões (ocultar, silenciar, travar, subir/descer, excluir).
- **Preview:** clique num clipe para selecionar; arraste para mover, use os cantos para zoom e a alça redonda de cima para girar (Shift gira de 15 em 15°). Perto do centro, o clipe encaixa nas guias.
- **Chroma key:** selecione o clipe e, no inspetor, escolha Verde, Azul ou Magenta, qualquer cor no seletor RGB (ou digite `#RRGGBB`), ou use o **Conta-gotas** e clique no fundo no preview.
- **Legendas:** duplo clique na legenda do preview para editar o texto (Enter confirma, Shift+Enter quebra linha). Arrastar a legenda muda a posição de todas; no inspetor dá para dar a uma legenda uma posição própria. Clique em "Legendas" na timeline para o estilo (fonte, tamanho, cores, contorno, fundo).
- Tudo é salvo sozinho no `project.json` (o indicador ao lado de desfazer/refazer mostra "Salvo").

- O preview usa os **proxies 480p**. Enquanto um proxy não fica pronto, o preview usa o arquivo original. O progresso aparece no canto superior direito.
- **Original ao pausar:** com o vídeo parado, o editor carrega o quadro do arquivo original para você conferir foco e detalhes. Vídeos que o navegador não consegue tocar (por exemplo, HEVC sem suporte de hardware) continuam no proxy.
- **Rascunho** e **Render** rodam no servidor. Ao terminar, aparece um link "abrir vídeo".
- Se você (ou um agente) editar o `project.json` em outro programa, a interface atualiza sozinha. Dá para combinar: o agente monta a edição e você ajusta na interface, ou o contrário.
- Use o **Chrome** ou o **Edge**.

## Documentação

- [Formato do projeto](docs/FORMATO-DO-PROJETO.md): manual do `project.json`, para pessoas e agentes.
- [Arquitetura](docs/ARQUITETURA.md): módulos, decisões e roteiro das fases.
- [JSON Schema](schema/project.schema.json): para validar em editores e agentes.

## Desenvolvimento

```bash
npx playwright install chromium   # uma vez, para os testes do preview
npm test          # testes: renders reais, preview no Chrome headless comparado com o render e edição pela interface
npm run typecheck
npm run build     # compila a CLI/servidor e a interface (dist/web)
npm run web:dev   # interface com recarga automática (junto com: npm run dev -- serve <project.json>)
```
