# Animações Remotion: análise e plano

> **Status: Fases 0 a 6 feitas, sem pendências (seções 14 a 20). Licença decidida: o Remotion é instalado à parte pela pessoa (seção 10.1).** Pesquisa de dezembro de 2026 com o Remotion **4.0.549** (versão `latest` no npm).
> O site remotion.dev está bloqueado na rede deste ambiente. Por isso as conclusões vêm do **código publicado no npm**: tipos e `dist` de `remotion`, `@remotion/player`, `@remotion/web-renderer`, `@remotion/renderer`, `@remotion/bundler`, `@remotion/studio-server` e `@remotion/codemods`. A licença foi lida no `LICENSE.md` do pacote, e a FAQ chegou por resultados de busca. As nove páginas de documentação usadas como referência estão na seção 13. Vale abri-las antes da Fase 0 para confirmar os detalhes.

## 1. Resumo

A ideia é que uma animação **Remotion** (React) seja um clipe da timeline com as mesmas capacidades que o HyperFrames já tem.

- **Abrir como sequência:** duplo clique abre a animação com timeline, inspetor e preview próprios.
- **Parâmetros por clipe:** cada clipe pode ter valores próprios para os parâmetros da animação.
- **Som pelo nosso mixer:** o áudio da animação toca e é exportado pelo mesmo caminho do resto do projeto.
- **Editor de código:** o mesmo editor da sequência, agora também para TSX.
- **Preview ao vivo:** a animação aparece no preview sem esperar render, com render quando o app está ocioso.

Pontos centrais da recomendação:

1. **O código continua sendo a fonte da verdade.** Os arquivos `.tsx` são para o Remotion o que o `index.html` é para o HyperFrames. Uma edição na sequência vira uma emenda mínima no código: muda o literal de um `interpolate()`, o `from`/`durationInFrames` de uma `<Sequence>` ou o `style` de um elemento `Interactive`. Nada de uma cópia da animação dentro do JSON do projeto.
2. **Reaproveitar o que o Remotion já publica, em vez de escrever um parser.** Desde a 4.0.475 o Remotion Studio edita animações visualmente e grava o resultado no código. As peças estão no npm:
   - `@remotion/codemods` e `@remotion/studio-server`, ambos **MIT**, com `updateSequenceProps`, `updateSequenceKeyframes`, keyframes que viram `interpolate()` e leitura do que é editável. Usam `recast` e `@babel/parser`.
   - Um **registro em tempo de execução**: cada `<Sequence>`, `<Audio>`, `<Video>`, `<Img>` e elemento `Interactive` se registra com início, duração, trilha, mídia, volume e controles editáveis.
   - É o equivalente exato do `@hyperframes/parsers` com `window.__timelines`.
3. **A sequência edita valores do React, não HTML** (pedido 3).
   - O modelo da sequência vem do registro em tempo de execução. Ele diz o que existe e quando, mesmo para código gerado por laço.
   - O que é editável e onde fica no código vem do `nodePath` de cada elemento.
   - Durante o arraste, o valor é sobreposto **na memória da página** (`overrideId` e `runtimeValues`, o mesmo mecanismo do Studio), a 60 fps e sem recompilar.
   - Ao soltar, o codemod grava o arquivo e a recompilação incremental confirma.
4. **O preview ao vivo usa o motor que já temos.**
   - A camada HTML-in-Canvas (`web/src/engine/live-layer.ts`) desenha uma página nossa (`/rm/<asset>/`) que monta a composição com o `<Player>` do Remotion e é controlada quadro a quadro com `seekTo`.
   - Assim posição, escala, opacidade, dissolve, chroma, ordem das camadas e "Ver no contexto" funcionam sem código especial, como no HyperFrames.
5. **O render roda dentro do próprio app**, com `renderMediaOnWeb` do `@remotion/web-renderer`. Ele aceita `transparent`, áudio, `allowHtmlInCanvas` e `frameRange`.
   - Roda numa janela escondida do Electron.
   - Não precisa baixar um Chrome nem embutir o binário nativo do `@remotion/renderer`, que tem 18 a 30 MB por plataforma.
   - O `@remotion/renderer` (Node) fica como reserva, se a Fase 0 mostrar diferença de fidelidade.
6. **Uma abstração comum de "motor de animação"**, para a interface da sequência (`web/src/ui/sequence.ts`), o render quando ocioso, as variáveis e o som servirem aos dois formatos sem duplicar código.
7. **⚠️ Licença: decidir antes de começar** (seção 10). O Remotion não é código aberto: o uso gratuito vale para pessoas, empresas de até 3 pessoas e organizações sem fins lucrativos. Os resultados de busca da FAQ dizem que **instituições de ensino e órgãos públicos não contam como sem fins lucrativos**. Uma universidade pública como a UFCAT provavelmente precisa de **Company License**.

## 2. O que muda em relação ao HyperFrames

| | HyperFrames (hoje) | Remotion |
|---|---|---|
| Fonte da animação | HTML + GSAP, sem compilar | TSX/React, **precisa de compilação** (bundle) |
| Tempo | Segundos | **Quadros** (`useCurrentFrame()`, `fps` da composição) |
| Estrutura | `data-start`/`data-duration`/`data-track-index` no HTML | `<Sequence from durationInFrames>`, `<Series>`, `<Interactive.*>`, ordem do JSX = ordem das camadas |
| Animação | Tweens GSAP (`tl.to`, keyframes) | `interpolate(frame, [entrada], [saída], {easing})`, `spring()`, ou código arbitrário |
| Parâmetros | `data-composition-variables` + `--variables` | **Esquema zod** da `<Composition schema>` + `defaultProps`/`inputProps` |
| Leitura e escrita do código | `@hyperframes/parsers` (Apache-2.0) | `@remotion/codemods` e `@remotion/studio-server` (MIT) |
| Estrutura em tempo de execução | `window.__timelines` (GSAP) | Registro de sequências do Remotion (`TSequence`: `from`, `duration`, `parent`, `timelineTrack`, `controls`, mídia) |
| Controle do tempo no preview | `timeline.seek(t)` | `playerRef.seekTo(frame)`. O React renderiza e o `delayRender` segura fontes e imagens |
| Render | CLI `hyperframes render` (Chrome) | `renderMediaOnWeb` (navegador, WebCodecs) ou `renderMedia` (Node + Chrome headless + binário nativo) |
| Som | `<audio>`/`<video>` do HTML, lidos por `composition-audio.ts` | `<Audio>`/`<Video>` registrados com `src`, `startMediaFrom`, `playbackRate`, `muted` e volume (número ou função por quadro). Também áudio sintetizado (`inline-audio`) |
| Licença | Apache-2.0 | **Remotion License** (gratuita só para alguns, seção 10) |

## 3. O que o Remotion 4.0.549 oferece (pesquisa no pacote)

| Peça | Pacote | O que faz | Uso para nós |
|---|---|---|---|
| Player | `@remotion/player` | `<Player component inputProps durationInFrames fps compositionWidth compositionHeight>` com `seekTo(frame)`, `getCurrentFrame()`, eventos (`seeked`, `waiting`, `resume`…) e `inputProps` reativos | Página ao vivo de cada clipe (`/rm/<asset>/`), na sequência e na timeline principal |
| Elementos editáveis | `remotion` (`Interactive.div`, `Interactive.h1`, `Interactive.svg`…, `withSchema`) | Elementos HTML/SVG registrados na timeline com `from`, `durationInFrames`, `trimBefore`, `style` e um **esquema de interatividade** (`number`, `translate`, `scale`, `rotation-degrees`, `transform-origin`…, cada um podendo ser `keyframable`) | São os elementos com cadeado aberto na nossa sequência |
| Registro em tempo de execução | `remotion` (`SequenceManager`, `TSequence`) | Árvore de sequências com `from`, `duration`, `parent`, `timelineTrack`, tipo (`sequence`/`audio`/`video`/`image`), `src`, volume, `controls` (esquema, `runtimeValues`, `overrideId`) e pilha de origem | Montar as trilhas e os clipes da sequência e os sons para o mixer |
| Codemods | `@remotion/codemods` (MIT), `@remotion/studio-server` (MIT) | `updateSequenceProps`, `updateSequenceKeyframes`, `add-keyframes`, `delete-keyframes`, `can-update-sequence-props`, `read-visual-control-values`, `parse-ast`. Gravam com `recast`, preservando o resto do arquivo, e devolvem o diff | Núcleo do "editar a sequência grava o código" |
| Props visuais | Studio (`saveDefaultProps`) | Grava `defaultProps` inline na `<Composition>` a partir do esquema zod | Editar o **padrão** de um parâmetro de dentro da sequência |
| Render no navegador | `@remotion/web-renderer` (`renderMediaOnWeb`) | Codifica com WebCodecs/mediabunny. Opções `transparent`, `muted`, `audioCodec`, `container`, `frameRange`, `scale`, `allowHtmlInCanvas`, `hardwareAcceleration`, `licenseKey`. Marcado como estável a partir da 4.0.491 | Render quando ocioso e exportação, dentro do Electron |
| Render no Node | `@remotion/renderer` (`renderMedia`) + `@remotion/bundler` (webpack/rspack) | O caminho oficial e mais completo. Baixa o Chrome headless e usa um binário nativo por plataforma | Reserva, se a Fase 0 mostrar diferença |
| Licenciamento | `@remotion/licensing` | Registro de uso para a Company License (`licenseKey`) | Ligar à chave da organização, se for comprada |
| Skills para agentes | `@remotion/studio-server` (`remotion-skill-names`) | O Remotion publica skills para assistentes de código | Base para o Claude gerar animações no nosso formato |

