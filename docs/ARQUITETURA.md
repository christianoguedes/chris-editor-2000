# Arquitetura

```
┌──────────────────────────────────────────────────────────────┐
│             <nome>.chris  (JSON, fonte única)                │
│   assets · tracks · clips · chroma · transform · legendas    │
└───────▲───────────────────────▲───────────────────────▲──────┘
        │ escreve               │ lê/edita              │ lê
┌───────┴───────┐      ┌────────┴─────────┐     ┌───────┴────────┐
│  Agente (IA)  │      │  UI (navegador)  │     │ Render (Node)  │
│ CLI / HTTP    │      │ timeline+preview │     │ ffmpeg (+Chrome│
└───────────────┘      └────────┬─────────┘     │  na fase 4)    │
                                │ HTTP/WebSocket└───────┬────────┘
                       ┌────────┴───────────────────────┴───────┐
                       │       Servidor local (Node.js)         │
                       │ import · ffprobe · proxies · fila de   │
                       │ jobs · serve mídia · API do agente     │
                       └────────────────────────────────────────┘
```

**Princípio central:** tudo passa pelo arquivo do projeto, `<nome>.chris` (JSON; projetos antigos: `project.json`, que continua abrindo com o mesmo nome). Não existe estado escondido na interface. Isso é o que permite a um agente "abrir o app com a edição já montada".

## Organização do código

```
src/
  schema/project.ts   formato do projeto (Zod): validação, valores padrão, JSON Schema   [funciona no navegador]
  core/layout.ts      geometria: fit/scale/posição/região visível                        [funciona no navegador]
  core/animation.ts   keyframes: avaliação em JS e expressões do ffmpeg                   [funciona no navegador]
  core/edit.ts        operações de edição puras (mover, cortar, ripple, keyframes, transições) [funciona no navegador]
  core/timeline.ts    resolve o projeto em clipes com tempos absolutos, camadas e transições [funciona no navegador]
  core/srt.ts         ler e escrever SRT                                                 [funciona no navegador]
  core/chroma.ts      fórmula do chroma key do ffmpeg (JS + GLSL)                        [funciona no navegador]
  core/place-recurso.ts onde e como entra cada tipo de recurso (transição, logo, vinheta, música) [funciona no navegador]
  core/ffmpeg.ts      localizar e executar ffmpeg/ffprobe (Windows/Linux/macOS)
  core/probe.ts       ffprobe → MediaInfo (tamanho já com rotação aplicada, áudio, HDR, VFR)
  core/proxy.ts       proxies em cache (720p padrão, fps constante, HDR→SDR)
  core/color.ts       filtros de tone mapping HDR→SDR (zscale + tonemap hable)
  core/waveform.ts    picos de áudio (50/s) para a forma de onda da timeline, em cache
  core/project-io.ts  ler e gravar o arquivo do projeto (.chris ou project.json antigo; gravação atômica), achar o projeto numa pasta, caminhos
  render/plan.ts      project → comando ffmpeg + grafo de filtros
  render/ass.ts       legendas estáticas (ASS/libass)
  render/render.ts    executa o render (final ou rascunho)
  server/             Express + WebSocket + fila de jobs (+ serve a interface compilada)
  server/chat.ts      chat: Claude Code via Agent SDK, ferramentas do editor (MCP), permissões
  server/claude-code.ts  binário do CLI, login, ambiente (atalhos hyperframes/node)
  server/memory.ts    memórias global e do projeto
  core/hyperframes.ts animações HyperFrames: composição, impressão digital, render WebM com alfa
  core/captions.ts    legendas animadas: agrupamento e composição HTML+GSAP
  core/hf-edit.ts     sequências: lê uma composição HyperFrames como timeline e grava edições no HTML, mudando só o necessário [funciona no navegador]
  server/sequence.ts  rotas /api/sequence (modelo, edição com hash, desfazer)
  core/describe-moment.ts  descrição do instante (contexto de cada mensagem)
  core/transcript.ts  transcrição e cortes automáticos: pausas, trechos mantidos, texto limpo, inserção com legendas [funciona no navegador]
  render/captions.ts  render das legendas animadas (cache) para o ffmpeg sobrepor
  server/recursos.ts  pasta de recursos (categorias, metadados de crédito em .recursos.json)
  server/catalog.ts   catálogos de música (Incompetech, Openverse): busca, preview, download
  server/net.ts       fetch que respeita HTTPS_PROXY
  server/settings.ts  configurações do usuário (settings.json); a chave da API e as chaves da ElevenLabs, guardadas à parte
  server/elevenlabs.ts  Speech-to-Text da ElevenLabs (Scribe) com troca automática de chave
  server/transcript-analysis.ts  leitura da transcrição pelo Claude (cortes sugeridos + texto "bonito")
  server/transcribe.ts  job de transcrição, cache em .chris-cache/transcricoes, rotas /api/transcripts
  core/export-plan.ts exportar projeto: trechos usados, margem, junção, reescrita dos clipes  [funciona no navegador]
  server/export-project.ts exportar projeto: plano, cópia/corte com ffmpeg, <nome>.chris novo, rotas
  server/google-oauth.ts login do Google (OAuth com PKCE, redirecionamento local, refresh token como segredo)
  server/google-drive.ts Google Drive: pastas, envio retomável, download, importar/exportar, Picker, rotas
  server/drive-types.ts formatos do Drive trocados com a interface  [funciona no navegador]
  server/unzip.ts     leitor mínimo de .zip (importar projeto em .zip)
  server/zip.ts       gravador de .zip em streaming (sem dependências, ZIP64)
  electron/main.ts    app desktop: roda o servidor no mesmo processo, tela inicial, menus, diálogos nativos
  electron/preload.cts ponte window.chrisDesktop (seletores de arquivo/pasta, menu)
  cli/index.ts        linha de comando
web/
  index.html, src/main.ts   interface (TypeScript puro + Vite)
  src/engine/engine.ts      PreviewEngine: relógio mestre + pool + compositor + legendas
  src/engine/video-pool.ts  um <video> por clipe ativo ou próximo; sincronia; original ao pausar
  src/engine/compositor.ts  WebGL2: transform, opacidade, chroma key em shader
  src/engine/subtitles.ts   legendas em HTML imitando a libass
  src/ui/timeline.ts        timeline editável (clipes, transições, keyframes, marcas, lâmina)
  src/ui/inspector.ts       propriedades do clipe, keyframes, transições, chroma, legendas
  src/ui/shortcuts.ts       tabela de atalhos (estilo Premiere) e o painel "?"
  src/ui/chat.ts            painel do chat
  src/ui/recursos.ts        aba Recursos
  src/ui/music.ts           aba Músicas (busca, pré-escuta, download)
  src/ui/player.ts          player de áudio único para pré-escuta
```

Os módulos marcados com **[funciona no navegador]** não importam nada do Node. O preview da fase 2 vai importar exatamente o mesmo código de geometria e de timeline que o render usa. **É isso que garante que o preview e o render coloquem cada coisa no mesmo lugar.**

## Decisões

