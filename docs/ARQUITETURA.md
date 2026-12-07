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
  core/timeline.ts    resolve o projeto em clipes com tempos absolutos e camadas         [funciona no navegador]
  core/srt.ts         ler e escrever SRT                                                 [funciona no navegador]
  core/ffmpeg.ts      localizar e executar ffmpeg/ffprobe (Windows/Linux/macOS)
  core/probe.ts       ffprobe → MediaInfo (tamanho já com rotação aplicada, áudio, HDR)
  core/proxy.ts       proxies 480p em cache
  core/project-io.ts  ler e gravar project.json (gravação atômica), caminhos
  render/plan.ts      project → comando ffmpeg + grafo de filtros
  render/ass.ts       legendas estáticas (ASS/libass)
  render/render.ts    executa o render (final ou rascunho)
  server/             Express + WebSocket + fila de jobs
  cli/index.ts        linha de comando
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

### Servidor
- Mantém um projeto aberto por vez. Valida cada gravação (erros com status 422 e caminhos legíveis) e recarrega sozinho se o arquivo for editado no disco por um agente.
- Serve a mídia com suporte a *range*, necessário para o `<video>` posicionar em qualquer ponto. Por padrão entrega o proxy quando ele existe; `?variant=original` força o original.
- A fila de jobs (proxies e renders) roda 2 jobs ao mesmo tempo, com progresso e cancelamento, e manda os eventos pelo WebSocket `/api/events`.

## Fases

1. **Núcleo** ✅: schema, servidor, import com proxies, render via ffmpeg pela CLI e pela API, testes de ponta a ponta.
2. **Preview:** compositor WebGL2 no navegador, pool de `<video>` com preparação antecipada dos próximos clipes, relógio mestre, chroma key em shader (mesma fórmula do ffmpeg), PNG, transform, legendas em HTML por cima, troca 16:9/9:16, quadro do original 4K quando pausado.
3. **Timeline e inspetor:** trilhas, arrastar, aparar, cortar, encaixe magnético e zoom; alças de transform no preview; chroma key com presets, seletor RGB e conta-gotas; editor de legendas; desfazer/refazer.
4. **Acabamento:** legendas e transições animadas no render (Chrome headless com fundo transparente, depois HyperFrames), `snapshot` para o agente conferir quadros, empacotamento Electron para Windows.

## Limitações conhecidas (fase 1)
- **HDR** (iPhone/Samsung) é detectado e gera aviso, mas ainda não é convertido para SDR.
- Clipes de vídeo são normalizados para o `fps` do projeto (`fps=`). Ainda não há controle de velocidade nem de reverso.
- Legendas sem animação.
