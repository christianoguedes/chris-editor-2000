# Arquitetura

```
┌──────────────────────────────────────────────────────────────┐
│                    project.json  (fonte única)               │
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

**Princípio central:** tudo passa pelo `project.json`. Não existe estado escondido na interface. Isso é o que permite a um agente "abrir o app com a edição já montada".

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
  core/project-io.ts  ler e gravar project.json (gravação atômica), caminhos
  render/plan.ts      project → comando ffmpeg + grafo de filtros
  render/ass.ts       legendas estáticas (ASS/libass)
  render/render.ts    executa o render (final ou rascunho)
  server/             Express + WebSocket + fila de jobs (+ serve a interface compilada)
  server/chat.ts      chat com o Claude: loop de ferramentas com streaming
  server/recursos.ts  pasta de recursos (categorias, metadados de crédito em .recursos.json)
  server/catalog.ts   catálogos de música (Incompetech, Openverse): busca, preview, download
  server/net.ts       fetch que respeita HTTPS_PROXY
  server/settings.ts  configurações do usuário (settings.json) e a chave da API, guardada à parte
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
- `-fps_mode passthrough` mantém **os mesmos timestamps do original**, então todo tempo do `project.json` vale para os dois.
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
- **Gancho de automação:** `window.chrisEditor` oferece `seek(t)` (que espera o quadro exato ficar pronto), `state()` e `engine`. Os testes usam esse gancho, e o `snapshot` da fase 4 também vai usar.
- **Teste de fidelidade:** o `test/preview.test.ts` abre a interface no Chrome headless, posiciona em vários instantes e compara pixel a pixel com o quadro do render final. Na amostra, a diferença média fica em 6–7 numa escala de 0 a 255; o que sobra são bordas e detalhes finos que o proxy de 480p naturalmente perde.

### Edição (fase 3)
- **Operações puras** em `src/core/edit.ts` (sem DOM e sem Node): mover, aparar início/fim, cortar, duplicar, excluir, trilhas, legendas e pontos de encaixe. Cada uma recebe um projeto e devolve outro, com tempos arredondados para o quadro. Os mesmos módulos podem ser usados por agentes ou pela CLI.
- **Store** (`web/src/state/store.ts`): guarda o projeto, a seleção e o histórico (até 200 passos). `apply()` é uma edição terminada: valida com o schema, entra no histórico e é salva. Durante um arraste, `transient()` atualiza só a tela, e `commit()`/`cancel()` fecham o gesto (um arraste vira um único passo de desfazer).
- **Salvamento:** `PUT /api/project` 400 ms depois da última edição. O servidor ecoa a gravação pelo WebSocket; a store compara o conteúdo (JSON com chaves ordenadas) e ignora o próprio eco, mas aplica edições externas (de um agente) na hora.
- **Timeline** (`web/src/ui/timeline.ts`): DOM simples, com pixels por segundo ajustáveis. O ímã encaixa em 0, no cursor e nas bordas dos outros clipes e legendas, a até 8 px.
- **Alças no preview** (`web/src/ui/handles.ts`): convertem a posição do mouse para coordenadas do quadro final e usam o mesmo `placeClip()` do render para achar o clipe sob o mouse (inclusive girado). O conta-gotas lê a cor do quadro **original** da fonte, antes do chroma key.
- **Mídia:** `GET /api/fs` lista pastas do computador (no Windows, também as letras de unidade) para o diálogo "Importar…", que só registra o caminho. O arrastar do Explorer usa `POST /api/upload`, que grava uma cópia em `media/`. Em ambos os casos o proxy começa a ser gerado na hora.
- **Testes:** `test/edit.test.ts` cobre as operações puras; `test/editor.test.ts` dirige a interface no Chrome headless com mouse e teclado (arrastar, aparar, cortar, alças, chroma, legendas, biblioteca) e confere o `project.json` gravado e um render depois das edições.

### Animação e transições (fase 4)
- **Keyframes** (`src/core/animation.ts`): tempos relativos ao início do clipe; o `ease` de um keyframe vale para o trecho até o próximo. O preview avalia em JS a cada quadro (`transformAt`); o render compila a mesma curva para uma expressão do ffmpeg (`keyframeExpr`), com as mesmas fórmulas de suavização.
- **Geometria animada no render:** cada quadro da fonte é esticado sobre uma tela intermediária e reposicionado com o filtro `perspective` (cantos calculados por expressão a cada quadro, `eval=frame`), o que dá posição, zoom e rotação animados num único filtro, com bordas transparentes.
- **Opacidade animada:** `sendcmd` muda o fator do `lut` do canal alfa só nos quadros em que o valor muda (arquivo de comandos ao lado do grafo). O áudio usa `volume` com expressão.
- **Dissolve** (`applyTransitions` em `core/timeline.ts`): clipes encostados na mesma trilha viram cross dissolve centrado no corte, usando as alças (o clipe da direita começa mais cedo, o da esquerda termina mais tarde); o da direita aparece por cima do da esquerda, que fica opaco, como no Premiere. Faltando alça, o dissolve é deslocado ou encurtado, com aviso. Sem vizinho, vira aparecer/sumir do transparente. O resultado é o mesmo para o preview e para o render, porque os dois usam esse mesmo resolvedor.
- **Teste de paridade:** `test/animation.test.ts` compara preview e render em instantes no meio de animações e de um dissolve.

### Atalhos
- O despacho fica em `web/src/main.ts` e a lista mostrada no painel "?" em `web/src/ui/shortcuts.ts`: mudou um, mude o outro. J/K/L acima de 1× (e para trás) posiciona o preview a cada quadro de tela, em vez de tocar os vídeos.

### Chat com o Claude
- Roda no **servidor** (`src/server/chat.ts`): é lá que estão a credencial e as ferramentas. Um loop manual com `messages.stream`, *adaptive thinking* com resumo, `output_config.effort` e cache de prompt automático. O manual `docs/FORMATO-DO-PROJETO.md` vai no prompt de sistema.
- **Ferramentas:** `get_project`, `patch_project` (JSON Patch), `update_project`, `view_frame` (render de um quadro em rascunho, devolvido como imagem), `import_media`, `list_folder`, `render_video`, `list_recursos`, `search_music`, `use_music`, `use_recurso`. As entradas são validadas com Zod antes de rodar; uma edição inválida volta para o modelo como erro com o caminho do campo, sem mudar nada.
- As edições passam pelo mesmo `setProject` do `PUT /api/project`, então a interface recebe o novo projeto pelo WebSocket como qualquer edição externa (e pode desfazer).
- Cada mensagem leva o contexto do editor: cursor, seleção e marcas I/O.
- A interface recebe a conversa pelo WebSocket (`{type: "chat"}`: itens novos e pedaços de texto em streaming). A conversa (incluindo o histórico exato enviado à API) fica em `.chris-cache/chat.json`.
- Credencial: a chave das Configurações (⚙) quando existe; senão o cliente sem argumentos do SDK (`ant auth login` ou `ANTHROPIC_API_KEY`). O cliente é recriado quando a chave muda. Sem credencial, o chat mostra um botão para abrir as Configurações.
- Modelo e esforço padrão vêm das Configurações; o seletor do chat muda só a conversa.
- Os testes (`test/chat.test.ts`) trocam a API por um modelo roteirizado (`chatStream`), sem rede.

### Recursos e catálogos de música
- A pasta de recursos é global (`~/Documents/chris-editor/Recursos`, ou `--recursos`/`CHRIS_EDITOR_RECURSOS`), com as subpastas Transições, Logos, Vinhetas e Músicas. Crédito, licença e origem de cada arquivo ficam em `.recursos.json` na raiz; ao importar um recurso no projeto, esses campos vão para o asset (`credit`, `license`, `source`).
- Rotas: `GET /api/recursos`, `GET /api/recursos/file?path=` (com *range*), `POST /api/recursos/add|upload|from-asset|import`, `DELETE /api/recursos?path=`. Caminhos fora da pasta são recusados. Mudanças avisam a interface com `{type: "recursos"}`.
- **Incompetech:** o índice `pieces.json` (~1.400 músicas) é baixado uma vez e guardado por 7 dias em `Recursos/.catalogo`; a busca (sem acento, por palavra, gênero, clima, duração) roda localmente. **Openverse:** a API pública (`/v1/audio/?category=music`), com cache de 1 h; o limite anônimo (429) vira uma mensagem com o tempo de espera.
- **Pré-escuta:** `GET /api/catalog/preview?id=` repassa o áudio remoto em streaming, encaminhando o cabeçalho `Range` (dá para pular no meio da música) sem gravar nada. `POST /api/catalog/download` salva em `Músicas/` uma única vez.
- O `fetch` do Node ignora `HTTPS_PROXY`; `net.ts` usa o `EnvHttpProxyAgent` do undici quando a variável existe.
- `placeRecurso` (puro, roda no navegador e no servidor) decide trilha, tempo, transform e chroma de cada categoria; a interface e o chat usam a mesma função. Vinheta no início usa `insertGap` (empurra clipes e legendas).
- Os testes (`test/recursos.test.ts`) usam um `catalogFetch` falso, sem rede.

### Cor
- O render final é marcado como **BT.709** (`-colorspace/-color_primaries/-color_trc bt709`), que é o que players e navegadores assumem para HD.
- Imagens RGB (PNG/JPG) são convertidas para YUV com BT.709. Os valores YUV das fontes de vídeo passam sem alteração. Assim o preview (o navegador decodificando o proxy) e o render exibido num player mostram as mesmas cores.

### O `project.json` como estado completo
- O estado da tela que importa para a sessão (cursor, marcas I/O, seleção, zoom, ímã, aba, chat aberto) fica em `project.editor`. O `EditorStore` muda essa seção com `setView` (sem passo no desfazer; grava com 800 ms de espera, sem atrasar o salvamento de uma edição). Ao receber um projeto de fora, compara o conteúdo sem `editor`: se só o `editor` mudou, emite `"view"` e a interface segue (seek, seleção, zoom); se o conteúdo mudou, vira um passo de desfazer como antes. Desfazer não volta o cursor.
- O cursor é gravado quando para (pausa, seek), nunca durante a reprodução.
- Ao receber um projeto, o store compara com a **última versão conhecida do servidor** (três vias), não só com a sua: um eco que só traz campos do `editor` não descarta uma edição local ainda não salva, e dos campos do `editor` só seguem os que o outro programa mudou (um agente que regrava o cursor que leu não puxa o cursor de volta).
- No servidor, ler o `project.json` do disco e gravá-lo passam por uma fila única (`exclusive`), e as alterações feitas pelo próprio servidor (importar, recursos, chat) usam `updateProject(fn)`, que relê o disco antes de aplicar `fn`.
- Ecos de salvamento sem mudança de mídia não redesenham a biblioteca nem a timeline (redesenhar cancelaria um arrasto em andamento).
- `resolveTimeline(..., { skipMissing: true })` no preview e no snapshot do servidor: um asset sem arquivo deixa só os clipes dele de fora. O render continua exigindo todos os arquivos.
- **Ninguém apaga o trabalho de ninguém.** Cada salvamento da interface leva no cabeçalho `x-chris-base` a chave do conteúdo da versão em que a edição começou (`core/content-key.ts`). O servidor relê o disco antes de gravar; se o arquivo mudou nesse meio tempo (um agente gravou e o vigia ainda não viu), um salvamento que só muda o `editor` é juntado à versão do agente, e uma edição de conteúdo é recusada com 409 e o projeto atual. A interface então mostra a versão do agente e a sua alteração fica a um Ctrl+Z. Sem o cabeçalho (agentes usando a API), o `PUT` grava direto, como antes.
- Se o `project.json` no disco não carrega (JSON quebrado ou inválido), o servidor manda `{type: "file-error"}` e a interface mantém a última versão válida com o aviso, até o arquivo ser corrigido (`message: null`).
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

### Configurações do usuário
- `src/server/settings.ts`: `settings.json` em `%APPDATA%\chris-editor` (Linux/mac: `~/.config/chris-editor`; `CHRIS_EDITOR_SETTINGS` muda o caminho; os testes usam `test/.tmp`). Modelo, esforço, pasta de recursos e tamanho do proxy.
- A chave da API fica num `SecretStore` separado: no app, `safeStorage` do Electron (DPAPI no Windows) em `anthropic-key.enc`; fora dele, um arquivo `anthropic-key` com permissão 0600. `GET /api/settings` nunca devolve a chave, só os 4 últimos caracteres.
- Rotas: `GET/PUT /api/settings`, `POST /api/settings/check-key` (chama `models.retrieve`; os testes trocam por `keyCheck`).

### App desktop (Electron)
- `src/electron/main.ts` (ESM) roda o mesmo `startServer` no processo principal e abre a janela em `http://127.0.0.1:<porta>`. A tela inicial (`electron/start.html`) lista projetos recentes (guardados em `desktop.json`, junto com o tamanho da janela).
- O ffmpeg vem em `resources/ffmpeg` (builds win64 GPL do BtbN, baixados por `scripts/get-ffmpeg-win.ps1`); o main define `CHRIS_FFMPEG`/`CHRIS_FFPROBE`.
- `enable-unsafe-swiftshader`: garante WebGL2 mesmo sem GPU (máquinas virtuais, CI).
- Links externos abrem no navegador; fechar a janela com edição não salva pergunta antes.
- Instalador: electron-builder, NSIS de um clique por usuário (`npm run dist:win`).

