# Formato do projeto (arquivo `.chris`)

Este é o manual do arquivo que descreve uma edição: `<nome>.chris`, por exemplo `Meu vídeo.chris`. O conteúdo é **JSON** (UTF-8) e o `.chris` é só a extensão: qualquer editor de texto ou biblioteca de JSON lê e grava o arquivo. Projetos antigos usam um `project.json` com exatamente o mesmo formato; eles continuam abrindo (no app, na CLI e no servidor) e são salvos com o mesmo nome. Tudo o que é derivado do projeto (`media/`, `.chris-cache/`, `memoria.md`, `fonts/`, `out/`) fica na pasta do arquivo, seja qual for o nome dele.

Para validar no editor de código, associe `*.chris` a JSON e ao schema (no VS Code: `"files.associations": {"*.chris": "json"}` e `"json.schemas": [{"fileMatch": ["*.chris"], "url": "<repositório>/schema/project.schema.json"}]`). Ele foi escrito para ser seguido tanto por pessoas quanto por **agentes de IA**. O esquema formal está em [`schema/project.schema.json`](../schema/project.schema.json) (gerado com `chriscut schema`).

## Regras gerais

- **Tempos em segundos**, com casas decimais (`12.4`).
- **Posições em pixels do quadro final**: 1080×1920 no 9:16, 1920×1080 no 16:9. Vale para qualquer resolução de origem ou de proxy.
- **Caminhos** de arquivos são relativos à pasta do arquivo do projeto, ou absolutos. Use `/` mesmo no Windows; `\` também funciona.
- **Ids** usam letras, números, `_`, `-` e `.`, e precisam ser únicos dentro da sua lista.
- Os campos omitidos recebem valores padrão. Rode `chriscut validate` para conferir: os erros vêm com o caminho exato, por exemplo `clips.2.out: "out" must be greater than "in"`.

## Estrutura

```jsonc
{
  "name": "Entrevista reitor",
  "format": { "aspect": "9:16", "fps": 30, "background": "#000000" },
  "duration": 30,          // opcional: padrão = fim do último clipe ou legenda
  "assets": [ ... ],       // arquivos usados
  "tracks": [ ... ],       // camadas, de baixo para cima
  "clips": [ ... ],        // pedaços dos assets colocados na timeline
  "subtitles": { ... },    // legendas
  "render": { ... },       // configurações do render final
  "editor": { ... }        // opcional: estado da tela (cursor, marcas, seleção, zoom…)
}
```

### `format`

| Campo | Padrão | Observação |
|---|---|---|
| `aspect` | `"9:16"` | `"9:16"` ou `"16:9"` |
| `width` / `height` | 1080×1920 ou 1920×1080 | só se quiser outra resolução |
| `fps` | `30` | |
| `background` | `"#000000"` | cor onde nenhum clipe cobre o quadro |

### `assets`

```json
{ "id": "entrevista", "type": "video", "path": "media/entrevista.mp4" }
```

`type`: `"video"`, `"image"` (PNG/JPG; a transparência do PNG é respeitada), `"audio"`, `"hyperframes"` ou `"remotion"`.

**Animações HyperFrames** (`"type": "hyperframes"`): `path` aponta para a composição HTML, normalmente o `index.html` de uma pasta de animação (ex.: `animacoes/tarja/index.html`). O elemento raiz da composição precisa de `data-composition-id`, `data-width`, `data-height` e `data-duration`, e a timeline GSAP fica registrada em `window.__timelines`. O editor renderiza a animação sozinho com o HyperFrames (WebM com fundo transparente, em `.chris-cache/hyperframes/`) e a usa no preview e no render como um vídeo com fundo transparente. Editar qualquer arquivo da pasta faz o render de novo. Fundo transparente: não pinte o `body`.

**Som das animações.** Os `<audio>` e os `<video>` com som de dentro da composição tocam no preview e entram na exportação: o editor lê o HTML e toca cada arquivo como uma fonte de áudio do clipe da animação (não usa o som do WebM renderizado). Atributos, com as mesmas regras do HyperFrames:

| Atributo | O que faz |
|---|---|
| `src` (ou um `<source src>` dentro) | arquivo **dentro da pasta da animação**, caminho relativo (arquivos fora da pasta ou na internet são ignorados) |
| `data-start` | início, em segundos da composição (padrão 0); também aceita o id de outro elemento (`"titulo"`, `"titulo + 0.5"`: depois que ele termina) |
| `data-duration` ou `data-end` | quanto toca; sem eles, até o fim do arquivo (com `loop`, até o fim da composição) |
| `data-playback-start` (ou `data-media-start`) | segundos pulados no começo do arquivo |
| `data-volume` | ganho: 1 = original, até +12 dB (≈ 3,98) |
| `data-fade-in`, `data-fade-out` | fades lineares em segundos (diminuem juntos quando não cabem) |
| `data-playback-rate`, `loop` | velocidade e repetição |

Um `<video>` com `muted` ou `data-has-audio="false"` fica mudo. Composições aninhadas (`data-composition-src`, ou um elemento interno com `data-composition-id` e `data-start`) deslocam e cortam o som delas pela janela do elemento que as hospeda. Por cima disso valem as configurações de som do **clipe** da animação (`audio.volume`, `audio.muted`, `audio.fadeIn/fadeOut`, keyframes de `volume`, dissolves e trilha muda), e aparar ou mover o clipe mantém a sincronia. A forma de onda do bloco é a mistura desses sons. Não entram: volume animado por GSAP, grupos/efeitos de áudio do HyperFrames e som gerado por script. No preview o volume de cada som fica limitado a 1 (como nos outros clipes); a exportação usa o ganho inteiro.

**Variáveis das animações (textos editáveis por clipe).** A composição declara as variáveis em `data-composition-variables` no elemento raiz (ou no `<html>`), uma lista JSON de `{id, type, label, default}`, e as liga com `data-var-text="id"` (o texto do elemento; deixe dentro o texto padrão), `data-var-src="id"` (imagem/vídeo) ou `var(--id)` no CSS. Tipos: `string`, `number` (`min`, `max`, `step`), `color`, `boolean` e `enum` (`options: [{value, label}]`). Ids: letras, números, `_` e `-`, começando com letra. Exemplo:

```html
<div id="root" data-composition-id="tarja" data-width="1080" data-height="1920" data-duration="5"
     data-composition-variables='[{"id":"nome","type":"string","label":"Nome","default":"Ana Souza"}]'>
  <h1 data-var-text="nome">Ana Souza</h1>