**O que conferir na documentação** (seção 13): os padrões exatos que o Studio aceita como editáveis, como `interpolate()` com faixas literais e `defaultProps` inline; as limitações de CSS do render no navegador; e o uso do HTML-in-Canvas no `renderMediaOnWeb`.

## 4. A animação Remotion dentro do projeto

### 4.1 Formato da pasta

Fica em `animacoes/<nome>/`, como hoje:

```
animacoes/tarja-remotion/
  remotion.chris.json   ← marcador: { "entry": "src/Root.tsx", "composition": "Tarja" }
  src/Root.tsx          ← registerRoot/<Composition id="Tarja" schema={…} defaultProps={…} …/>
  src/Tarja.tsx
  public/               ← staticFile(): imagens, fontes, áudio
  package.json          ← opcional
```

- **Asset novo `type: "remotion"`** no schema, com `path` (a pasta) e `composition` (o id). Uma pasta com várias `<Composition>` vira um asset por composição usada.
- **Dependências: um conjunto curado que vem no app.**
  - `remotion`, `@remotion/player`, `@remotion/shapes`, `@remotion/paths`, `@remotion/transitions`, `@remotion/noise`, `@remotion/layout-utils`, `@remotion/media`, `@remotion/google-fonts`, `zod` e `@remotion/zod-types`.
  - Ficam todos na mesma versão exata, e a compilação resolve as importações a partir da cópia do app.
  - Assim uma animação feita pelo Claude não precisa de `npm install` (centenas de MB por pasta).
  - Uma pasta com `package.json` e `node_modules` próprios também funciona: as importações que não são do conjunto curado vêm de lá.
  - Importação que não resolve vira erro de compilação no editor de código, com a dica "Peça ao Claude".
- **Compilação com esbuild** no servidor. Ele já vem no app através do Vite e do bundler do Remotion.
  - Gera `/rm/<asset>/bundle.js` com recompilação incremental (`context.rebuild()`, dezenas de ms) a cada mudança na pasta, com o observador recursivo que já existe.
  - React e Remotion entram como dependências **compartilhadas** (import map), uma cópia por página.
  - Erros de compilação aparecem no editor de código e no clipe, que mantém a última versão boa.

### 4.2 Quadros × segundos

- O projeto continua em segundos. A animação, em quadros.
- O servidor lê `fps`, `durationInFrames`, `width` e `height` da composição, executando `calculateMetadata` quando existe.
- A sequência mostra quadros na régua e as edições se encaixam no quadro (`frame = round(t × fps)`).
- Um clipe Remotion num projeto de 30 fps com composição de 60 fps funciona: o preview usa `floor(tLocal × fpsComposição)`.

## 5. Os seis pedidos

### 5.1 Parâmetros (pedido 1)

- **O esquema zod da `<Composition>` é a declaração.** O servidor executa a composição num contexto isolado (a mesma página ao vivo, sem desenhar) e transforma o esquema em JSON Schema. O `zod` 4 já faz isso (`z.toJSONSchema`).
- **Valores por clipe:** reaproveitar `clips[].variables`, que hoje guarda os valores do HyperFrames, como valores de `inputProps`. O formato do projeto não ganha um campo novo, só passa a aceitar objetos e listas além de texto, número e booleano.
- **Inspetor:** "Textos / Parâmetros", gerado do esquema.

  | No esquema | Campo no inspetor |
  |---|---|
  | `z.string()` | Texto |
  | `z.number().min().max()` | Número com arraste |
  | `zColor()` (`@remotion/zod-types`) | Cor |
  | `z.boolean()` | Caixa |
  | `z.enum()` | Lista |
  | `zTextarea()` | Texto longo |
  | `z.object()` | Grupo |
  | `z.array()` simples | Lista editável |
  | O resto | "Editar no código" |

  O padrão aparece como dica, com o botão de voltar ao padrão, como já funciona com as variáveis.
- **Preview:** os novos `inputProps` vão para o `<Player>` da página do clipe, **sem recarregar**: o React só re-renderiza e a camada ao vivo captura de novo. É mais simples que o `__chrisSetVariables` do HyperFrames.
- **Mudar o padrão** de dentro da sequência grava os `defaultProps` inline com o codemod. Se os `defaultProps` não forem inline, o campo mostra o cadeado.
- **Render:** a chave do vídeo é a impressão digital da pasta mais o hash dos valores, como já é hoje (`valuesKey`). Clipes com valores diferentes dos padrões ficam ao vivo no preview e ganham vídeo próprio na exportação.

### 5.2 Sequências editáveis (pedido 2)

**Abrir a sequência:** é a mesma experiência do HyperFrames. Duplo clique ou o menu "Abrir sequência", trilha de navegação `Projeto › Tarja`, Esc para voltar e "Ver no contexto".

**Timeline da sequência, montada a partir do registro em tempo de execução:**
- Cada `TSequence` com `showInTimeline` vira um clipe. As aninhadas (`parent`) aparecem recolhidas sob a mãe, como o Studio faz.
- A trilha vem de `timelineTrack`/`timelineOrder`. Na falta deles, uma trilha por irmão, na ordem do JSX (o último desenha por cima).
- `<Audio>` e `<Video>` viram clipes de áudio com forma de onda (`src`, `startMediaFrom`, `playbackRate`).
- Abaixo de cada elemento `Interactive`, as propriedades com keyframes aparecem como barras com losangos. Os keyframes vêm de `read-visual-control-values`, a partir do `interpolate()` gravado no código.
- Elementos gerados por `.map()` e componentes sem `Interactive` aparecem **com cadeado**: dá para ver e navegar, mas a edição é pelo código ou pelo Claude. É a mesma regra do HyperFrames (seção 5.3 de `PLANO-SEQUENCIAS.md`).

**O que dá para editar visualmente:**

| Edição na sequência | Vira no código |
|---|---|
| Mover ou aparar um clipe | `from`, `durationInFrames`, `trimBefore` da `<Sequence>`/`Interactive` (`updateSequenceProps`) |
| Trocar a ordem das camadas | Reordenar os irmãos no JSX (mover o nó, com `recast`) |
| Posição, escala, rotação, opacidade, origem pelo inspetor ou pelas alças do preview | `style` do elemento `Interactive`: valor fixo sem keyframes, ou keyframe no quadro atual (`updateSequenceKeyframes` gera ou altera `interpolate(frame, [...], [...], {easing})`) |
| Mover, apagar ou trocar a curva de um keyframe | `add-keyframes`/`delete-keyframes`/`batch-update-keyframe-settings` |
| Dissolve (entrada e saída) | Keyframes de `opacity` nas bordas, como no HyperFrames |
| Volume e fades de um `<Audio>` | Prop `volume` (número, ou `interpolate` por quadro para fades) |
| Texto de um elemento | Filho literal do JSX. Se vier de uma prop, edita o parâmetro (5.1) |

**Instâncias:** valem as mesmas regras do HyperFrames. Editar a sequência muda todos os clipes que usam a pasta, e "Separar este clipe" copia a pasta.

### 5.3 A sequência edita os valores do React, não HTML (pedido 3)