### CI (GitHub Actions)
- `.github/workflows/build.yml`, a cada push na `main`: job `test` no Ubuntu (ffmpeg, xvfb, Chromium do Playwright, typecheck e todos os testes, incluindo o app Electron) e, se passar, job `windows`: versão `0.1.<run_number>`, baixa o ffmpeg, confere os filtros necessários, roda os testes de render no Windows, gera o `.exe` e publica um Release `v0.1.<run_number>`.

## Fases

1. **Núcleo** ✅: schema, servidor, import com proxies, render via ffmpeg pela CLI e pela API, testes de ponta a ponta.
2. **Preview** ✅: compositor WebGL2 no navegador, pool de `<video>` com preparação antecipada dos próximos clipes, relógio mestre, chroma key em shader (mesma fórmula do ffmpeg), PNG, transform, legendas em HTML por cima, troca 16:9/9:16, quadro do original 4K quando pausado.
3. **Timeline e inspetor** ✅: trilhas, arrastar, aparar, cortar, encaixe magnético e zoom; alças de transform no preview; chroma key com presets, seletor RGB e conta-gotas; editor de legendas; biblioteca de mídia com importação; desfazer/refazer e salvamento automático.
4. **Animação e chat** ✅: keyframes (posição, zoom, rotação, opacidade) no preview e no render, cross dissolve no estilo do Premiere, atalhos do Premiere, chat com o Claude dentro do editor (modelo e esforço escolhíveis), `snapshot` e render de trecho.
5. **Recursos e músicas** ✅: pasta de recursos compartilhada (transições, logos, vinhetas, músicas) e busca de música de fundo em catálogos públicos com pré-escuta e download sob demanda.
6. **App e mídia** ✅: app Electron com instalador para Windows gerado no CI, Configurações (chave, modelo, esforço), HDR→SDR, proxies 720p com fps constante, forma de onda.
7. **Acabamento:** legendas animadas no render (Chrome headless com fundo transparente, depois HyperFrames), mais tipos de transição, atualização automática do app e instalador assinado.

## Limitações conhecidas
- O tone mapping HDR é fixo (hable, 100 nits); ainda não há ajuste por clipe.
- O instalador não é assinado (aviso do SmartScreen) e não se atualiza sozinho.
- Clipes de vídeo são normalizados para o `fps` do projeto (`fps=`). Ainda não há controle de velocidade nem de reverso.
- Legendas sem animação.
- Só existe um tipo de transição (dissolve). Keyframes não animam o chroma key, o volume nem o recorte.
- No preview, `audio.volume` acima de 1 fica limitado a 1 (o render aplica o valor real).
- Precisão do preview em torno de 1 quadro durante a reprodução; com o vídeo pausado, o quadro é exato.