### Proxies
- O lado menor fica com 480 px (nunca amplia o original), H.264 `veryfast` com CRF 26, um keyframe a cada 10 quadros e sem B-frames. Com isso, posicionar o vídeo em qualquer ponto e pular de um trecho para outro é instantâneo no navegador.
- `-fps_mode passthrough` mantém **os mesmos timestamps do original**, então todo tempo do arquivo do projeto vale para os dois.
- O cache fica em `<projeto>/.chris-cache/proxies/`, com uma chave formada por caminho, tamanho e data de modificação do arquivo. Se o original mudar, um novo proxy é gerado.

### Render
- Cada clipe é uma entrada separada do ffmpeg, cortada com `-ss in -t duração`. Os filtros depois o deslocam para a posição na timeline com `setpts=PTS+start/TB`, e ele é sobreposto com `overlay` (`eof_action=pass`), na ordem das trilhas.
- **Corte antes de escalar:** com zoom, o render corta só a parte visível da origem e escala apenas essa parte. Um 4K com zoom de 300% não vira um quadro de 11520 px no meio do caminho.
- **Chroma key:** usa o filtro `chromakey` do ffmpeg (distância de cor em YUV), aplicado na resolução de origem e já recortada. O shader do preview vai reproduzir a mesma fórmula.
- **Áudio:** cada clipe audível passa por `volume` e `adelay`, e tudo é misturado num `amix` junto com um silêncio que cobre a duração inteira (sem normalizar o volume).
- **Legendas:** por enquanto são um arquivo ASS desenhado pela libass, com `PlayRes` igual ao tamanho do quadro, então as coordenadas são as mesmas pixels do projeto. Na fase 4 elas viram HTML renderizado pelo Chrome headless com fundo transparente, com animação e ponto de encaixe do HyperFrames.
- O grafo de filtros vai num arquivo (`graph.txt`), para não esbarrar no limite de tamanho da linha de comando do Windows. Com ffmpeg 7 ou mais novo, o arquivo é passado com `-/filter_complex`; nas versões mais antigas, com `-filter_complex_script`.
- **Rascunho (`--draft`):** usa os proxies e uma saída com o lado menor de 480 px, com todas as coordenadas escaladas proporcionalmente.

### Preview (fase 2)
- **Relógio mestre** baseado em `performance.now()`. Os vídeos o seguem: um desvio pequeno é corrigido ajustando `playbackRate` (±5%), e um desvio grande (> 150 ms) com um seek.
- **Pool de `<video>`:** cada clipe ativo ganha um elemento, e os clipes que começam nos próximos 2 s já ficam carregados e posicionados no ponto `in`. Assim o corte não engasga. Os elementos que saem da janela são liberados.
- **Compositor WebGL2:** desenha cada clipe como um retângulo nas coordenadas do quadro final, usando o mesmo `placeClip()` do render. O resultado é pré-multiplicado e as camadas são combinadas de baixo para cima.
- **Chroma key no shader:** reproduz a fórmula do `chromakey` do ffmpeg (`src/core/chroma.ts`). A cor-chave vira U/V em BT.601 de faixa completa; cada pixel volta de RGB para YUV em BT.709 de faixa limitada; o shader calcula a média da distância numa vizinhança 3×3 com passo de 2 pixels da origem e aplica a mesma regra de `similarity`/`blend`.
- **Legendas em HTML** por cima do canvas, numa caixa do tamanho do quadro final escalada para a tela. O tamanho de fonte é convertido como a libass faz (o tamanho ASS corresponde a ascendente + descendente da fonte, medido via canvas); a altura de linha, o contorno externo (`paint-order: stroke`), a caixa de fundo e a quebra de linha balanceada (`text-wrap: balance`) também imitam a libass. As fontes da pasta `fonts/` do projeto são carregadas na página, com o nome de família lido do próprio arquivo.
- **Original ao pausar:** 350 ms depois de o cursor parar, um segundo `<video>` carrega o original no mesmo instante e substitui o proxy no desenho.
- **Gancho de automação:** `window.chrisCut` oferece `seek(t)` (que espera o quadro exato ficar pronto), `state()` e `engine`. Os testes usam esse gancho, e o `snapshot` da fase 4 também vai usar.
- **Teste de fidelidade:** o `test/preview.test.ts` abre a interface no Chrome headless, posiciona em vários instantes e compara pixel a pixel com o quadro do render final. Na amostra, a diferença média fica em 6–7 numa escala de 0 a 255; o que sobra são bordas e detalhes finos que o proxy de 480p naturalmente perde.

### Edição (fase 3)
- **Operações puras** em `src/core/edit.ts` (sem DOM e sem Node): mover, aparar início/fim, cortar, duplicar, excluir, trilhas, legendas e pontos de encaixe. Cada uma recebe um projeto e devolve outro, com tempos arredondados para o quadro. Os mesmos módulos podem ser usados por agentes ou pela CLI.
- **Store** (`web/src/state/store.ts`): guarda o projeto, a seleção e o histórico (até 200 passos). `apply()` é uma edição terminada: valida com o schema, entra no histórico e é salva. Durante um arraste, `transient()` atualiza só a tela, e `commit()`/`cancel()` fecham o gesto (um arraste vira um único passo de desfazer).
- **Salvamento:** `PUT /api/project` 400 ms depois da última edição. O servidor ecoa a gravação pelo WebSocket; a store compara o conteúdo (JSON com chaves ordenadas) e ignora o próprio eco, mas aplica edições externas (de um agente) na hora.
- **Timeline** (`web/src/ui/timeline.ts`): DOM simples, com pixels por segundo ajustáveis. O ímã encaixa em 0, no cursor e nas bordas dos outros clipes e legendas, a até 8 px. A barra de zoom embaixo das trilhas substitui a barra de rolagem horizontal: o polegar é o trecho visível, e arrastar as pontas muda os pixels por segundo (`zoom` em `project.editor`), mantendo a outra ponta parada. O dissolve arrastável (botão da barra ou do inspetor) usa eventos de ponteiro, não o arrastar-e-soltar do navegador, e aplica pelo mesmo `applyDissolve()` do Ctrl+D. A trilha ativa (a do clipe selecionado ou a do último cabeçalho clicado) é só estado da tela.
- **Alças no preview** (`web/src/ui/handles.ts`): a camada das alças não é cortada pelo quadro (`.overlay` com `overflow: visible`; só as legendas e o canvas ficam no quadro), então a moldura e as alças aparecem e funcionam fora dele, até a borda da área do preview. Convertem a posição do mouse para coordenadas do quadro final e usam o mesmo `placeClip()` do render para achar o clipe sob o mouse (inclusive girado). O conta-gotas lê a cor do quadro **original** da fonte, antes do chroma key.
- **Mídia:** `GET /api/fs` lista pastas do computador (no Windows, também as letras de unidade) para o diálogo "Importar…", que só registra o caminho. O arrastar do Explorer usa `POST /api/upload`, que grava uma cópia em `media/`. Em ambos os casos o proxy começa a ser gerado na hora.
- **Testes:** `test/edit.test.ts` cobre as operações puras; `test/editor.test.ts` dirige a interface no Chrome headless com mouse e teclado (arrastar, aparar, cortar, alças, chroma, legendas, biblioteca) e confere o arquivo do projeto gravado e um render depois das edições.