O fluxo de uma edição:

1. Você arrasta um valor no inspetor ou um keyframe na timeline.
2. **Ao vivo, sem tocar no disco:** a sequência manda o valor para a página da animação. A página o aplica em `runtimeValues` do elemento (chave `overrideId`), que é o mecanismo do próprio Remotion para o Studio. O React re-renderiza só aquele elemento e a captura atualiza no mesmo quadro.
3. **Ao soltar:**
   - O servidor aplica o codemod no arquivo indicado pelo `nodePath`.
   - Só o literal muda; o `recast` preserva comentários e formatação.
   - O servidor grava com escrita atômica e com o hash do texto lido, recusando com 409 se o arquivo mudou.
4. A recompilação incremental roda. A página carrega o módulo novo **sem recarregar** (troca do componente no `<Player>`, mantendo o quadro), e a sobreposição em memória é limpa.
5. O desfazer guarda `{arquivo, antes, depois}` na pilha única do projeto. É o mesmo caminho do `PUT /api/sequence/:assetId`, generalizado para vários arquivos.
6. Muda a impressão digital da pasta e o render em segundo plano volta para a fila.

**Regra de fidelidade:** a sobreposição em memória só vale durante o arraste. O que fica é sempre o que o código compilado produz, então o preview nunca mostra algo que a exportação não mostraria.

**O que fica somente leitura** (cadeado, "Peça ao Claude ou edite o código"):
- `spring()` com configuração calculada.
- Valores vindos de variáveis JS ou de `Math.random()`.
- Elementos gerados em laço.
- Componentes de terceiros sem esquema.
- CSS arbitrário.

O Claude é orientado (seção 8) a escrever no padrão editável: `Interactive.*`, `interpolate` com faixas literais e `defaultProps` inline.

### 5.4 Som (pedido 4)

- **No preview:** o registro em tempo de execução já lista os `<Audio>`/`<Video>` com `src`, `startMediaFrom`, `playbackRate`, `muted` e volume. Isso vira o mesmo modelo de `CompositionSound` do HyperFrames (`src/core/composition-audio.ts`), e o **nosso mixer** (`web/src/engine/sound-pool.ts`) toca. A página da animação fica muda (`<Player muted>`).
  - Sincronia, volume, keyframes, fades, mudo e forma de onda já existem.
  - Volume em função (`volume={(f) => …}`) é amostrado por quadro e vira uma curva de ganho.
- **Na exportação:** o ffmpeg mistura esses arquivos (`src/render/plan.ts`), como faz com o som do HyperFrames. O vídeo da animação é renderizado mudo, então o preview e a exportação usam o mesmo caminho de som.
- **Áudio sintetizado** (`inline-audio`, ou som gerado por código) não tem arquivo.
  - Nesse caso o render da animação sai **com o áudio** (`renderMediaOnWeb` com `muted: false`) e esse áudio entra no mix como mais uma faixa do clipe.
  - No preview, enquanto não há render, esse som específico não toca, e o clipe avisa.
- **Na sequência:** cada `<Audio>` aparece na sua trilha com forma de onda. Volume e fades editáveis viram prop `volume` no código (5.2).

### 5.5 Editor de código (pedido 5)

É o editor da sequência que já existe (`web/src/ui/code-editor.ts`, CodeMirror 6), com estas mudanças:

- **TS/TSX:** `@codemirror/lang-javascript` com `jsx` e `typescript`. Abas com os arquivos da pasta (`src/**`, `remotion.chris.json`, `package.json`).
- **Erros de compilação** do esbuild aparecem como diagnósticos no editor (linha e coluna). O preview fica na última versão que compilou, com um aviso no clipe.
- **Salvar** (Ctrl+S) usa o caminho atual: hash, 409, desfazer, edições de fora, recompilação e atualização sem recarregar.
- **Depois:** checagem de tipos sob demanda com `tsc` num worker, autocompletar das APIs do Remotion a partir dos `.d.ts` que vêm no app e ir para a linha do elemento selecionado na timeline (pelo `nodePath`/`getStack`).

### 5.6 Preview geral performático, sem exigir render (pedido 6)

Reaproveita a fase 1 do HyperFrames (seção 13 de `PLANO-SEQUENCIAS.md`).

**A página ao vivo `/rm/<asset>/?clip=…`:**
- Monta só a composição com o `<Player>`, sem controles e com fundo transparente.
- Expõe `__chrisSeek(frame)`, que resolve quando o quadro está pronto. Isso significa: `seekTo` → commit do React → nenhum `delayRender` pendente (fontes, imagens, `staticFile`) → evento `paint`.
- Expõe `__chrisSetProps(props)` e `__chrisOverride(...)` (5.3).

**A camada ao vivo** (`live-layer.ts`) trata o clipe Remotion como trata um HyperFrames:
- Um canvas de captura por clipe, com qualidade automática pelo tamanho no preview.
- Criado um pouco antes de o clipe aparecer e descartado depois.
- O compositor desenha como um quadro de vídeo.

**Desempenho:**
- O custo de um quadro é uma renderização do React da árvore da composição, normalmente leve, mais a captura.
- Composições pesadas (muitos elementos, `@remotion/three`, vídeo dentro da animação) podem não acompanhar.
- Valem as defesas já previstas para o HyperFrames: qualidade ½/¼, limite de camadas ao vivo e **queda automática para o vídeo renderizado** quando o tempo de quadro estoura.
- Vídeos dentro da animação (`<Video>`/`<OffthreadVideo>`) são o caso mais frágil no seek. Na Fase 0 medimos `@remotion/media`, que decodifica com WebCodecs e foi feito para seek preciso.

**Render quando ocioso:** a mesma política (`src/core/render-policy.ts`).
- Com o app parado, renderiza num **processo escondido do Electron**: uma janela invisível com `renderMediaOnWeb({ transparent: true, muted: true, container: "webm", videoCodec: "vp9", allowHtmlInCanvas: true })`.
- O vídeo resultante (WebM com alfa) é usado quando está em dia, como hoje.
- A janela é separada para não travar a interface. É um processo do Electron, o equivalente aos processos do Chrome do HyperFrames.
- Qualquer mudança na pasta ou nos `inputProps` descarta o vídeo, e o preview passa para o ao vivo no mesmo quadro.

**Exportação:** renderiza o que falta antes de começar, com o mesmo caminho, como já acontece com o HyperFrames.

**Sem Electron** (modo navegador, `chriscut serve`):
- Sem HTML-in-Canvas (Chrome antes da 157), o clipe cai no vídeo renderizado.
- O render no navegador precisa de uma aba aberta, então nesse modo a reserva é o `@remotion/renderer` no Node. Isso será decidido na Fase 0.

## 6. Arquitetura: um "motor de animação" para os dois formatos

Hoje o HyperFrames está espalhado em `hyperframes.ts`, `hf-live.ts`, `hf-edit.ts`, `hf-variables.ts`, `composition-audio.ts`, `sequence.ts` (servidor e interface) e `live-layer.ts`. Proposta:

```ts
// src/core/animation-engine.ts (sem Node: a interface também usa)
interface AnimationEngine {
  kind: "hyperframes" | "remotion";
  info(entry): CompositionInfo;              // largura, altura, fps, duração
  liveUrl(asset, clip): string;              // /hf/... ou /rm/...
  readModel(source): SequenceModel;          // mesmo SequenceModel que a sequence.ts já desenha
  apply(source, op: SequenceOp): Patch[];    // emenda mínima; HTML ou TSX
  parameters(source): ParameterSchema;       // variáveis HF ou esquema zod → mesmo formato
  sounds(model): CompositionSoundRef[];      // para o mixer e o ffmpeg
  render(entry, out, o): Promise<void>;      // CLI HF ou renderMediaOnWeb
}
```

- O `SequenceModel` atual (elementos, trilhas, tweens com keyframes, variáveis, mídia) já é genérico o bastante. No Remotion, um tween é uma propriedade com `interpolate()`, e os quadros viram segundos na borda.
- A diferença: no Remotion o **modelo vem da página** (registro em tempo de execução) mais a **análise do código** (o que é editável e onde). No HyperFrames vem só do HTML. Por isso `readModel` no Remotion é assíncrono e passa pela página ao vivo, que manda o registro por `postMessage`.
- Os testes de contrato do HyperFrames ganham o equivalente para o Remotion, com animações de exemplo no formato curado.

## 7. Segurança