</div>
```

Cada clipe da animação dá os seus valores em `clips[].variables` (`{"nome": "João Lima"}`); o que falta usa o `default`. No editor: na sequência (duplo clique no clipe), digitar `$nome` num texto, ou "Tornar variável", liga o texto à variável `nome` (declarada como string com o texto que estava ali como padrão); "Remover variável" volta ao texto fixo. Na timeline do projeto, o inspetor do clipe mostra a seção **Textos / Variáveis** com um campo por variável (o padrão aparece apagado; o botão ao lado volta ao padrão). O preview mostra cada clipe com os seus valores ao vivo, enquanto se digita. O render em segundo plano (`.chris-cache/hyperframes/`) é um por animação, com os padrões: um clipe com valores próprios aparece sempre ao vivo no preview e, na exportação, é renderizado com os seus valores (`--variables-file` do HyperFrames) num arquivo próprio por conjunto de valores (`<animação>-<versão>-v<valores>.webm`), reaproveitado enquanto os valores e a pasta não mudam.

**Animações Remotion** (`"type": "remotion"`): uma animação escrita em React com o [Remotion](https://www.remotion.dev). O Remotion **não vem no ChrisCut**: a pessoa instala em Configurações › Animações Remotion, declarando a licença (a gratuita, para pessoa física, empresa de até 3 pessoas ou organização sem fins lucrativos, ou a chave da Company License). `path` aponta para o marcador `remotion.chris.json` da pasta da animação:

```
animacoes/tarja-react/
  remotion.chris.json   ← { "entry": "src/index.ts", "composition": "Tarja" }
  src/index.ts          ← registerRoot(Root)
  src/Root.tsx          ← <Composition id="Tarja" component={Tarja} width fps durationInFrames … />
  src/Tarja.tsx
  public/               ← arquivos de staticFile(): imagens, fontes, sons