### Animação e transições (fase 4)
- **Keyframes** (`src/core/animation.ts`): tempos relativos ao início do clipe; o `ease` de um keyframe vale para o trecho até o próximo. O preview avalia em JS a cada quadro (`transformAt`); o render compila a mesma curva para uma expressão do ffmpeg (`keyframeExpr`), com as mesmas fórmulas de suavização.
- **Geometria animada no render:** cada quadro da fonte é esticado sobre uma tela intermediária e reposicionado com o filtro `perspective` (cantos calculados por expressão a cada quadro, `eval=frame`), o que dá posição, zoom e rotação animados num único filtro, com bordas transparentes.
- **Opacidade animada:** `sendcmd` muda o fator do `lut` do canal alfa só nos quadros em que o valor muda (arquivo de comandos ao lado do grafo). O áudio usa `volume` com expressão.
- **Dissolve** (`applyTransitions` em `core/timeline.ts`): clipes encostados na mesma trilha viram cross dissolve centrado no corte, usando as alças (o clipe da direita começa mais cedo, o da esquerda termina mais tarde); o da direita aparece por cima do da esquerda, que fica opaco, como no Premiere. Faltando alça, o dissolve é deslocado ou encurtado, com aviso. Sem vizinho, ou com `cross: false` (dissolve aplicado numa ponta livre), vira aparecer/sumir do transparente: encostar um clipe depois não transforma esse dissolve em fusão; `applyDissolve` grava `cross: true` só quando a ponta já está encostada em outro clipe. O resultado é o mesmo para o preview e para o render, porque os dois usam esse mesmo resolvedor.
- **Teste de paridade:** `test/animation.test.ts` compara preview e render em instantes no meio de animações e de um dissolve.

### Atalhos
- O despacho fica em `web/src/main.ts` e a lista mostrada no painel "?" em `web/src/ui/shortcuts.ts`: mudou um, mude o outro. J/K/L acima de 1× (e para trás) posiciona o preview a cada quadro de tela, em vez de tocar os vídeos.

### Chat com o Claude Code
- O agente é o **Claude Code** (CLI), dirigido pelo servidor com o Agent SDK (`@anthropic-ai/claude-agent-sdk`, `query()`), em `src/server/chat.ts`. O binário nativo do CLI vem no pacote do SDK para cada plataforma (`src/server/claude-code.ts`, `bundledClaudeExecutable`); nada precisa ser instalado. O instalador usa `asar: false` para o binário poder ser executado.
- **Sessão:** `cwd` = pasta do projeto, `additionalDirectories` = recursos e a pasta temporária, `resume` com o `session_id` salvo (a conversa continua a mesma sessão), `includePartialMessages` (texto e raciocínio em streaming), `systemPrompt` = preset `claude_code` + o nosso trecho (regras, HyperFrames, memórias e o manual `docs/FORMATO-DO-PROJETO.md`), `settingSources: ["user"]` (ajustes e skills do próprio usuário) com a auto-memória do Claude Code desligada.
- **Ferramentas do editor:** servidor MCP no próprio processo (`createSdkMcpServer`, nome `editor`, as ferramentas chegam ao modelo como `mcp__editor__*`): `get_project`, `patch_project` (JSON Patch), `update_project`, `screenshot` (por `time`, `phrase` ou `at: "cursor"`; quadro em rascunho + descrição do instante; `interface: true` captura a janela no app), `import_media`, `add_hyperframes`, `hyperframes_status`, `render_video`, `list_recursos`, `search_music`, `use_music`, `use_recurso`. Entradas validadas com Zod; as edições passam pelo mesmo `setProject` do `PUT /api/project`.
- **Permissões (autonomia com freio):** `permissionMode: "default"` + `canUseTool`. `needsApproval` libera ferramentas de leitura e as do editor; pede aprovação para comandos que apagam (`rm`, `del`, `Remove-Item`, `git clean`…) e para escrever ou mexer fora da pasta do projeto, dos recursos e das memórias. O pedido vira um item `permission` no chat (Permitir/Negar → `POST /api/chat/permission`).
- **Contexto:** cada mensagem começa com um bloco `<editor>` montado por `describeMoment` (`src/core/describe-moment.ts`, roda também no navegador): tempo exato (`MM:SS.mmm`, quadro), clipes visíveis de cima para baixo com transform/opacidade/chroma/papel, legenda e áudio; mais seleção e marcas I/O. `findPhrase` acha o instante de uma frase nas legendas (usa `words` quando há).
- **Memórias** (`src/server/memory.ts`): `memoria.md` global (ao lado do `settings.json`) e do projeto (ao lado do arquivo do projeto, `.chris`). Entram no prompt de sistema a cada mensagem; o agente as edita como arquivos. `GET/PUT /api/memory`; texto vazio apaga o arquivo. Depois de cada turno o servidor avisa a interface com `{type: "memory"}`.
- **Conta:** `claude auth status --json` / `auth login --claudeai` / `auth logout` (`LoginFlow`: abre o navegador pelo `shell.openExternal` do Electron e aceita o código colado na interface). Rotas `/api/agent*`; mudanças chegam pelo WebSocket como `{type: "agent"}`. Com `agentAuth: "apiKey"`, a chave das Configurações vai como `ANTHROPIC_API_KEY` no ambiente do CLI; senão ela é retirada.
- **Ambiente do CLI** (`agentEnv`): PATH com a pasta `bin` das Configurações (atalhos `hyperframes` e `node`, que rodam o próprio Electron como Node) e o ffmpeg do editor; variáveis de uma sessão do Claude Code que abriu o editor são removidas.
- A conversa (itens e `sessionId`) fica em `.chris-cache/chat.json`.
- Os testes trocam o CLI por um agente roteirizado (`test/fake-agent.ts`, opção `agentQuery` do servidor), que chama as ferramentas do editor e pede permissão pelo mesmo `canUseTool`. Nunca chamam o CLI nem a API de verdade.