- O código da animação roda na **mesma origem** do editor, condição para o HTML-in-Canvas capturar. Vale o que já está pendente para o HyperFrames (seção 7.3 de `PLANO-SEQUENCIAS.md`): um token secreto nas mutações da API e uma CSP restritiva nas páginas `/rm/`.
- A compilação só resolve importações do conjunto curado e de `node_modules` da própria pasta. Nada de `require` do Node, e o código nunca roda no processo do servidor.
- Os metadados e o esquema são lidos **na página**, não no servidor. Isso evita executar código de terceiros no Node.

## 8. Claude e as animações Remotion

- Uma ferramenta nova no MCP do editor, `create_remotion_animation`, cria a pasta no formato 4.1 e adiciona o clipe, como a que já existe para o HyperFrames.
- **Prompt (em português)** orientando ao padrão editável:
  - `Interactive.*` para o que se move;
  - `interpolate()` com faixas literais;
  - `<Sequence>` com `from`/`durationInFrames` literais;
  - parâmetros no esquema zod com `defaultProps` inline;
  - som com `<Audio src={staticFile(...)}>`;
  - só as dependências curadas.
- O Remotion publica skills para assistentes. Avaliar se dá para entregá-las ao Claude Code do chat, junto com as nossas regras. **Feito na Fase 6 (seção 20)**, para qualquer assistente, no lugar da ferramenta `create_remotion_animation`.
- O contexto do chat com a sequência aberta (elemento selecionado, quadro atual) vale igual para os dois formatos.

## 9. Riscos