```

- `entry` é o arquivo que chama `registerRoot()` (ou que exporta o `Root`); `composition` é o id da `<Composition>` usada (vazio: a primeira).
- O editor compila o código (esbuild) com os pacotes do Remotion instalados: `remotion`, `@remotion/player`, `@remotion/shapes`, `@remotion/paths`, `@remotion/transitions`, `@remotion/noise`, `@remotion/layout-utils`, `@remotion/zod-types`, `@remotion/google-fonts`, `react`, `react-dom` e `zod`, sem `npm install` na pasta. Fontes do Google: `loadFont()` de `@remotion/google-fonts/<Família>` baixa a fonte do Google na hora (preview e render precisam de internet; sem ela, o texto sai com a fonte de reserva). Fontes próprias podem ir em `public/`. Outros pacotes vêm do `node_modules` da própria pasta, se houver.
- Tamanho, fps e duração vêm da composição (com `calculateMetadata`, quando existe). O preview mostra a animação ao vivo; com o editor parado, ela é renderizada (WebM com fundo transparente, em `.chris-cache/hyperframes/`) e passa a tocar como vídeo. Editar qualquer arquivo da pasta vale na hora.
- **Som:** os `<Audio>` com `staticFile()` (arquivos de `public/`) tocam no preview e entram na exportação, pelo mixer do editor, no quadro em que começam, com o volume e os fades que o `volume` do `<Audio>` dá (um número, ou uma função do quadro, lida quadro a quadro). Para o render no navegador, o `<Audio>` de `@remotion/media` também funciona.
- **Código que não compila:** o clipe continua com a última versão que compilou (preview e exportação) e mostra um aviso na timeline até o código voltar a compilar.
- **Editor de código:** além dos pacotes acima, a instalação traz o TypeScript e os tipos do React, usados só para mostrar erros de tipo e sugestões no editor (o código não é executado para isso).
- **Sequência:** duplo clique no clipe abre a sequência da animação, como no HyperFrames: as `<Sequence>`, `<Audio>`, `<Video>` e `<Img>` viram trilhas (os sons com forma de onda), e cada `interpolate()`/`spring()` vira uma barra com keyframes. Dá para navegar e tocar. **O que está escrito como número no código é editável e a edição vai para o código** (só aquele número muda): mover e aparar uma `<Sequence>` (`from`, `durationInFrames`), o `volume` de um `<Audio>`, mover, mudar o valor, criar ou apagar keyframes de um `interpolate(frame, [0, 15], [-360, 0])`, posição, escala, rotação e opacidade fixas de uma `<Sequence>` (no `style={{ translate: "10px 0px", scale: 1.2, rotate: "15deg", opacity: 0.5 }}` dela) e a ordem das camadas (troca duas `<Sequence>` vizinhas no JSX), o texto literal e o `delay`/`durationInFrames`/`from`/`to` de um `spring()`. Os elementos `<Interactive.Div>`, `<Interactive.Svg>`… (do jeito que a skill oficial do Remotion escreve) contam como `<Sequence>`, e também valem faixas com `fps` e `durationInFrames` (`[0, 0.5 * fps]`, `[durationInFrames - 15, durationInFrames]`: a edição mantém os nomes) e `translate`/`rotate` com saídas em texto (`["-600px 0px", "0px 0px"]`, `["0deg", "20deg"]`). O que vem de variáveis ou outras contas fica com cadeado (edite o código ou peça à IA). Cada edição se desfaz com Ctrl+Z. No editor de código, salvar atualiza o preview na hora, sem recarregar; se o código não compila, o erro aparece marcado na linha e o preview continua na última versão que compilou. O que a sequência mostra vem de rodar a animação uma vez por versão (cache em `.chris-cache/` da pasta).
- Sem o Remotion instalado, o projeto abre: a animação aparece como arquivo com problema, com o motivo, e as já renderizadas continuam no cache.
- **Parâmetros (variáveis):** as props de primeiro nível da composição viram variáveis, como as do HyperFrames: campos em **Textos / Variáveis** no inspetor e valores por clipe em `clips[].variables`, passados como `inputProps` no preview ao vivo e no render (um WebM por conjunto de valores). Com um `schema` zod na `<Composition>`, valem os tipos dele: `z.string()` (com `.max()`), `z.number()` (com `.min()`/`.max()`), `z.boolean()`, `z.enum([...])` e cores com `zColor()` de `@remotion/zod-types`; `.describe("Rótulo")` vira o rótulo e `.default()` o padrão. Sem schema, os tipos vêm dos `defaultProps` (texto, número, true/false; texto `#rrggbb` vira cor). Objetos e listas não viram campos. Exemplo: duas tarjas com nomes diferentes saem da mesma pasta com `"variables": {"nome": "Bia"}` em um dos clipes.