### HyperFrames: animações e legendas animadas
- **Clipes:** asset `type: "hyperframes"` com `path` = composição HTML (`src/core/hyperframes.ts`). O probe lê tamanho e duração dos atributos `data-*`; a "cópia otimizada" (proxy) do asset é o render do HyperFrames em WebM VP9 com alfa (`.chris-cache/hyperframes/<pasta>-<impressão>.webm`), refeito quando a impressão digital da pasta muda (o servidor confere a cada 2,5 s). O preview toca esse WebM (o Chrome decodifica o alfa) e o render também o usa, decodificado com `-c:v libvpx-vp9` para manter a transparência. A URL da mídia muda com a impressão, para o preview recarregar.
- **CLI do HyperFrames:** pacote npm `hyperframes`, rodado pelo próprio Node/Electron (`ELECTRON_RUN_AS_NODE`), com o ffmpeg do editor no PATH. `HYPERFRAMES_BROWSER_PATH` escolhe o Chrome (os testes usam o headless shell do Playwright); sem ele, o HyperFrames baixa o seu na primeira vez.
- **Legendas animadas** (`subtitles.style.animation`: `palavra` — "Destaque", o padrão —, `subir`, `maquina`, `negrito`, `karaoke`, `caixa`, `foco`; lista e parâmetros em `CAPTION_ANIMATIONS`): `src/core/captions.ts` (roda no navegador também) agrupa as palavras (regras do `make_captions.py` da UFCAT; itens sem `words` viram um grupo parado) e gera o HTML dos grupos (`captionBlocksHtml`) e um runtime em JS puro (`CAPTION_RUNTIME`: `chrisCaptions(doc, D)` devolve `draw(t)`, que posiciona cada letra/palavra no instante t). A composição do HyperFrames usa esse runtime dentro de um tween GSAP com `modifiers` (o HyperFrames busca com `totalTime(t, true)`, que não chama callbacks); o preview (`web/src/engine/subtitles.ts`) compila o mesmo runtime com `new Function` e chama `draw(t)` a cada quadro, com ids prefixados por camada. Assim o preview, os rascunhos e o render mostram a mesma animação. No render (`src/render/captions.ts`) a composição é renderizada pelo HyperFrames (cache por conteúdo em `.chris-cache/legendas/`; trechos com `--start/--end`) e sobreposta no fim do grafo no lugar do ASS; o `test/hyperframes.test.ts` compara os pixels do preview com o quadro exportado. Clipes com `role: "tarja"` sobem as frases (13,5% da altura). Work Sans e o GSAP vêm com o editor (`assets/fonts`, pacote `gsap`); as fontes são servidas ao preview em `/assets/fonts/`.
- **Vínculo legenda ↔ clipe** (`syncLinked` em `core/edit.ts`, chamado pelo `store.apply`/`store.transient` da interface): legendas com `clip` seguem o clipe pelo tempo da fonte. Mover o clipe move as legendas; cortar divide as legendas no corte (cada parte com o pedaço certo de `words`); apagar o clipe apaga as legendas; arrastar uma legenda vinculada move o clipe. `unlinkCaptions` tira o vínculo. `insertTranscribed` vincula cada legenda ao pedaço de onde veio a fala (nunca atravessa um corte) e marca os clipes com `transcript`; `replaceTranscribed` refaz a inserção no mesmo início e empurra o que vem depois pela diferença ("Editar transcrição" no menu do botão direito).
- **Som do clipe:** `audio.volume` (ou keyframes de `volume`, `volumeAt`/`volumeExpr` em `core/animation.ts`) vezes as rampas do dissolve (`audioIn`/`audioOut`) e as do fade do som (`soundIn`/`soundOut`, de `audio.fadeIn`/`fadeOut`), que são independentes. O preview aplica em `video-pool.ts` (`el.volume`); o render, num `volume='…':eval=frame` em `render/plan.ts`. Na timeline, a forma de onda acompanha a altura da trilha (três alturas, Alt+roda), a linha do ganho mostra volume e fades, as bolinhas nos cantos de cima arrastam os fades e o alto-falante à direita do clipe liga/desliga o som.

### Sequências: editar a composição HyperFrames (núcleo, sem interface)
Plano completo em `docs/PLANO-SEQUENCIAS.md` (seções 4, 5 e 12). O HTML é a fonte da verdade da animação; o editor nunca guarda uma cópia dela.
- **Leitura** (`readSequence(html)` em `src/core/hf-edit.ts`): composição (id, tamanho, duração, fps), elementos e variáveis declaradas (`data-composition-variables`). Entram como elementos os clipes com `data-start`/`data-duration`/`data-track-index`, áudio, vídeo, composições aninhadas (`data-composition-src`), elementos com `id`, alvos de tweens e elementos com animação CSS. Cada um traz id estável (o `id`, senão `data-hf-id`, senão o hf-id que o HyperFrames calcula do conteúdo), tipo (`visual`, `audio`, `video`, `composition`), camada, início, duração, início da mídia, volume, fades, texto (quando é só texto), valores base e os tweens GSAP com keyframes em segundos da composição.
- **Editável × somente leitura:** tween com valores literais é editável. Fica somente leitura (com o motivo em português) o que é gerado em laço (`for`, `forEach`, `map`) ou por função, valores calculados (`Math.random()`, variáveis), `repeat`/`yoyo`/`stagger`, `modifiers`/`onUpdate` (desenhado por código; aviso no modelo), motionPath, alvo calculado e seletor que pega vários elementos. Um laço sobre seletores literais (`["#a", "#b"].forEach`) é associado aos elementos, mas continua somente leitura; tweens com alvo não resolvido bloqueiam a edição da mesma propriedade em qualquer elemento. Animações CSS aparecem só como informação (`cssAnimations`).
- **Escrita:** `applySequenceOp(html, op)` devolve o HTML novo; qualquer impossibilidade vira `SequenceEditError` com mensagem para o usuário. Operações: `timing` (início/duração; os tweens do elemento e dos filhos andam junto, o dissolve de saída acompanha o fim), `track`, `media` (`data-media-start`, `data-volume`, `data-fade-in/out`, nomes do HyperFrames), `props` (regra do inspector: propriedade animada vira keyframe no instante do cursor, a não animada vira valor base), `base` (`gsap.set(...)` antes da criação da timeline, como o Studio faz com valores estáticos), `keyframe`, `move-keyframe`, `remove-keyframe` (x, y, scale, rotation, opacity, width, height), `dissolve` (tween de opacidade marcado com `data: "chris-dissolve-in"`/`"chris-dissolve-out"`), `text` e `variable` (valor padrão da variável).
- **Diff mínimo:** atributos são trocados pelos offsets do `html-attribute-spans`; literais do script por offsets dos nós do acorn (mesmo parse do `gsap-parser-acorn`); keyframes pelo `gsap-writer-acorn`. Um tween novo entra depois do último tween da timeline, com a indentação e o estilo (`a: 1` ou `a:1`) do script. Elemento sem `id` ganha `data-hf-id` com o próprio hf-id na primeira edição, para o id continuar o mesmo. Depois de cada edição o resultado é relido e, se outra animação mudaria de lugar (posições relativas), a edição é recusada.
- **Keyframes:** o primeiro keyframe de uma propriedade é um `tl.set` naquele instante; o segundo vira `tl.to(... keyframes: {"0%", "100%"}, easeEach: "none")`. Um `to/from/fromTo` simples é convertido em keyframes só na própria chamada, mantendo a curva original no trecho convertido (o `ease` vai para o keyframe de 100% e o do tween vira `"none"`). Keyframe fora da janela do tween estica a janela e reposiciona as chaves existentes.
- **Servidor** (`src/server/sequence.ts`): `GET /api/sequence/:assetId` devolve `{file, hash, model}`; `POST /api/sequence/:assetId/op {hash, op}` aplica a edição se o arquivo ainda tem aquele hash (senão 409 com o modelo atual), grava de forma atômica e devolve `{hash, before, after, model}` para o desfazer; `PUT /api/sequence/:assetId {hash, text}` regrava um texto (desfazer/refazer) com a mesma checagem. `?file=` abre uma composição dentro da pasta da animação.
- **Versão:** `@hyperframes/parsers` e `hyperframes` fixados na mesma versão exata (0.10.23). O `test/hf-edit.test.ts` é o teste de contrato: confere o diff de cada operação nas composições da tarja, da caixa e das legendas, e renderiza antes/depois com a CLI.