| Risco | Impacto | Probabilidade | Mitigação |
|---|---|---|---|
| **Licença**: a UFCAT (pública, de ensino) não se enquadra na licença gratuita | Alto | **Alta** | Decidir antes da Fase 0 (seção 10). Confirmar com o Remotion por escrito |
| APIs internas do Studio (registro, `runtimeValues`, `overrideId`, codemods) mudam entre versões 4.0.x | Médio | Alta (mudam toda semana) | Versão exata fixada, adaptador isolado (`src/core/rm-edit.ts`), testes de contrato. Mudança de versão só com a suíte verde |
| Remotion 5.0 muda a licença e as APIs | Médio | Média | Esperar a 5.0 estabilizar antes de atualizar. A licença 5.0 já foi anunciada (PR #3750 do Remotion) |
| `renderMediaOnWeb` com fidelidade menor que o render no Node (CSS não suportado) | Médio | Média | `allowHtmlInCanvas` (o mesmo desenho do preview), teste de pixel ao vivo × render, `@remotion/renderer` como reserva |
| Recompilação lenta em animações grandes | Baixo | Baixa | esbuild incremental (ms), sobreposição em memória durante o arraste |
| Seek com vídeo dentro da animação | Médio | Média | `@remotion/media`, queda para o vídeo renderizado, medir na Fase 0 |
| Tamanho do instalador | Baixo | Média | Só pacotes de navegador (sem binário nativo, sem Chrome). Medir: estimativa de +10 a 20 MB |
| Código editável só no padrão `Interactive` | Baixo | Alta | Cadeado + Claude + editor de código, como no HyperFrames |

## 10. Licença (decisão necessária antes de tudo)

**O que diz o `LICENSE.md` do pacote 4.0.549**, que avisa que a licença muda na 5.0:
- A licença gratuita vale para "an individual", "a for-profit organization with up to 3 employees", "a non-profit or not-for-profit organization" e quem está apenas avaliando.
- Os demais precisam de **Company License**.

**O que dizem os termos e a FAQ** (por resultados de busca, porque o site está bloqueado aqui):
- Entidades governamentais, órgãos públicos e **instituições de ensino** não contam como sem fins lucrativos.
- Preços: "Remotion for Creators" a US$ 25 por assento por mês; Enterprise a partir de US$ 500 por mês.

**Consequência para nós:**
- Quem usa o Remotion para criar vídeos é a **organização do usuário final**. Usado pela SECOM/UFCAT, o ChrisCut com Remotion provavelmente exige Company License da UFCAT.
- O código do ChrisCut não é vendido (é `private`/`UNLICENSED`), então o veto a "vender derivados do Remotion" não se aplica.
- O `@remotion/web-renderer` aceita `licenseKey`. O app teria um campo nas Configurações para a chave da organização.

**Opções:**
- **A.** Comprar a licença (ou pedir isenção) e seguir o plano.
- **B.** Recurso **opcional**: o Remotion só é instalado e ligado quando o usuário declara ter uma licença ou se enquadrar na gratuita, como os CLIs de IA, que são detectados ou baixados. É mais trabalho de empacotamento, mas tira o Remotion do instalador.
- **C.** Não adotar o Remotion e concentrar no HyperFrames (Apache-2.0), que já tem tudo isso funcionando.

### 10.1 Decisão do usuário (dez/2026): opção B

O produto é para qualquer pessoa, não só a UFCAT. **O Remotion não vem no instalador.**

- No onboarding, ou depois em Configurações › Animações Remotion, a pessoa escolhe instalar.
- Ela informa a chave da Company License ou declara que se enquadra na licença gratuita: indivíduo, empresa de até 3 pessoas ou organização sem fins lucrativos. A tela tem o link dos termos.
- Os pacotes são baixados do npm para a pasta de dados do app, numa versão exata fixada, como já é feito com os CLIs de IA (`src/server/agents.ts`). A chave é segredo, guardada no SecretStore como as outras, e vai para o `licenseKey` do render.
- Sem o Remotion instalado:
  - um projeto com clipes Remotion abre normalmente;
  - o clipe usa o vídeo já renderizado, se existir, ou mostra "Instale o Remotion para editar esta animação";
  - a exportação avisa.
- O esbuild passa a ser dependência do app (≈10 MB por plataforma), porque a compilação acontece no computador da pessoa.

## 11. Plano em fases

Esforço: **P** ≈ 1 a 3 dias, **M** ≈ 1 semana, **G** ≈ 2 semanas ou mais.

| Fase | Entrega | Esforço | Pronto quando |
|---|---|---|---|
| **0. Provas de conceito** | (1) Página `/rm/` com `<Player>` + `seekTo` dentro da camada ao vivo: fps com 1, 3 e 5 animações. (2) `renderMediaOnWeb` numa janela escondida com alfa: tempo e pixels × ao vivo × `@remotion/renderer`. (3) Codemod de keyframe numa animação nossa: diff mínimo. (4) Sobreposição em memória (`runtimeValues`) a 60 fps. (5) Medir o aumento do instalador | P a M | Números e decisão de seguir, com a licença já resolvida |
| **1. Clipe Remotion na timeline** | Asset `remotion`, formato da pasta, esbuild incremental com dependências curadas, página ao vivo, camada ao vivo, render quando ocioso e exportação, som dos arquivos pelo mixer, abstração `AnimationEngine` (refatorar o HyperFrames por trás dela) | G | Uma animação Remotion feita pelo Claude aparece ao vivo, com som, e exporta igual |
| **2. Parâmetros** | Esquema zod → inspetor, `inputProps` por clipe sem recarregar, render por valores | M | Duas tarjas Remotion com nomes diferentes a partir da mesma pasta |
| **3. Sequência somente leitura** | Modelo pelo registro, trilhas, áudio com forma de onda, keyframes lidos, "Ver no contexto", cadeados | M | Navegar e tocar qualquer animação nossa |
| **4. Edição** | Mover e aparar, ordem das camadas, inspetor e alças, keyframes, dissolve, volume e fades, texto, desfazer único, 409, sobreposição durante o arraste | G | Ajustar a entrada da tarja sem abrir o código; diff mínimo |
| **5. Editor de código TSX** | Linguagem, erros do esbuild, salvar e atualizar sem recarregar; depois tipos e autocompletar | P a M | Corrigir um erro de digitação pelo editor e ver na hora |
| **6. Claude** | Ferramenta `create_remotion_animation`, prompt do padrão editável, contexto da sequência | P | "Faz uma tarja Remotion com o nome do reitor" cria uma animação editável |
| **7. Testes, documentação, versão** | Contrato dos codemods, pixel ao vivo × render, interface, CI; FORMATO, ARQUITETURA e README | M | Suíte verde local e no CI |

**Ordem sugerida:** resolver a licença → Fase 0 → 1 → 2 → 3 → 4, com a 5 e a 6 em paralelo a partir da 3. São 2 a 3 meses de trabalho focado, menos que o HyperFrames, porque a interface da sequência, a camada ao vivo, o render quando ocioso, as variáveis e o mixer já existem.

## 12. Decisões para você

1. ~~**Licença**~~ **Decidido: B** (seção 10.1). O Remotion é instalado à parte, e a pessoa informa a licença dela ou declara a gratuita.
2. **Render:** dentro do app (`renderMediaOnWeb`, sem Chrome nem binário nativo, recomendado) ou o render oficial no Node (mais completo, instalador maior)? A Fase 0 traz os números.
3. **Dependências:** só o conjunto curado (recomendado: a animação funciona sem `npm install`) ou também pastas com `node_modules` próprios desde o início?
4. **Escopo da edição visual:** só elementos `Interactive` e `interpolate()` literal (recomendado, é o que o Remotion sabe gravar) ou investir num codemod próprio para `spring()` e padrões do Claude?

## 13. Fontes

- Pacotes npm lidos (4.0.549):
  - `remotion`: `Interactive`, `interactivity-schema`, `CompositionManager`/`TSequence`;
  - `@remotion/player`: `seekTo`, eventos;
  - `@remotion/web-renderer`: opções de `renderMediaOnWeb`;
  - `@remotion/renderer` e `@remotion/compositor-*`: tamanhos;
  - `@remotion/bundler`: dependências;
  - `@remotion/studio-server` e `@remotion/codemods`: MIT, `update-keyframes`, `update-sequence-props`, rotas do Studio.
- Licença: `LICENSE.md` do pacote `remotion` e <https://github.com/remotion-dev/remotion/blob/main/LICENSE.md>. Mudança na 5.0: <https://github.com/remotion-dev/remotion/pull/3750>.
- Documentação a conferir (bloqueada neste ambiente):
  - FAQ da licença: <https://www.remotion.dev/docs/license/faq>
  - Preços: <https://www.remotion.dev/docs/license/pricing>
  - Interatividade no Studio: <https://www.remotion.dev/docs/studio/interactivity>
  - Boas práticas de interatividade: <https://www.remotion.dev/docs/studio/interactivity-best-practices>
  - Edição visual de props: <https://www.remotion.dev/docs/visual-editing>
  - Render no navegador: <https://www.remotion.dev/docs/web-renderer/render-media-on-web>
  - HTML-in-Canvas no render no navegador: <https://www.remotion.dev/docs/client-side-rendering/html-in-canvas>
  - Limitações do render no navegador: <https://www.remotion.dev/docs/client-side-rendering/limitations>
  - Player: <https://www.remotion.dev/docs/player>
- Plano e implementação do HyperFrames, que este plano reaproveita: `docs/PLANO-SEQUENCIAS.md`.

## 14. Fase 0: provas de conceito (dez/2026)

Feitas com o Remotion 4.0.549, React 19 e esbuild, no Chromium do Playwright (158, HTML-in-Canvas no formato `drawable`), numa máquina de 4 núcleos sem placa de vídeo. Animação de teste: tarja 1080×1920, 90 quadros a 30 fps, com `Interactive.Div`/`Interactive.H1`, `interpolate`, esquema zod e um `<Audio>` dentro de uma `<Sequence>`. Os componentes editáveis se chamam `Interactive.Div`, `Interactive.H1` etc. (com maiúscula).

| Prova | Resultado |
|---|---|
| **Gravar no código** (`@remotion/codemods`, API pública com o projeto como `{ rootDir, files }`) | `getNodes` lista os elementos com `nodePath` e linha. `getNodeProps` diz o estado de cada propriedade: `static` (com o valor), `keyframed` (com os keyframes e as curvas) ou `computed` (cadeado). `updateNodeProps` (`from` 0→5) e `updateNodeKeyframes` (add, move, várias propriedades de uma vez) levam **~40 ms** e mudam só o literal: `interpolate(frame, [0, 20], [0.8, 1])` → `[0, 25]`. `setCompositionDefaultProps` grava os padrões. **Cuidado:** a primeira edição de um objeto (o `style`) ou de um `import` reformata aquele trecho no estilo do Prettier, e as seguintes são mínimas. Posição (`translate`) vira `interpolateColors(frame, […], ["-600px 0px", "0px 0px"])`, porque é texto. Um `translate` montado com template string é `computed` e fica com cadeado. |
| **Preview ao vivo** (página com `<Player>`, seek síncrono com `flushSync(() => seekTo(f))`, mesma interface `__player.seek(t)` do HyperFrames, captura pela camada HTML-in-Canvas) | Quadro exato em todas as idas e voltas: testado o quadro 14 contra o 15, pixel a pixel na borda da caixa. **16,6 ms por quadro (60 fps) com 1, 3 e 5 animações** a 0,375 de qualidade (o limite é o ritmo de pintura do navegador). Como o contrato é o mesmo, a `live-layer.ts` serve sem mudanças. |
| **Atualização depois de editar o código** (esbuild incremental + `import()` do módulo novo + troca do componente no `<Player>`, React e Remotion compartilhados por import map) | Recompilação incremental de **2 a 9 ms**. Da gravação do arquivo até o quadro novo na tela: **14 a 26 ms**, sem recarregar a página. Com o codemod (~40 ms), uma edição no inspetor aparece em ~60 ms. **Dá para atualizar durante o arraste sem usar as sobreposições internas do Studio** (`VisualModeDragOverrides`), que ficam como otimização futura. Os pacotes compartilhados são gerados uma vez (155 ms, 1 MB) e precisam de exportações nomeadas explícitas para os pacotes CommonJS (React). |
| **Render dentro do app** (`renderMediaOnWeb`, `transparent: true`, WebM/VP9) | 90 quadros 1080×1920 em **2,3 s** pelo desenho próprio do Remotion e em 3,2 s com `allowHtmlInCanvas`. O WebM sai com alfa (`alpha_mode=1`). **Fidelidade:** quadro 30 do render × captura ao vivo, diferença média **0,03 de 255**, 0,003% dos pixels acima de 24. Sem `licenseKey`, o Remotion avisa no console e tenta falar com `www.remotion.pro` (registro de uso da licença). O app vai passar a chave da pessoa, ou `"free-license"` quando ela declara a gratuita. |
| **Estrutura em tempo de execução** (o registro de sequências) | No `<Player>`, o registro vem desligado. Liga envolvendo a composição com `Internals.SequenceManagerProvider` + `Internals.SequenceRegistrationContext.Provider value={true}`. Vêm `<AbsoluteFill>`, `<Interactive.Div>`, `<Interactive.H1>` e a `<Sequence name="Som">` com `from`, `duration` e `parent`. O `<Audio>` aparece (`type: "audio"`, `src`, `startMediaFrom`, duração) **só enquanto a cena dele está montada**, então o servidor percorre a composição uma vez (seek por todos os quadros, ~1 ms cada) para listar os sons. Fora do Studio não vem `nodePath` nem pilha: a ligação entre o registro e o código sai da ordem e do tipo dos elementos (`getNodes`), ou de um `name` que o nosso compilador injeta. Na Fase 3 a ligação saiu do sourcemap (seção 17). |

**Decisões que saem da Fase 0:**
- **Render dentro do app**, pelo desenho próprio do Remotion: é o mais rápido e o mais fiel ao preview. O `@remotion/renderer` sai do plano.
- **Edição ao vivo por recompilação**, sem as APIs internas de sobreposição.
- Sons pelo registro, com uma varredura da composição, mais o código para o volume quando ele é fixo.

## 15. Fase 1: clipe Remotion na timeline (dez/2026)

**Feito:**
- **Instalação à parte** (`src/server/remotion-kit.ts`, lista fixa em `src/core/remotion-kit-lock.ts`): 23 pacotes do npm (≈100 MB depois do Google Fonts), cada um conferido pelo sha512 do lockfile, desempacotados no formato do npm em `<configurações>/remotion/<versão>/node_modules`, sem rodar scripts. Configurações › Animações Remotion: licença gratuita ou Company License (a chave vai para o SecretStore `remotion-license`, nunca para o `settings.json` nem de volta pela API), aceite dos termos, instalar, trocar a licença e remover. O render passa a chave ou `"free-license"` no `licenseKey`.
- **Asset `remotion`** apontando para o `remotion.chris.json` (`{ entry, composition }`). `isAnimationAsset()` no schema trata HyperFrames e Remotion juntos onde o comportamento é o mesmo.
- **Compilação** (`src/core/remotion.ts`): esbuild agora é dependência do app. Os módulos compartilhados (React, React DOM, Remotion e o runtime da página) são compilados uma vez por instalação, com divisão em pedaços, e entram por import map. A animação é compilada à parte, com recompilação incremental pela impressão digital da pasta. Erros de compilação voltam com arquivo, linha e coluna, antes de abrir qualquer navegador.
- **Página** (`src/remotion-page/runtime.ts`): carrega o módulo, lê as `<Composition>` pelo gerenciador do próprio Remotion e roda em três modos. *Ao vivo*: `<Player>` transparente, sem controles, com `__player.seek(t)`, `__playerReady` e `__chrisSetVariables`, que é o contrato da `live-layer.ts`; a camada ao vivo não mudou. *Probe*: tamanho, fps, duração e props padrão (com `calculateMetadata`), mais os `<Audio>` achados pelo registro de sequências, quadro a quadro. *Render*: `renderMediaOnWeb` em WebM VP9 com alfa, sem som.
- **Probe e render num Chrome headless** (puppeteer-core, o mesmo Chrome do HyperFrames), com um servidor HTTP local de uma animação só. O probe fica no cache da pasta (`.chris-cache/`, fora da impressão digital). O render entra no `ensureProxy` como o do HyperFrames: render quando ocioso, preview pelo vídeo quando está em dia, exportação.
- **Som** pelo mixer: os `<Audio>` de `staticFile()` viram `sounds` do clipe (início no quadro certo, `startMediaFrom`, `playbackRate`).
- **Claude:** `add_hyperframes` aceita a pasta de uma animação Remotion.
- **Sem o Remotion:** o projeto abre, a animação aparece com o motivo (`mediaErrors` no snapshot), e os vídeos já renderizados ficam no cache.
- **CI:** confere que `remotion` e `@remotion/*` não estão no app e que o esbuild está. Nos testes, o Remotion vem das devDependencies (`CHRISCUT_REMOTION_KIT`). `test/remotion.test.ts` cobre instalador (registro falso), probe, render com alfa (pixels), erro de compilação, servidor `/rm/`, preview ao vivo, render ocioso e exportação com o som.

**O que mudou em relação ao plano:**
- O render quando ocioso roda num **Chrome headless via puppeteer-core**, não numa janela escondida do Electron. Assim funciona igual no app, no `chriscut serve` e na linha de comando, e não precisa do `@remotion/renderer`.
- O `<Audio>` clássico de `remotion` não é aceito pelo `renderMediaOnWeb`. Como o render é mudo (o editor mistura o som), a página de render troca esse `<Audio>` por um componente vazio. O de `@remotion/media` funciona direto.
- **Volume do `<Audio>`:** o registro de sequências do Remotion não traz o volume, então o som entra a 1. Ler o volume fixo do código fica para a Fase 3 (codemods).
- **Fora do conjunto, por enquanto:** `@remotion/media`. O `@remotion/google-fonts` entrou depois (dez/2026, ≈52 MB a mais na instalação, 9 MB de download): as fontes são baixadas do Google quando a animação roda, fora da pasta dela. Um asset com `composition` próprio (várias composições da mesma pasta) também ficou de fora: vale a do marcador.

**Pendente da Fase 1:** a etapa de instalação no onboarding (hoje só em Configurações) e a abstração `AnimationEngine`. O HyperFrames e o Remotion compartilham o slot `MediaInfo.hyperframes` com `engine: "remotion"`, o que bastou para a fase 1.

## 16. Fase 2: parâmetros e pastas de animação (dez/2026)

**Feito:**
- **Parâmetros pelo schema zod** (`src/core/remotion-props.ts`, roda na página de probe): as props de primeiro nível viram `VariableDecl` (o mesmo formato das variáveis do HyperFrames) e vão para `MediaInfo.hyperframes.variables`. Lê a estrutura do zod 4 (`_zod.def`, com fallback para o `_def` do zod 3) sem depender do zod do editor: `string` (`maxLength`), `number` (`min`/`max`), `boolean`, `enum`, cor pelo `zColor()` (descrição `__remotion-color`), rótulo pelo `.describe()`, padrão pelo `.default()` ou pelos `defaultProps`. Sem schema, os tipos saem dos `defaultProps`. O probe guardado em cache ganhou versão (`-p2`), então os antigos são refeitos.
- **Inspetor, preview e render** reaproveitam o que já existia para o HyperFrames: a seção Textos / Variáveis aparece para qualquer animação; o preview ao vivo troca as props por `__chrisSetVariables` sem recarregar; a exportação renderiza um WebM por conjunto de valores (`proxyPath` com o hash dos valores). Teste: duas tarjas da mesma pasta, laranja e azul, no preview ao vivo e no render final.
- **Correção:** `@remotion/zod-types` importa `remotion/no-react`, que ficava sem resolver no navegador porque o `external: ["remotion"]` do esbuild também deixa de fora os subcaminhos. Agora só os nomes exatos do import map ficam de fora; o resto é empacotado com a animação.
- **Pastas de animação e importação de scripts** (`src/server/animation-import.ts`): `.html`, `.tsx`, `.jsx`, `.ts` e `.js` soltos na Mídia (ou escolhidos em Importar…) viram `animacoes/<nome>/`, e uma pasta inteira pode ser importada (copiada se for autocontida). O código é só analisado pelo esbuild (sem executar, com todos os imports coletados e deixados de fora); são recusados nomes inseguros, módulos do Node, `require()`, `import()` calculado, URLs, caminhos absolutos, pacotes fora do conjunto, arquivos fora da pasta e links. A Mídia lista as animações à parte, cada uma com a pasta, os arquivos e os problemas (`GET /api/assets/:id/files`).

**Pendente:** várias composições da mesma pasta como assets separados; props aninhadas (objetos e listas) no inspetor.

## 17. Fase 3: sequência somente leitura (dez/2026)

**Feito:**
- **Probe com estrutura e chamadas** (`src/remotion-page/runtime.ts`): enquanto percorre os quadros com o registro de sequências ligado, o probe guarda cada `<Sequence>`, `<Audio>`, `<Video>`, `<Img>`… (início e duração absolutos, mãe, `showInTimeline`, `src`, `startMediaFrom`), sem repetir as que remontam (os ids do registro mudam a cada montagem; a chave é tipo + nome + início + duração + `src` + mãe). Na página de probe, o `remotion` do import map é um módulo que envolve `interpolate()` e `spring()` e avisa a página a cada chamada, com a pilha (`/b/bundle.js:linha:coluna`) e os argumentos. Por chamada: `inputRange`, `outputRange`, se tem `easing`; no `spring()`, `delay`, duração (`durationInFrames` ou `measureSpring`), `from`/`to`; e o deslocamento quadro da composição − entrada (fixo quando a entrada é o quadro, `null` quando não é).
- **Ligação com o código** (`mapProbeCalls` em `src/core/remotion.ts`): o módulo compilado tem sourcemap embutido (com o código-fonte). O Node usa o `SourceMap` de `node:module` para levar cada chamada ao arquivo e à linha da pasta, e tira o nome da propriedade do código antes da chamada (`const x = interpolate(...)` → `x`). Chamadas dentro de pacotes ficam de fora. O cache do probe passou para `-p3`.
- **Modelo da sequência** (`src/core/remotion-sequence.ts`, roda no navegador): a raiz é a composição; cada sequência visível vira um elemento (trilha pela ordem do JSX: o último desenha por cima e fica mais alto), as escondidas passam os filhos para a mãe; `<Audio>`/`<Video>` com `staticFile()` levam o `src` (`public/...`) para a forma de onda. Cada `interpolate()`/`spring()` vira uma barra com losangos no elemento em que roda (a sequência mais funda que começa no deslocamento da chamada), com o motivo do cadeado apontando o arquivo e a linha. Sem deslocamento fixo, a barra fica sem lugar na régua.
- **Servidor** (`src/server/sequence.ts`): `GET /api/sequence/:id` de um asset `remotion` devolve o modelo, `engine: "remotion"`, a página ao vivo e, como `hash`, a impressão digital da pasta. Editar (`/op`, `PUT`) responde 422 com o motivo. A lista e a leitura de arquivos do editor de código, a forma de onda e "Separar este clipe" valem para a pasta Remotion.
- **Interface:** duplo clique ou "Abrir sequência" num clipe Remotion abre a mesma tela do HyperFrames, tudo com cadeado. A página ao vivo ganhou `play`, `pause`, `getTime` e `isPlaying` (muda; o editor toca os sons do probe no relógio da sequência). Quando o código muda (editor de código, Claude), a sequência relê o modelo e recarrega a página. O editor de código destaca `.ts`, `.tsx` e `.jsx`.

**Pendente:** "Ver no contexto" (o HyperFrames também não tem; a parte do clipe que fica de fora aparece sombreada).

## 18. Fase 4: edição pela sequência (dez/2026)

**Feito:**
- **Onde cada elemento está no código:** na página de probe, o `react/jsx-runtime` do import map passa pelo `Internals.createElementSourceProxy` do Remotion (o mesmo do Studio), e a composição roda dentro do `EnableInteractivityProvider`. Assim o registro de sequências guarda a pilha do JSX de cada `<Sequence>`, `<AbsoluteFill>`, `<Audio>`… (`getStack`), e o sourcemap a leva ao arquivo, à linha e à coluna. Cache do probe em `-p4`.
- **Gravar no código sem `@remotion/codemods`** (`src/core/remotion-codemod.ts`, sem Node): a partir da posição conhecida, um leitor pequeno percorre a tag JSX ou os argumentos do `interpolate(...)`, pulando textos, template strings, comentários e colchetes aninhados, e troca **só o número**. Se o valor é uma variável ou uma expressão (ou há `{...spread}` na tag), recusa com o motivo e a linha. Ficamos sem o `recast`/Babel e sem a reformatação que o Prettier fazia na primeira edição (seção 14).
- **O que dá para editar** (`remotionEdit` em `src/core/remotion-sequence.ts`): mover e aparar uma `<Sequence>` (`from` relativo à mãe, `durationInFrames`; `from` é criado ou retirado quando precisa), o `volume` de um `<Audio>`, e nos `interpolate()` com listas de números: mover um keyframe (entrada), mudar o valor (saída) e apagar um keyframe (mínimo de dois; a entrada precisa continuar crescente). `markRemotionEditable` tira o cadeado só do que pode ser gravado. O `spring()`, `<AbsoluteFill>` e o que é calculado continuam com cadeado.
- **Servidor:** `POST /api/sequence/:id/op` de um asset Remotion grava os arquivos (escrita atômica, só dentro da pasta, sem links), responde com o modelo já com a edição e a impressão digital nova (409 se a pasta mudou), e roda o probe da versão nova em segundo plano. A página `/rm/` usa a impressão digital do momento, então o preview mostra o código novo na hora.
- **Interface:** arrastar e aparar na timeline da sequência, arrastar e apagar keyframes, e o inspetor do elemento (início, duração, volume, e cada keyframe com tempo e valor) gravam no código. Cada edição é um passo do desfazer único do projeto (os arquivos voltam pelo `PUT /api/sequence/:id/file`, só se ainda estiverem como ficaram). Depois de cada edição, a página recarrega e a sequência adota a estrutura da versão nova quando o probe termina.

- **Posição, escala, rotação e opacidade** de uma `<Sequence>`: valores fixos no `style={{…}}` dela, com as propriedades CSS `translate` (`"Xpx Ypx"`), `scale`, `rotate` (`"Ndeg"`) e `opacity`, que se somam a um `transform` que já esteja lá. O `style` é criado quando falta; as outras chaves ficam como estão. Se o `style` não é um objeto literal, tem `...spread`, alguma dessas chaves é calculada ou a `<Sequence>` tem `layout`, fica com cadeado (`codeStyle` no modelo). Inspetor: seção Movimento.
- **Keyframe novo** num `interpolate()` editável: "+ Adicionar keyframe" põe um ponto no tempo da agulha, com o valor que a curva tem ali (linear entre os vizinhos), na ordem da entrada (`code-keyframe`; recusa se já houver um no mesmo quadro).
- **Ordem das camadas:** arrastar para outra trilha ou mudar "Camada" no inspetor troca a `<Sequence>` com a irmã vizinha no JSX (o elemento inteiro, com os filhos), só se as duas estiverem lado a lado no mesmo arquivo, com apenas espaço entre elas.

- **Keyframes de estilo (cronômetro do inspetor):** ligar o cronômetro de Posição, Escala, Rotação ou Opacidade transforma o valor fixo num `interpolate(frame, [a, b], [v, v], CLAMP)` dentro do `style` (`translate` vira template `` `${interpolate(…)}px Ypx` ``, `rotate` termina em `deg`). O `frame` é o `const x = useCurrentFrame()` do componente; quando não há, ele é declarado na função mais externa ao redor (uma arrow com corpo `( … )` ganha chaves e `return`; o nome vira `chrisFrame` se `frame` já existe) e os imports faltantes entram no `import { … } from "remotion"` (`frameAt`, `remotionImports`). Mais keyframes, mover, apagar (com dois pontos, volta a valor fixo). As entradas contam nos quadros da mãe: mover a `<Sequence>` desloca as entradas junto. Ids `st-<elemento>-<prop>` no modelo.
- **Dissolve** de entrada e saída: um fator `* interpolate(…) /* dissolve in */` na `opacity`, que aparar a `<Sequence>` acompanha (o fade-out fica no fim).
- **Volume e fades do `<Audio>`:** `volume={0.8}` ou `volume={(f) => interpolate(f, [0, fi, L-fo, L], [0, v, v, 0], CLAMP)}`; onde o arquivo começa vai em `trimBefore`. O probe lê o `.volume` de cada `<audio>` quadro a quadro (`fitVolume`) e leva volume e fades ao mixer e ao render (cache em `-p5`).
- **Texto:** o único texto literal de um elemento (sem contar outras sequências dentro dele) é editado no lugar; caracteres especiais vão como `{"…"}`. Quando o texto é `{prop}`, o campo mostra a variável e edita o `defaultProps` do `<Composition>` (achado nos scripts da pasta). Vincular e desvincular variáveis não existe no Remotion.
- **`spring()`** com config literal: início → `delay`, fim → `durationInFrames`, valores → `from`/`to`.
- **Alças no preview** (`web/src/ui/seq-handles.ts`): na página ao vivo, o `react/jsx-runtime` do import map (`jsx-live`) dá a cada `<Sequence>` a classe `chris-seq-<linha>-<coluna>` (onde o JSX está no módulo compilado, a mesma posição que o probe registra; `pageNode` no modelo). Clicar na imagem seleciona a `<Sequence>` desenhada ali (teste de clique da própria página); arrastar move (`translate`), os cantos escalam, o botão de cima gira (Shift: eixo travado / passos de 15°). Durante o arraste o nó recebe os valores no `style` inline, em memória; ao soltar, uma operação `props` grava no tempo da agulha. O que é calculado esconde a alça correspondente.
- **Ver a edição durante o arraste:** valores de estilo vão direto ao nó da página. O resto (mover e aparar na timeline, arrastar keyframes, valores de `interpolate`, dissolve) vai para `POST /api/sequence/:id/preview`, que aplica a edição sem gravar e compila numa build incremental à parte, com os arquivos trocados em memória (`previewBundle`, sem sourcemap); a página importa o módulo por um `blob:` e troca o componente (`__chrisHotSwap`). Um pedido de cada vez, o último vence; se a edição não for gravada, a página volta ao código.

## 19. Fase 5: editor de código TSX (dez/2026)

**Feito:**
- **Salvar atualiza sem recarregar:** depois de salvar, a interface pede `GET /api/sequence/:id/build` (compila com o esbuild incremental) e, se compilou, a página ao vivo importa o módulo novo e troca o componente no lugar (`__chrisHotSwap` em `src/remotion-page/runtime.ts`), no mesmo quadro e com os parâmetros de antes. Se o tamanho, o fps ou a duração mudaram, a página recarrega. As edições pela sequência usam o mesmo caminho. Todos os módulos de página (`remotion-live`, `remotion-render`, `remotion-probe`) trocam o `registerRoot` para guardar a raiz em `window.__chrisRoot`, porque o do Remotion recusa ser chamado duas vezes.
- **Erros de compilação no editor:** o `/build` devolve os erros do esbuild com arquivo (relativo à pasta), linha e coluna; o editor marca a linha (`@codemirror/lint`, na margem e sublinhado) e mostra um aviso com o primeiro erro e "Abrir o arquivo" quando ele está em outro arquivo.
- **O preview fica na última versão que compilou:** o esbuild guarda o último resultado bom (`BundleState.good`) e a rota `/rm/` do editor o serve enquanto o código não compila. A rota encontra a animação pelo próprio asset, não pela informação de mídia, que perde a animação enquanto o código está quebrado.

- **Tipos e autocompletar:** o TypeScript e os tipos do React (`typescript`, `@types/react`, `csstype`) vêm com a instalação do Remotion (lock em `src/core/remotion-kit-lock.ts`), nunca com o app. `src/server/remotion-types.ts` mantém um language service por pasta, com o texto ainda não salvo no lugar do arquivo; os módulos e os tipos são os do kit (`paths` para `node_modules/@types` e `node_modules`), e importações de imagens, sons e fontes viram `string`. `POST /api/sequence/:id/types` dá os erros de tipo (o editor os mostra como avisos, um instante depois de parar de digitar: o código compila mesmo assim) e `POST /api/sequence/:id/complete` as sugestões no cursor (fonte de autocompletar do CodeMirror). O código só é analisado, nunca roda no Node. Uma instalação sem o TypeScript responde `available: false` e o editor segue sem isso.
- **Ver no código:** o inspetor de cada elemento, de cada `interpolate()`/`spring()` e da composição tem "Ver no código", que abre o painel no arquivo e na linha (`CodeEditor.reveal`).
- **Aviso no clipe:** quando o código para de compilar, a informação de mídia mantém a última versão que compilou (o preview e a exportação continuam) e ganha `hyperframes.codeError`; o clipe da timeline principal fica com borda amarela, ⚠ e o erro na dica. Essa versão não é renderizada de novo; o aviso some quando o código volta a compilar.
- Compilações do mesmo módulo nunca se sobrepõem (uma chamada durante outra recebia o resultado da anterior, com os arquivos antigos).

## 20. Fase 6: ensinar o Remotion às IAs (dez/2026)

Pedido: ensinar a IA a usar o Remotion, de um jeito que valha para qualquer fornecedor (Claude pelo Agent SDK; Codex, Gemini e OpenCode pelo ACP), usando a skill oficial do Remotion, de preferência compartilhada e na língua dos modelos.

**As skills oficiais.** O Remotion publica as suas [Agent Skills](https://agentskills.io) em `github.com/remotion-dev/skills` (pacote `@remotion/skills` do monorepo, sob a licença do Remotion, fora do npm). São pastas com `SKILL.md` (front matter `name`, `description`) e os arquivos que ele cita: `remotion-best-practices` é o roteador e traz cópias das outras (`remotion-markup`, `remotion-interactivity`, `remotion-create`…) como `REFERENCE.md`. O `npx remotion skills add` da CLI instala com o `npx skills add remotion-dev/skills` (vercel-labs/skills), em `.agents/skills`, com links para `.claude/skills` etc. Aqui não há CLI nem npm na pasta da animação, então:

- **Download com a instalação do Remotion:** `src/core/remotion-skills-lock.ts` fixa um commit (`95b307d`, versão 4.0.549, a mesma do kit) e lista cada arquivo de `skills/` com sha256 e tamanho, gerado por `scripts/remotion-skills-lock.mjs` a partir de um clone. O `RemotionKit` baixa um por um de `raw.githubusercontent.com` (bytes estáveis, ao contrário dos tarballs do codeload), confere e grava em `<kit>/skills` (`installSkills` em `src/server/agent-skills.ts`). Sem acesso ao GitHub, o Remotion instala igual e as skills vêm depois (`ensureSkills()`, na abertura do editor e quando um assistente pede a lista). Um kit instalado antes delas também as ganha assim. Nada disso vai no instalador.
- **Iguais para todos os assistentes, em inglês:** duas ferramentas novas no MCP `editor`, que todos usam (o Claude no processo, os ACP pelo HTTP): `list_skills` (nome, descrição e origem) e `read_skill { name, file? }` (o `SKILL.md`, ou um arquivo citado com o mesmo caminho relativo do link, como `./remotion-markup/REFERENCE.md`; uma pasta lista os arquivos; nada fora da pasta da skill). É a mesma leitura sob demanda (*progressive disclosure*) das skills nativas, sem depender de cada CLI saber instalar skills. O texto é o publicado, sem tradução.
- **A skill do ChrisCut** (`assets/agent-skills/chriscut-remotion/SKILL.md`, em inglês, vai com o app): as particularidades daqui, que vencem quando discordam das oficiais. Inclui o fluxo (ler as skills, pasta `animacoes/<nome>/`, `add_hyperframes`, `hyperframes_status`, `screenshot`) e o formato da pasta (`remotion.chris.json`, `public/`, `staticFile`). Diz o que não existe aqui: Studio, CLI, `npm install`, `@remotion/media` e os outros pacotes fora do kit, vídeo dentro da animação, recursos só do Studio. Cobre o som (`<Audio>` de `remotion`, volume número ou fade linear), as fontes, o tamanho, o fps e o fundo transparente, as variáveis (zod, `zColor`) e o que a sequência consegue editar, com o que fica com cadeado.
- **Prompt:** seção "Skills (Agent Skills)" (em português): antes de código Remotion, ler a `chriscut-remotion` e depois a `remotion-best-practices` e os arquivos indicados, sem rodar os comandos de Studio/render/instalação das oficiais.

**Usando a skill oficial:** uma tarja escrita como a `remotion-interactivity` manda (`<Interactive.Div>` com `name`, `translate: interpolate(frame, [0, 0.5 * fps], ["-600px 0px", "0px 0px"], { easing: Easing.spring(...) })`, saída com `[durationInFrames - 15, durationInFrames]`) compilava e tocava, mas na sequência os elementos ficavam com cadeado e a animação de um caía em outro. Agora (`test/fixtures/remotion-skill-style`):
- **`<Interactive.*>` é uma `<Sequence>`** para o editor (`isSequenceTag`): mover, aparar, estilo, dissolve; o `jsx-live` dá a classe `chris-seq-*` também a eles (alças no preview).
- **Faixas com nomes:** itens como `0.5 * fps`, `fps * 2` ou `durationInFrames - 15` contam como números. O `fps` é o da composição; os outros nomes saem do que o probe viu (um nome desconhecido por item; um nome visto com dois valores fica de fora, com cadeado), guardados em `composition.codeVars`. A faixa do código precisa bater com a do probe. Ao gravar, o nome fica: muda o número da soma ou o fator do `fps` quando fica redondo (`fps`, `0.7 * fps`, `durationInFrames - 18`); senão soma um número.
- **Saídas em texto CSS:** um `interpolate()` com `["-600px 0px", "0px 20px"]` no `translate` vira x e y (o mesmo `interpolate`, cada um na sua posição do texto), e `["0deg", "20deg"]` no `rotate` vira a rotação. Mudar um valor troca só aquele número dentro do texto. Um keyframe novo põe o outro eixo no valor que ele tem naquele quadro. Quando um eixo vira valor fixo, o outro ganha o seu próprio `interpolate()` com o mesmo quadro, a mesma faixa e as mesmas opções (easing incluído). Apagar um keyframe de x apaga o de y no mesmo quadro (é o mesmo item da lista).
- As opções (`Easing.spring`, `extrapolate*`) ficam como escritas.

**Também:** o manual do formato (`docs/FORMATO-DO-PROJETO.md`), que vai no prompt, não estava no app instalado. Agora vai, e o CI confere o manual e a skill do ChrisCut nos instaladores.

**Testes:** `test/agent-skills.test.ts` cobre o lock, a skill do ChrisCut, o download com servidor falso (sha256, caminho fora da pasta), a lista e a leitura, o kit com e sem GitHub e a troca de commit. `test/agents.test.ts` cobre um agente ACP lendo as skills pelo MCP; `test/chat.test.ts` cobre o Claude, o prompt e a recusa fora da pasta. `test/remotion.test.ts` cobre as convenções no codemod e a tarja do jeito da skill de ponta a ponta: trilhas editáveis, edições que mantêm a forma, classe na página ao vivo.

**Limites:** um item com dois nomes desconhecidos ou com contas além de soma e multiplicação por número (parênteses, `Math.*`) continua com cadeado; a skill oficial muda a cada versão do Remotion, e o commit é atualizado junto com o kit (rodar o script e os testes).