**Pastas de animação.** Cada animação (HyperFrames ou Remotion) mora numa pasta própria em `animacoes/<nome>/`, com todos os arquivos que usa dentro dela (imagens, fontes, sons, código). Exceção: fontes do Google Fonts (`@remotion/google-fonts`) são baixadas na hora e não precisam estar na pasta. Na aba Mídia, as animações aparecem à parte, cada uma com a sua pasta e a lista dos arquivos; o que estiver fora da pasta aparece como problema.

- **Importar um script:** escolher em "Importar…" ou soltar na aba Mídia um `.html` (HyperFrames) ou um `.tsx`/`.jsx`/`.ts`/`.js` (Remotion). O editor confere o arquivo **sem executar nada** e cria a pasta: `animacoes/<nome>/index.html`, ou `animacoes/<nome>/src/<Nome>.tsx` + `remotion.chris.json`. Um arquivo Remotion que só exporta um componente ganha um `src/index.tsx` gerado com uma `<Composition>` do tamanho e fps do projeto e 5 s (é só editar esse arquivo para mudar); um que exporta o `Root` com as `<Composition>` ganha o `registerRoot`; um que já chama `registerRoot()` é usado como está.
- **Importar uma pasta** (botão de pasta na aba Mídia): copiada para `animacoes/` sem `node_modules`, caches e `out/`, se for autocontida.
- **O que é recusado:** nomes são refeitos só com letras, números, espaço, `_`, `-` e `.` (sem `..`, sem `/`, sem caracteres de controle); HTML que referencia arquivo fora da pasta (`../`, caminho absoluto, `file:`) ou que não veio junto; código Remotion que importa módulos do Node (`fs`, `child_process`, `node:*`…), usa `require()` ou `import()` com nome calculado, importa de URL ou caminho absoluto, ou importa pacotes além de `remotion`, `@remotion/*`, `react`, `react-dom` e `zod`; um arquivo Remotion sozinho que importa outros arquivos ou usa `staticFile()` (importe a pasta); links simbólicos; arquivos binários ou com mais de 2 MB. Nada é escrito quando a importação é recusada.

Campos opcionais de licença, preenchidos quando o arquivo vem dos Recursos ou da aba Músicas:
 `credit` (texto do crédito pedido pela licença), `license` (ex.: `"CC BY 4.0"`) e `source` (página de origem). Não afetam o render; o botão "Créditos" junta os `credit` dos assets usados na edição.

### `tracks`: camadas

```json
[
  { "id": "v1", "name": "Base" },
  { "id": "v2", "name": "B-roll e transições" },
  { "id": "v3", "name": "Logo" }
]
```

**A ordem define o empilhamento: a última trilha da lista fica por cima de todas.** Cada trilha aceita `name` (o nome mostrado na timeline; duplo clique no nome renomeia ali mesmo; sem ele, aparece o `id`), `hidden: true` (não desenha), `muted: true` (sem áudio) e `locked: true` (a interface não deixa mover nem aparar os clipes dela; o render ignora).

### `clips`

```jsonc
{
  "id": "c1",
  "asset": "entrevista",     // qual arquivo
  "track": "v1",             // em qual camada
  "start": 0,                // quando aparece na timeline (s)
  "in": 12.4,                // de onde começa dentro do arquivo (s), padrão 0
  "out": 18.9,               // onde termina dentro do arquivo (s)
  // ou "duration": 6.5      // alternativa a "out"; obrigatório para imagens
  "transform": { ... },
  "chromaKey": { ... },      // opcional
  "keyframes": { ... },      // opcional: animação de posição, zoom, rotação, opacidade e volume
  "transitionIn": { "type": "dissolve", "duration": 1, "cross": true },   // opcional
  "transitionOut": { "type": "dissolve", "duration": 1, "cross": false }, // opcional
  "audio": { "volume": 1, "muted": false, "fadeIn": 0.5, "fadeOut": 1 },  // fades do som: opcionais
  "role": "tarja",           // opcional: tarja de nome (as legendas animadas sobem enquanto ela aparece)
  "transcript": "tr1",       // opcional: inserção da transcrição de onde o clipe veio (todos os pedaços do mesmo vídeo cortado têm o mesmo id)
  "variables": { "nome": "João Lima" } // opcional, só animações (HyperFrames ou Remotion): valores das variáveis da animação neste clipe
}
```