### Recursos e catálogos de música
- A pasta de recursos é global (`~/Documents/ChrisCut/Recursos`, ou `--recursos`/`CHRISCUT_RECURSOS`), com as subpastas Transições, Logos, Vinhetas e Músicas. Crédito, licença e origem de cada arquivo ficam em `.recursos.json` na raiz; ao importar um recurso no projeto, esses campos vão para o asset (`credit`, `license`, `source`).
- Rotas: `GET /api/recursos`, `GET /api/recursos/file?path=` (com *range*), `POST /api/recursos/add|upload|from-asset|import`, `DELETE /api/recursos?path=`. Caminhos fora da pasta são recusados. Mudanças avisam a interface com `{type: "recursos"}`.
- **Incompetech:** o índice `pieces.json` (~1.400 músicas) é baixado uma vez e guardado por 7 dias em `Recursos/.catalogo`; a busca (sem acento, por palavra, gênero, clima, duração) roda localmente. **Openverse:** a API pública (`/v1/audio/?category=music`), com cache de 1 h; o limite anônimo (429) vira uma mensagem com o tempo de espera.
- **Pré-escuta:** `GET /api/catalog/preview?id=` repassa o áudio remoto em streaming, encaminhando o cabeçalho `Range` (dá para pular no meio da música) sem gravar nada. `POST /api/catalog/download` salva em `Músicas/` uma única vez.
- O `fetch` do Node ignora `HTTPS_PROXY`; `net.ts` usa o `EnvHttpProxyAgent` do undici quando a variável existe.
- `placeRecurso` (puro, roda no navegador e no servidor) decide trilha, tempo, transform e chroma de cada categoria; a interface e o chat usam a mesma função. Vinheta no início usa `insertGap` (empurra clipes e legendas).
- Os testes (`test/recursos.test.ts`) usam um `catalogFetch` falso, sem rede.

### Cor
- O render final é marcado como **BT.709** (`-colorspace/-color_primaries/-color_trc bt709`), que é o que players e navegadores assumem para HD.
- Imagens RGB (PNG/JPG) são convertidas para YUV com BT.709. Os valores YUV das fontes de vídeo passam sem alteração. Assim o preview (o navegador decodificando o proxy) e o render exibido num player mostram as mesmas cores.

### O arquivo do projeto como estado completo
- O estado da tela que importa para a sessão (cursor, marcas I/O, seleção, zoom, ímã, aba, chat aberto) fica em `project.editor`. O `EditorStore` muda essa seção com `setView` (sem passo no desfazer; grava com 800 ms de espera, sem atrasar o salvamento de uma edição). Ao receber um projeto de fora, compara o conteúdo sem `editor`: se só o `editor` mudou, emite `"view"` e a interface segue (seek, seleção, zoom); se o conteúdo mudou, vira um passo de desfazer como antes. Desfazer não volta o cursor.
- O cursor é gravado quando para (pausa, seek), nunca durante a reprodução.
- Ao receber um projeto, o store compara com a **última versão conhecida do servidor** (três vias), não só com a sua: um eco que só traz campos do `editor` não descarta uma edição local ainda não salva, e dos campos do `editor` só seguem os que o outro programa mudou (um agente que regrava o cursor que leu não puxa o cursor de volta).
- No servidor, ler o arquivo do projeto do disco e gravá-lo passam por uma fila única (`exclusive`), e as alterações feitas pelo próprio servidor (importar, recursos, chat) usam `updateProject(fn)`, que relê o disco antes de aplicar `fn`.
- Ecos de salvamento sem mudança de mídia não redesenham a biblioteca nem a timeline (redesenhar cancelaria um arrasto em andamento).
- `resolveTimeline(..., { skipMissing: true })` no preview e no snapshot do servidor: um asset sem arquivo deixa só os clipes dele de fora. O render continua exigindo todos os arquivos.
- **Ninguém apaga o trabalho de ninguém.** Cada salvamento da interface leva no cabeçalho `x-chris-base` a chave do conteúdo da versão em que a edição começou (`core/content-key.ts`). O servidor relê o disco antes de gravar; se o arquivo mudou nesse meio tempo (um agente gravou e o vigia ainda não viu), um salvamento que só muda o `editor` é juntado à versão do agente, e uma edição de conteúdo é recusada com 409 e o projeto atual. A interface então mostra a versão do agente e a sua alteração fica a um Ctrl+Z. Sem o cabeçalho (agentes usando a API), o `PUT` grava direto, como antes.
- Se o arquivo do projeto no disco não carrega (JSON quebrado ou inválido), o servidor manda `{type: "file-error"}` e a interface mantém a última versão válida com o aviso, até o arquivo ser corrigido (`message: null`).
- `test/sync.test.ts` cobre os dois sentidos: a interface gravando tudo no arquivo e um "agente" reescrevendo o arquivo no disco (asset, trilha, keyframes, dissolve, chroma, legenda, estado da tela), com o preview comparado ao render.

### Servidor
- Mantém um projeto aberto por vez. Valida cada gravação (erros com status 422 e caminhos legíveis) e recarrega sozinho se o arquivo for editado no disco por um agente. Para isso vigia a **pasta** do projeto, não o arquivo: gravações atômicas (temporário + renomear) trocam o arquivo e "cegariam" um vigia de arquivo.
- Serve a mídia com suporte a *range*, necessário para o `<video>` posicionar em qualquer ponto. Por padrão entrega o proxy quando ele existe; `?variant=original` força o original.
- A fila de jobs (proxies e renders) roda 2 jobs ao mesmo tempo, com progresso e cancelamento, e manda os eventos pelo WebSocket `/api/events`.

### Mídia: HDR, VFR, proxies e forma de onda
- **HDR → SDR:** `core/color.ts` gera a cadeia `zscale` (linear) → `tonemap=hable` → `zscale` bt709. O proxy e o render usam a mesma cadeia, então o preview já mostra o resultado final. O rascunho usa os proxies (já convertidos) e não converte de novo. Para fontes HDR, o "original ao pausar" fica desligado (o navegador mostraria as cores erradas).
- **VFR:** o proxy sai com taxa constante (`fps=`, arredondada para a taxa comum mais próxima) e o áudio com `aresample=async=1`, para o `<video>` posicionar sem derivar.
- **Tamanho do proxy:** lado menor 720 por padrão (480/1080 nas Configurações). O tamanho entra na chave do cache, então trocar não apaga os outros.
- **Forma de onda:** `GET /api/waveform/:assetId` devolve picos (0–255, raiz quadrada, 50 por segundo, base64), calculados uma vez por arquivo e guardados em `.chris-cache/waveforms`. A timeline desenha um `<canvas>` por clipe, escalado pelo volume.

### Exportar projeto
- `POST /api/export/plan {options}` devolve o resumo sem gravar nada (grupos com quantidade e tamanho, arquivos, renders de `out/`, total estimado, avisos); a tela recalcula a cada mudança. `POST /api/export {dest, folderName?, options}` vira um job `export` (progresso por arquivo, cancelável); o resultado é `{dir, project}` (pasta) ou `{zip}` (exportado como .zip).
- A saída é uma pasta nova (nunca sobrescreve: `nome (2)`…) com `<nome do projeto>.chris` (caminhos relativos com `/`), `media/`, `animacoes/<pasta>/`, `legendas/<nome>.srt`, `fonts/`, `renders/`, `.chris-cache/transcricoes/` e `memoria.md`. O arquivo do projeto aberto nunca é alterado; o novo é validado e relido antes de terminar, e uma falha ou cancelamento apaga a pasta parcial.
- **Trechos usados** (`usedSourceRanges`): saem do mesmo `resolveTimeline` do render e do preview, então incluem as sobras usadas pelos dissolves. Com a margem, cada intervalo é limitado à duração da mídia, o início é alinhado ao quadro e intervalos que se tocam são unidos (`mergeRanges`). Cada intervalo vira um arquivo (`-ss` antes do `-i`, x264 CRF 16 `medium`, AAC 256k, `-fps_mode passthrough`, tags de cor da fonte no grafo com `setparams` e nas opções de saída) e um asset (`id`, ou `id_1`, `id_2`… quando há mais de um); os clipes recebem o novo asset e `in`/`out` deslocados (`rewriteProject`).
- HyperFrames: a pasta da animação é copiada com as datas preservadas, então a impressão digital é a mesma e o WebM já renderizado (`.chris-cache/hyperframes`) é copiado junto: o projeto exportado não precisa renderizar a animação de novo.
- Grupo desmarcado que a timeline usa: o asset fica com o caminho absoluto original, com aviso. Mídias não usadas ficam de fora, a menos que `includeUnused`.
- **Como .zip** (`options.zip`): os arquivos são montados numa pasta oculta `.<nome>.tmp-<aleatório>` ao lado do destino (mesmo disco), compactados em `<destino>/<nome>.zip` (ou `<nome> (2).zip`…, com a pasta de dentro com o mesmo nome) e a pasta temporária é apagada no `finally`, também em erro ou cancelamento (aí o `.zip` parcial também sai). No destino fica só o `.zip`.
- O `.zip` (`server/zip.ts`) é escrito em streaming: textos com deflate, mídia armazenada, ZIP64 acima de 4 GB, nomes em UTF-8.
- Testes: `test/export.test.ts` (plano puro e exportações reais pelo servidor nos dois modos, reabertas, validadas e renderizadas em rascunho) e `test/export-ui.test.ts` (o diálogo no Chrome headless).

### Google Drive
- **Login** (`src/server/google-oauth.ts`): OAuth 2.0 para apps instalados. `POST /api/drive/connect` abre um servidor temporário em `http://127.0.0.1:<porta aleatória>/callback` (redirecionamento loopback), gera `state` e PKCE (S256) e devolve a URL de consentimento (no app ela abre no navegador com `shell.openExternal`; no navegador, a interface abre numa aba nova). O código é trocado em `https://oauth2.googleapis.com/token` (`access_type=offline`, `prompt=consent`); o e-mail vem de `oauth2/v3/userinfo`. Só o **refresh token** é guardado, com o e-mail, o segredo do cliente e a chave do Picker, num terceiro `SecretStore` (`google-drive.enc` no app; fora dele `google-drive`, 0600); o ID do cliente e o número do projeto podem ficar no `settings.json`. Nenhum token volta para a interface (`GET /api/drive/status` traz só `configured`, `connected`, `email`, dicas `…wxyz`, `pending` e `error`). O access token fica em memória e é renovado quando vence ou num 401; `invalid_grant` apaga o token e a interface mostra "desconectado" com o pedido para conectar de novo. `POST /api/drive/disconnect` revoga em `oauth2.googleapis.com/revoke`. Mudanças viram o evento `{type: "drive"}`.
- **Cliente OAuth**: Configurações > variáveis `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET` (e `GOOGLE_PICKER_API_KEY`/`GOOGLE_CLOUD_PROJECT_NUMBER`) > `dist/google-oauth.json` gerado no build pelo `scripts/google-oauth-config.mjs` (o CI passa os segredos do GitHub de mesmo nome no `npm ci` dos instaladores).
- **Escopo** `drive.file` + `openid email`: não sensível (app publicável em Produção sem auditoria, refresh token sem validade de 7 dias), mas o app só vê o que criou e o que o usuário escolheu no Google Picker. Por isso: exportações vão por padrão para a pasta `chriscut` que o app cria no Meu Drive (`list?folder=app`); outra pasta vem do Picker (dá para criar arquivos dentro dela); a importação lista o que o app enxerga (`GET /api/drive/projects`: arquivos `application/json` com nome `.chris`/`project.json` cuja pasta é visível, e `.zip`) e o Picker cobre o resto. Uma pasta enviada à mão e escolhida no Picker pode não mostrar os filhos: a importação responde com uma mensagem que sugere o `.zip`.
- **Google Picker**: widget web (`apis.google.com/js/api.js`) que precisa do access token, da chave de API e do app id. `POST /api/drive/picker {mode}` cria uma sessão e a interface abre `/drive-picker?session=…` numa janela própria (no app, uma janela do Electron; no navegador, um popup). Essa página mínima pega o token só para a sua sessão (`GET /api/drive/picker/:session/config`, válida enquanto a sessão espera, 15 min no máximo) e devolve a escolha (`POST /api/drive/picker/:session {docs}`); a interface consulta `GET /api/drive/picker/:session`.
- **Drive API v3** (`src/server/google-drive.ts`, `fetch` puro): listagem com `pageToken`, `supportsAllDrives`/`includeItemsFromAllDrives`, atalhos para pastas viram pastas; criação de pastas; envio **retomável** (`uploadType=resumable`) em partes de 8 MB, com 429/5xx/erros de rede repetidos com espera exponencial e retomada a partir do `Range` que o Google confirma (sessão expirada recomeça); download em streaming para `.part` com retomada por `Range`. Erros viram mensagens em português (`DriveError`).
- **Exportar**: `POST /api/export` com `options.drive = {folderId}` (`"app"` ou um id) exporta numa pasta temporária, envia a pasta inteira (ou só o `.zip`) para uma subpasta nova (nome livre: "nome (2)" se já existir) e apaga a cópia local; etapas "Preparando…" e "Enviando para o Google Drive (x de y)"; o resultado ganha `drive: {id, name, kind, url, files, bytes}`. O gancho em `export-project.ts` é pequeno e chama `exportToDrive`.
- **Importar**: `GET /api/drive/inspect?folder=` (projetos `.chris`/`project.json`, `.zip`, tamanho, arquivos do Google Docs pulados, destino sugerido) e `POST /api/drive/import {folderId|zip, dest?, project?}` → job `drive`. Baixa a árvore inteira (nomes adaptados ao Windows/macOS) para `Documentos/ChrisCut/Google Drive/<nome>` (ou "<nome> (2)"), ou baixa e extrai o `.zip` (`src/server/unzip.ts`: leitor mínimo, stored/deflate, ZIP64, recusa caminhos fora da pasta) e confere que o projeto abre. A interface abre o resultado como "Abrir projeto" (`desktop.openRecent` no app; `/api/project/open` e recarregar no navegador).
- **Tela inicial do app**: sem projeto aberto não há servidor; `startDriveServer` sobe um servidor só com as rotas do Drive e os jobs, que serve `drive.html` (segunda entrada do Vite).
- **Interface**: `web/src/ui/drive.ts` (seção das Configurações, navegador de pastas, destino "Este computador | Google Drive" na tela de exportação, diálogo de importação).
- Testes: `test/google-drive.test.ts` (login com PKCE/state, segredo fora do `settings.json`, `invalid_grant`, listagem, envio em partes com 503, exportação nos dois modos, importação de pasta, `.chris` e `.zip`, Picker simulado) e `test/drive-ui.test.ts` (a interface no Chrome headless). Tudo contra um Google falso (`test/fake-google.ts`, opção `googleFetch`): nunca os endpoints reais.