- O clipe ocupa a timeline de `start` até `start + (out - in)`.
- Sem `out` nem `duration`, um vídeo vai até o fim do arquivo.
- Vários clipes podem usar o mesmo asset, por exemplo vários cortes do mesmo vídeo bruto.
- Pedir mais tempo do que o arquivo tem gera um aviso, e o clipe é encurtado.
- `transcript`: "Editar transcrição" (botão direito no clipe) reabre a tela da transcrição e, ao aprovar, troca todos os clipes com esse id e as legendas vinculadas, começando no mesmo lugar; o que vinha depois é empurrado (ou puxado) pela diferença de duração.
- `variables`: só em clipes de animação (HyperFrames ou Remotion). Os valores, por id, das variáveis que a animação declara (veja "Variáveis das animações" acima; no Remotion, as props da composição); string, número ou true/false. O id que falta usa o padrão da animação. É assim que dois clipes da mesma tarja mostram nomes diferentes.

### `audio`: som do clipe

| Campo | Padrão | Significado |
|---|---|---|
| `volume` | `1` | volume do clipe inteiro (0 a 4; `1` = 100%). Com keyframes de `volume`, valem os keyframes |
| `muted` | `false` | sem som |
| `fadeIn`, `fadeOut` | — | segundos de fade do som no começo e no fim (0 a 60). Independentes do dissolve: os dois se multiplicam, cada um com a sua duração. Os dois juntos nunca passam da duração do clipe |

### `transform`: posição e tamanho

| Campo | Padrão | Significado |
|---|---|---|
| `fit` | `"contain"` | como o clipe é encaixado no quadro **antes** do zoom (ver abaixo) |
| `scale` | `1` | zoom: `1.5` = 150% |
| `x`, `y` | centro do quadro | **centro** do clipe, em px do quadro final |
| `rotation` | `0` | graus, sentido horário |
| `opacity` | `1` | de 0 a 1 |

Valores de `fit`:
- `contain`: o vídeo inteiro aparece dentro do quadro. Um vídeo horizontal num quadro 9:16 fica com faixas pretas em cima e embaixo.
- `cover`: preenche o quadro todo, cortando o excesso.
- `fill`: estica até o tamanho do quadro, distorcendo a imagem.
- `none`: tamanho nativo em pixels. É o ideal para **logos e PNGs**.

Exemplos:
```jsonc
// "Ampliar" o vídeo em 150% e mostrar a parte da esquerda
{ "scale": 1.5, "x": 700 }
// Vídeo horizontal preenchendo um quadro vertical
{ "fit": "cover" }
// Logo em tamanho nativo a 80%, no canto superior direito de um 1080x1920
{ "fit": "none", "scale": 0.8, "x": 900, "y": 150 }
```

### `keyframes`: animação

Anima `x`, `y`, `scale`, `rotation`, `opacity` e `volume` (0 a 4, como `audio.volume`). Cada propriedade tem uma lista de keyframes `{ "t", "v", "ease" }`:

- `t`: segundos **a partir do início do clipe na timeline** (`start`), não do arquivo. Em ordem crescente.
- `v`: o valor, na mesma unidade do `transform` (px, fator de zoom, graus, 0–1).
- `ease`: como o valor vai **deste keyframe até o próximo**: `"linear"` (padrão), `"ease"` (suave na entrada e na saída), `"easeIn"` (acelerando), `"easeOut"` (desacelerando) ou `"hold"` (fica parado e salta no próximo keyframe).

```jsonc
"keyframes": {
  // zoom de 50% a 110% no primeiro segundo e meio, suave
  "scale": [{ "t": 0, "v": 0.5, "ease": "ease" }, { "t": 1.5, "v": 1.1 }],
  // entra pela esquerda desacelerando
  "x": [{ "t": 0, "v": -300, "ease": "easeOut" }, { "t": 0.8, "v": 540 }],
  "opacity": [{ "t": 0, "v": 0 }, { "t": 0.5, "v": 1 }]
}
```

- Uma propriedade com keyframes **ignora** o valor do `transform`. Antes do primeiro keyframe vale o primeiro valor; depois do último, o último.
- Ao cortar um clipe, os keyframes da segunda parte são deslocados para continuar no mesmo lugar.

### `transitionIn` / `transitionOut`: dissolve

```json
{ "type": "dissolve", "duration": 1, "cross": true }
```

Funciona como o **cross dissolve** do Premiere:

- **Clipes encostados na mesma trilha** (o fim de um é o início do outro): o dissolve fica **centrado no corte**. O clipe da direita começa a aparecer `duration/2` antes do corte e o da esquerda continua `duration/2` depois, usando material extra dos arquivos (as "alças": o que existe antes do `in` do clipe da direita e depois do `out` do da esquerda). O áudio também faz cross-fade. Guarde-o no `transitionIn` do clipe da **direita** (a interface faz assim).
- Se faltar material nas alças, o dissolve é deslocado para o lado que tem material ou encurtado, com um aviso.
- **Clipe sozinho** (nada encostado): `transitionIn` faz o clipe aparecer do transparente (vídeo e áudio) e `transitionOut` faz sumir.
- `cross` decide se o dissolve vira fusão quando há um clipe encostado: `true` faz a fusão (a interface grava assim quando o dissolve é aplicado no corte entre dois clipes encostados, com Ctrl+D ou arrastando); `false` mantém o aparecer/sumir do transparente mesmo que outro clipe seja encostado depois (a interface grava assim quando a ponta está livre). Sem `cross` (projetos antigos, arquivos escritos à mão), vira fusão sempre que houver um clipe encostado.
- `duration` de 0 a 30 segundos.

### `chromaKey`

```json
{ "color": "green", "similarity": 0.15, "blend": 0.08 }
```