### Configurações do usuário
- `src/server/settings.ts`: `settings.json` em `%APPDATA%\ChrisCut` (mac: `~/Library/Application Support/ChrisCut`; Linux: `~/.config/ChrisCut`; `CHRISCUT_SETTINGS` muda o caminho; os testes usam `test/.tmp`). Modelo, esforço, pasta de recursos e tamanho do proxy.
- A chave da API fica num `SecretStore` separado: no app, `safeStorage` do Electron (DPAPI no Windows, Keychain no macOS) em `anthropic-key.enc`; fora dele, um arquivo `anthropic-key` com permissão 0600. `GET /api/settings` nunca devolve a chave, só os 4 últimos caracteres.
- Rotas: `GET/PUT /api/settings`, `POST /api/settings/check-key` (chama `models.retrieve`; os testes trocam por `keyCheck`).
- **Chaves da ElevenLabs** (transcrição): uma lista, tentada em ordem. A lista inteira (`{id, key, label, lastError, lastUsedAt}` em JSON) fica num segundo `SecretStore`: no app, `elevenlabs-keys.enc` (safeStorage); fora dele, `elevenlabs-keys` com permissão 0600. Nunca vai para o `settings.json`; `GET /api/settings` só traz `elevenLabsKeys` com os 4 últimos caracteres (`hint`), o rótulo, o último erro e o último uso. Rotas: `POST /api/settings/elevenlabs-keys {key, label?}`, `DELETE /api/settings/elevenlabs-keys/:id`, `PUT /api/settings/elevenlabs-keys/order {ids}` (todas devolvem o `SettingsView`) e `POST /api/settings/elevenlabs-keys/:id/test` (`GET /v1/user/subscription`: devolve `{ok, detail}` com os créditos restantes, ou 400 com o problema).

### Transcrição e cortes automáticos
- **Fluxo:** `POST /api/transcripts/:assetId {force?, language?}` cria um job `transcribe` ("Transcrição: <arquivo>"), com as etapas "Extraindo o áudio" (ffmpeg: AAC mono 16 kHz a 48 kb/s, ~22 MB por hora), "Transcrevendo (ElevenLabs)" e "Analisando com o Claude". O job leva `assetId` (no `JobSummary`), para a interface achar o job de cada vídeo depois de recarregar. Sem chave da ElevenLabs a rota responde 400 com uma mensagem que começa com "Nenhuma chave do ElevenLabs" e aponta para ⚙ Configurações → Transcrição. A interface calcula as pausas com `pauseCuts`, aplica as escolhas do usuário e manda tudo em `cuts` com `pauseMin: null`; `keptRanges` aplica as pausas ligadas recebidas e só gera outras quando `pauseMin` não é nulo (união: nada conta duas vezes).
- **ElevenLabs** (`src/server/elevenlabs.ts`): `POST https://api.elevenlabs.io/v1/speech-to-text`, cabeçalho `xi-api-key`, formulário multipart com `model_id` (`SCRIBE_MODEL`), `file`, `timestamps_granularity=word`, `tag_audio_events=true` e `language_code` só quando pedido (o padrão detecta o idioma). Palavras `spacing` são descartadas; `audio_event` vira `type: "event"`. Troca de chave: 401/402/403/429 (sem créditos, inválida, sem permissão, limite de uso) grava `lastError` na chave e tenta a próxima; 5xx tenta mais uma vez com a mesma chave e depois passa para a próxima; outros erros (400, rede) param na hora. Sucesso limpa o erro e grava `lastUsedAt`. Os testes trocam o fetch por uma API falsa (`elevenLabsFetch`); nunca chamam a ElevenLabs.
- **Análise** (`src/server/transcript-analysis.ts`): o Claude Code pelo Agent SDK, como o chat (mesmo binário, conta/chave, modelo e esforço das Configurações; `agentQuery` nos testes), numa consulta única sem ferramentas (`tools: []`, `persistSession: false`) com saída estruturada (`outputFormat` JSON Schema). A entrada são as palavras numeradas com tempos; a saída (validada com zod) traz o texto legível das palavras que mudam e os cortes (`erro`, `repeticao` — fica a última tentativa boa —, `hesitacao`, `som`, `fora`, `outro`) com nota em português e `confident` (vira o `enabled` padrão). Resposta inválida volta uma vez com o erro; se falhar de novo, o bundle ganha `analysisError` (a transcrição fica). Transcrições longas vão em trechos de 1.500 palavras com 120 de sobreposição; cada palavra e cada corte vêm do trecho em cujo "miolo" estão, e cortes que se sobrepõem são unidos.
- **Cache:** `<projeto>/.chris-cache/transcricoes/<assetId>.json` (`TranscriptBundle`), com a chave do arquivo de mídia (`contentKey` de caminho, tamanho e data): se o arquivo mudar, a transcrição deixa de valer. Sem `force`, uma transcrição válida é reaproveitada e só a análise que faltar é refeita. `POST /api/transcripts/:assetId/analyze {instructions?}` refaz só a análise; `GET /api/transcripts/:assetId` devolve o bundle (404 sem transcrição válida); `GET /api/transcripts` lista `{assetId, hasAnalysis, createdAt}`. Cada gravação avisa a interface com `{type: "transcript", assetId}`.
- **Cortes na timeline** (`src/core/transcript.ts`, puro, usado pela interface e pelo chat): `pauseCuts` (pausas longas, ids `p<palavra antes>`), `keptRanges` (mídia menos os cortes ligados, alargados até o silêncio em volta mantendo `pad` = 0,12 s, unidos, sem pedaços menores que 2 quadros a 30 fps), `cleanText` e `insertTranscribed` (um clipe por trecho, emendados em quadros inteiros, numa trilha livre ou nova; com legendas, itens em `subtitles.items` agrupados como as legendas animadas, com `words` no tempo da timeline, substituindo as legendas daquele trecho).
- **Chat:** ferramentas `transcribe_video`, `read_transcript` (texto compacto: palavras, cortes, pausas, texto limpo) e `apply_transcript_cuts` (chama `insertTranscribed` e grava pelo mesmo caminho das outras edições). O prompt manda sempre pedir a aprovação do usuário antes de inserir.