| Campo | Padrão | Significado |
|---|---|---|
| `color` | `"green"` | `"green"` (#00FF00), `"blue"` (#0000FF), `"magenta"` (#FF00FF) ou qualquer `"#RRGGBB"` |
| `similarity` | `0.15` | o quanto uma cor pode diferir da cor-chave e ainda ser removida (0.01–1). Aumente se sobrar fundo, diminua se o recorte comer o objeto |
| `blend` | `0.08` | suavidade da borda (0–1) |
| `enabled` | `true` | desliga sem perder os ajustes |

Na prática, uma **transição em chroma key** é só um clipe numa trilha acima, com `chromaKey`, posicionado sobre o ponto de corte:

```json
{ "id": "t1", "asset": "transicao", "track": "v2", "start": 5.6, "out": 0.8, "chromaKey": { "color": "green" } }
```

### `subtitles`

```jsonc
{
  "source": "media/legenda.srt",   // informativo; importe com `chriscut srt`
  "hidden": false,
  "style": {
    "fontFamily": "Inter", "fontSize": 64, "bold": true, "italic": false,
    "color": "#FFFFFF", "outlineColor": "#000000", "outlineWidth": 4,
    "backgroundColor": "#000000",  // opcional: caixa atrás do texto
    "backgroundOpacity": 0.6,
    "x": 540,          // padrão: centro
    "y": 1536,         // padrão: 80% da altura. É a BASE (parte de baixo) do bloco de texto
    "maxWidth": 918,   // padrão: 85% da largura; acima disso o texto quebra a linha
    "align": "center", // center | left | right
    "animation": "palavra",      // "none" (texto fixo, padrão do schema) ou uma das animações abaixo
    "highlightColor": "#FC831E", // cor de destaque (Destaque, Negrito na fala, Karaokê, Palavra em foco)
    "boxColor": "#FC831E",       // cor da caixa (Caixa na palavra)
    "dimOpacity": 0.45,          // opacidade das palavras ainda não ditas (Negrito na fala, Karaokê)
    "emphasisScale": 1.3,        // tamanho da palavra falada (Palavra em foco; 1 a 2,5)
    "wordsPerGroup": 5           // máximo de palavras juntas na tela
  },
  "items": [
    { "id": "s1", "start": 0.5, "end": 2.5, "text": "Primeira linha\nsegunda linha", "clip": "c3" },
    { "id": "s2", "start": 3.0, "end": 5.0, "text": "Esta aparece mais alto", "y": 1200 },
    { "start": 5.2, "end": 6.4, "text": "Com tempo por palavra",
      "words": [ { "text": "Com", "start": 5.2, "end": 5.4 }, { "text": "tempo", "start": 5.4, "end": 5.8 },
                 { "text": "por", "start": 5.8, "end": 5.95 }, { "text": "palavra", "start": 5.95, "end": 6.4 } ] }
  ]
}
```

**Legendas animadas**: valem para as legendas que têm `words` (o tempo de cada palavra, vindo da tela Transcrição ou de `hyperframes transcribe`); as outras ficam paradas. A animação é uma só para o projeto e se escolhe na tela da transcrição:

| `animation` | Nome na interface | O que faz | Parâmetros |
|---|---|---|---|
| `palavra` | Destaque (padrão) | as palavras entram uma a uma quando são ditas, com um pequeno salto; a falada fica na cor de destaque | `highlightColor` |
| `subir` | Surgir | cada palavra sobe e aparece quando é dita | — |
| `maquina` | Máquina de escrever | as letras aparecem uma a uma no ritmo da fala | — |
| `negrito` | Negrito na fala | a frase inteira aparece apagada e a palavra falada fica em negrito, na cor de destaque | `highlightColor`, `dimOpacity` |
| `karaoke` | Karaokê | a frase inteira aparece apagada e vai acendendo na cor de destaque | `highlightColor`, `dimOpacity` |
| `caixa` | Caixa na palavra | uma caixa colorida acompanha a palavra falada | `boxColor` |
| `foco` | Palavra em foco | a palavra falada cresce e ganha a cor de destaque | `highlightColor`, `emphasisScale` |

As frases têm até `wordsPerGroup` palavras, cabem numa linha de `maxWidth` e nunca terminam em artigo ou preposição ("transforma | a nossa região"). Enquanto um clipe com `"role": "tarja"` está na tela, as frases sobem 13,5% da altura para não cobrir a tarja. O editor, os rascunhos e os quadros (`snapshot`) mostram a mesma animação; no render final ela é feita com HyperFrames (WebM transparente por cima de tudo, guardado em `.chris-cache/legendas/`).
- `words` (opcional): o tempo de cada palavra, no tempo da timeline.
- `clip` (opcional): o clipe a que a legenda está **vinculada** (a tela Transcrição vincula cada legenda ao pedaço de vídeo de onde veio a fala). Mover, cortar ou apagar o clipe faz o mesmo com as legendas dele, e arrastar uma legenda vinculada move o clipe. "Desvincular" (botão direito) tira o `clip`: aí cada um se move sozinho e a animação pode sair do tempo da fala.
- O **estilo padrão** (botão "Estilo padrão" no inspetor) é: Work Sans ExtraBold (vem com o editor), texto branco com contorno cinza noite `#0D2428`, destaque em laranja `#FC831E`, base a 65% da altura (y 1248 em 1920) no vertical.

- Os tempos das legendas estão no **tempo da timeline**, ou seja, do vídeo editado.
- Cada item pode sobrescrever `x`/`y`.
- `x` é o centro do texto com `align: center`, a borda esquerda com `left` e a borda direita com `right`.
- **Fontes:** coloque arquivos `.ttf`/`.otf` numa pasta `fonts/` ao lado do arquivo do projeto, e o render passa a usá-los. Sem isso, o render usa as fontes instaladas no sistema.

### `render`

| Campo | Padrão | |
|---|---|---|
| `output` | `"out/render.mp4"` | relativo ao projeto |
| `videoCodec` | `"h264"` | ou `"prores"` (use extensão `.mov`) |
| `crf` | `17` | qualidade do H.264 (menor = melhor) |
| `preset` | `"medium"` | velocidade do x264 |
| `audioBitrate` | `"192k"` | |

### `editor`: o estado da tela

O editor grava aqui, enquanto você trabalha, tudo o que não muda o vídeo mas faz parte da sessão. Assim o arquivo do projeto sempre descreve exatamente o que está na tela, e um agente que só altera o arquivo também move a tela: o editor aberto acompanha na hora (cursor, marcas, seleção, zoom, aba). Não entra no desfazer/refazer e o render da linha de comando ignora esta seção.

```json
"editor": {
  "playhead": 12.5,
  "in": 10, "out": 20,
  "selection": { "kind": "clip", "id": "c3" },
  "zoom": 120,
  "snap": true,
  "originalWhenPaused": true,
  "panel": "musicas",
  "chatOpen": false
}
```

| Campo | |
|---|---|
| `playhead` | posição do cursor (s); gravada quando o vídeo para |
| `in` / `out` | marcas I/O: os botões de render do editor usam só esse trecho |
| `selection` | `{ "kind": "clip", "id" }`, `{ "kind": "subtitle", "index" }`, `{ "kind": "subtitles" }` (estilo) ou `{ "kind": "transition", "clipId", "side": "in"\|"out" }` |
| `zoom` | zoom da timeline em pixels por segundo (2 a 2000); sem o campo, mostra o projeto inteiro |
| `snap` | ímã da timeline (padrão `true`) |
| `originalWhenPaused` | mostrar o quadro do arquivo original quando parado (padrão `true`) |
| `panel` | aba da esquerda: `"library"`, `"recursos"` ou `"musicas"` |
| `chatOpen` | coluna do chat aberta |

Todos os campos são opcionais. Fora isso, tudo o que a interface faz (clipes, trilhas, transform, keyframes, transições, chroma, legendas, formato) já está nas seções acima: não há configuração escondida fora do arquivo. As únicas exceções são os painéis laterais recolhidos (escolha da tela, guardada no navegador/app), o modelo e o esforço do chat, que ficam em `.chris-cache/chat.json` (são da pessoa, não da edição), e as transcrições com os cortes sugeridos, em `.chris-cache/transcricoes/<assetId>.json` (material de trabalho: só o que é inserido na timeline entra no arquivo do projeto).

## Exemplo completo

Gere com `npm run example` e veja `examples/sample/Exemplo.chris`. Ele usa dois cortes do mesmo vídeo bruto (o segundo com zoom e um cross dissolve no corte), um b-roll horizontal animado com keyframes (zoom, rotação, posição e opacidade) sobre o vídeo vertical, uma transição em chroma key verde, uma logo PNG transparente que aparece e some em dissolve e legendas SRT.

## Para agentes de IA

1. Crie o projeto com `chriscut init`, depois `import` os arquivos e `srt` a legenda. Ou escreva o JSON direto, seguindo este manual.
2. Rode `chriscut validate projeto.chris --json` e corrija os erros pelos caminhos indicados.
3. Para conferir visualmente: `chriscut snapshot projeto.chris 2.5 -o quadro.png --draft` gera a imagem do quadro em 2,5 s (rápido, a partir dos proxies). `chriscut render projeto.chris --draft --from 10 --to 15` renderiza só um trecho.
4. Com o servidor rodando (`chriscut serve`), também dá para usar a API: `PUT /api/project` com o JSON inteiro (erros voltam com status 422 e a lista `issues`), e `POST /api/render`. A interface aberta atualiza na hora. Editar o arquivo direto no disco também funciona, porque o servidor recarrega o projeto sozinho.
5. Para adicionar mídia com o servidor rodando: `POST /api/assets` com `{"paths": ["D:\\brutos\\a.mp4", ...]}` registra os arquivos (o id vem do nome do arquivo; um arquivo já importado não é duplicado) e já começa a gerar os proxies.
6. Dentro do editor há um **chat com o Claude Code** rodando no computador da pessoa, com este manual e as ferramentas do editor (ler e alterar o projeto com JSON Patch, screenshot por tempo/frase/cursor, importar mídia, colocar animações HyperFrames ou Remotion na timeline, renderizar, buscar e colocar música de fundo, usar transições/logos/vinhetas da pasta de Recursos, ler as Agent Skills: a do ChrisCut e as oficiais do Remotion, que chegam com a instalação dele), além das ferramentas normais do Claude Code (terminal, arquivos, internet). Cada mensagem leva o tempo exato do cursor e o que está na tela.
7. **Editar o arquivo basta.** Com o editor aberto, qualquer mudança gravada no arquivo do projeto (inclusive assets novos, que o servidor lê e para os quais gera proxies) aparece na hora na tela, e pode ser desfeita com Ctrl+Z. Para mostrar algo à pessoa, mude `editor.playhead` e `editor.selection`. Um asset com caminho errado deixa só os clipes dele de fora (com aviso); um arquivo inválido mantém a última versão válida na tela, com a mensagem de erro, até ser corrigido. Prefira gravar o arquivo de uma vez (ou temporário + renomear).
8. A pessoa pode continuar a edição na interface: tudo que ela muda (arrastar, aparar, cortar, chroma, legendas) é gravado no mesmo arquivo do projeto, com os mesmos campos deste manual. Clipes criados pela interface recebem ids como `c4`, e os cortes recebem o id do clipe original com sufixo (`c1_2`).