### App desktop (Electron)
- `src/electron/main.ts` (ESM) roda o mesmo `startServer` no processo principal e abre a janela em `http://127.0.0.1:<porta>`. A tela inicial (`electron/start.html`) lista projetos recentes (guardados em `desktop.json`, junto com o tamanho da janela).
- O ffmpeg vem em `resources/ffmpeg` (Windows: builds win64 GPL do BtbN, baixados por `scripts/get-ffmpeg-win.ps1`; Mac: builds estáticos arm64 de ffmpeg.martin-riedl.de, baixados por `scripts/get-ffmpeg-mac.sh`, em `Contents/Resources/ffmpeg`); o main define `CHRIS_FFMPEG`/`CHRIS_FFPROBE`.
- `enable-unsafe-swiftshader`: garante WebGL2 mesmo sem GPU (máquinas virtuais, CI).
- Links externos abrem no navegador; fechar a janela com edição não salva pergunta antes.
- Instalador: electron-builder, NSIS assistido por usuário com o mínimo de telas (opções → progresso → fim), sem administrador nem escolha de pasta (`npm run dist:win`); no Mac, um `.dmg` arm64 (`npm run dist:mac`). O `extraResources` do ffmpeg fica nos blocos `win` e `mac` do `package.json`.
- **Arquivos `.chris`:** o ícone de documento é `build/file-icon.png` (quadrado, 512 ou 1024 px). O hook `beforePack` (`scripts/file-icons.cjs`, sem dependências) gera dele `build/file-icon.ico` e `build/file-icon.icns` (não versionados). Mac: `mac.fileAssociations` (`CFBundleDocumentTypes`, papel Editor, rank Owner, ícone `file-icon.icns`) mais o UTI exportado `com.christianoguedes.chriscut.project` (conforma a `public.json`, extensão `chris`, MIME `application/x-chriscut-project`) em `mac.extendInfo`; o Finder registra ao copiar o app. Windows: o `fileAssociations` do electron-builder registraria sempre (e só funciona por máquina), então a associação fica em `build/installer.nsh` (`nsis.include`): página "Opções" com a caixa "Associar arquivos .chris ao ChrisCut" (marcada; instalação silenciosa também associa), que grava em `HKCU\Software\Classes` a extensão `.chris` → ProgID `ChrisCut.project` (ícone `resources\file-icon.ico`, `shell\open\command` = `"<exe>" "%1"`) e avisa o Explorer (`SHChangeNotify`); desmarcada ou na desinstalação, remove (só se for nossa). A página de "para quem instalar" é pulada (`customInstallMode`: sempre só o usuário atual). O arquivo é UTF-8 com BOM (o makensis lê sem BOM na página de código do sistema).
- O app recebe o arquivo pelo `argv` (Windows, também na segunda instância) ou pelo evento `open-file` (Mac); aceita `.chris` e `.json`.
- Sem conta de desenvolvedor da Apple: `identity: null` e o hook `afterPack` (`scripts/mac-adhoc-sign.cjs`) assina o `.app` ad-hoc (`codesign --sign -`) antes do `.dmg`. O Apple Silicon não roda binário Mach-O sem assinatura válida, e as mudanças do electron-builder no bundle quebram a do Electron. Binários em `Resources` (ffmpeg, o CLI do Claude Code, módulos nativos) mantêm a assinatura que já é válida; os outros recebem a ad-hoc. Sem notarização: na primeira abertura o usuário usa botão direito → Abrir (ou `xattr -dr com.apple.quarantine`).
- macOS (Apple Silicon): no app o ffmpeg vem embutido; na instalação manual (desenvolvimento) vem do Homebrew (`ffmpeg-full`, procurado em `/opt/homebrew/opt/ffmpeg-full/bin` por `core/ffmpeg.ts`) ou de `npm run ffmpeg:mac` com `CHRIS_FFMPEG`; o main põe `/opt/homebrew/bin` e `/usr/local/bin` no PATH (app aberto pelo Finder recebe um PATH mínimo), cria o menu do app (Configurações, Sair) e o Editar, e trata `open-file` (`.chris` ou `project.json` aberto pelo Finder ou solto no Dock). Fechar a janela encerra o app, como no Windows.

### CI (GitHub Actions)
- `.github/workflows/build.yml`: job `test` no Ubuntu (ffmpeg, xvfb, Chromium do Playwright, typecheck e todos os testes, incluindo o app Electron) a cada push e pull request.
- Numa tag `vX.Y.Z` (igual à versão do `package.json`) ou rodando o workflow à mão (`workflow_dispatch`) rodam também:
  - `windows`: baixa o ffmpeg, confere filtros (`zscale`, `tonemap`, `ass`, `chromakey`, `perspective`), codificadores e o decodificador VP9, roda os testes de render no Windows, confere o `claude.exe` e o HyperFrames e gera o `.exe`;
  - `macos` (runner arm64 `macos-15`): baixa o ffmpeg estático arm64, confere os mesmos recursos, que é arm64 e que só depende de bibliotecas do sistema, roda os testes de render, mídia e HyperFrames (headless shell do Playwright) com ele, confere o CLI do Claude Code (darwin-arm64) e o HyperFrames, gera o `.dmg` e confere o `.app` (`codesign --verify --deep --strict`, assinatura válida em todo binário Mach-O, ffmpeg e Claude Code dentro do app, o Electron do app rodando).
  - Os dois sobem o instalador como artefato do run.
- Só na tag, o job `release` (depois de `test`, `windows` e `macos`) baixa os artefatos e publica uma Release com o `.exe` e o `.dmg` e as notas tiradas dos commits desde a tag anterior. À mão, nada é publicado.

## Fases

1. **Núcleo** ✅: schema, servidor, import com proxies, render via ffmpeg pela CLI e pela API, testes de ponta a ponta.
2. **Preview** ✅: compositor WebGL2 no navegador, pool de `<video>` com preparação antecipada dos próximos clipes, relógio mestre, chroma key em shader (mesma fórmula do ffmpeg), PNG, transform, legendas em HTML por cima, troca 16:9/9:16, quadro do original 4K quando pausado.
3. **Timeline e inspetor** ✅: trilhas, arrastar, aparar, cortar, encaixe magnético e zoom; alças de transform no preview; chroma key com presets, seletor RGB e conta-gotas; editor de legendas; biblioteca de mídia com importação; desfazer/refazer e salvamento automático.
4. **Animação e chat** ✅: keyframes (posição, zoom, rotação, opacidade) no preview e no render, cross dissolve no estilo do Premiere, atalhos do Premiere, chat com o Claude dentro do editor (modelo e esforço escolhíveis), `snapshot` e render de trecho.
5. **Recursos e músicas** ✅: pasta de recursos compartilhada (transições, logos, vinhetas, músicas) e busca de música de fundo em catálogos públicos com pré-escuta e download sob demanda.
6. **App e mídia** ✅: app Electron com instaladores para Windows e Mac Apple Silicon gerados no CI, Configurações (chave, modelo, esforço), HDR→SDR, proxies 720p com fps constante, forma de onda.
7. **Agente e HyperFrames** ✅: chat com o Claude Code (age no computador, permissões com freio, login da assinatura), contexto exato em cada mensagem, screenshot sob demanda, memórias global e do projeto, animações HyperFrames como clipes, legendas animadas palavra por palavra (padrão UFCAT) na exportação.
8. **Acabamento:** mais tipos de transição, atualização automática do app e instalador assinado.

## Limitações conhecidas
- O tone mapping HDR é fixo (hable, 100 nits); ainda não há ajuste por clipe.
- Os instaladores não são assinados (aviso do SmartScreen no Windows; no Mac, assinatura ad-hoc sem notarização: botão direito → Abrir na primeira vez) e não se atualizam sozinhos. Não há build para Mac Intel.
- Clipes de vídeo são normalizados para o `fps` do projeto (`fps=`). Ainda não há controle de velocidade nem de reverso.
- Legendas animadas: um estilo de animação (palavra por palavra), visto em movimento só no vídeo exportado.
- Só existe um tipo de transição (dissolve). Keyframes não animam o chroma key, o volume nem o recorte.
- No preview, `audio.volume` acima de 1 fica limitado a 1 (o render aplica o valor real).
- Precisão do preview em torno de 1 quadro durante a reprodução; com o vídeo pausado, o quadro é exato.
- Transcrição: o áudio é enviado inteiro num só pedido à ElevenLabs (sem dividir arquivos muito longos); o job divide a fila com os proxies (2 ao mesmo tempo).
