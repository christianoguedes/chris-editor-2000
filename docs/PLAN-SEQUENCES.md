# Sequências de animação (HyperFrames): análise e plano

> **Status: fase 0 (prova 1) e fase 1 implementadas (motor ao vivo, render quando ocioso, legendas reais; seção 13). O som das composições, a sequência e as instâncias ainda não.**
> Pesquisa feita em dezembro de 2026, com o HyperFrames 0.10.25 (o projeto usa a CLI 0.10.23) e o Electron 45.6 (Chromium 156).
> Atualizado depois das respostas do usuário: o alvo é **só o app Electron** (o Chromium vem embutido, sem outros navegadores). O teste rápido do HTML-in-Canvas no nosso Electron 45 deu certo (seção 7.5). O som de dentro das animações entra no plano (seção 6.2).

## 1. Resumo

A ideia é parecida com o **aninhamento (nest) do Premiere**. Com um duplo clique numa animação HyperFrames da timeline, ela abre como uma **sequência** com timeline, inspector e preview próprios. Ao voltar, a timeline principal mostra a animação já atualizada.

Para chegar lá, recomendo:

1. **O HTML continua sendo a fonte da verdade da animação.** O JSON do projeto só guarda o caminho do `index.html` e, novidade, valores por instância (textos, cores) usando as variáveis do HyperFrames. Editar a sequência grava o HTML preservando o código. Como o caminho não muda, o JSON continua apontando para a versão nova.
2. **Reaproveitar o que o HyperFrames já publica como código aberto** (Apache-2.0, no npm): o leitor e o gravador de GSAP e de atributos HTML que o Studio usa, e o runtime que edita animações ao vivo sem recarregar. Não precisamos reinventar o parser.
3. **O preview da sequência roda ao vivo, sem render.** A animação abre num iframe do mesmo servidor, e nosso relógio controla a timeline GSAP dela (`window.__timelines`), como faz o player do HyperFrames.
4. **A timeline principal também roda ao vivo, sem render.** Isso usa o **HTML-in-Canvas**, um recurso do próprio Chromium que "fotografa" um pedaço de HTML para dentro do canvas. O iframe vira uma textura WebGL no nosso compositor, como se fosse um quadro de vídeo. Assim posição, escala, opacidade, dissolve, chroma e ordem das camadas continuam funcionando.
   - No nosso Electron 45 o recurso já existe, mas desligado; liga com uma linha (`enable-blink-features=CanvasDrawElement`). Testado: funciona (seção 7.5). A partir do Chromium 157 (Electron 46+) vem ligado.
   - O render passa a ser feito **quando o app está ocioso**. Com o vídeo pronto e em dia, o preview usa o vídeo; enquanto não está, usa o motor ao vivo. Ninguém espera render para ver.
5. **Começar por três provas de conceito pequenas** antes de investir na interface: desempenho do HTML-in-Canvas, escrita que preserva o código e edição ao vivo.

## 2. Como é hoje

- O asset `type: "hyperframes"` aponta para um `index.html`.
- O servidor calcula uma impressão digital da pasta (`compositionFingerprint`) e manda o HyperFrames renderizar um **WebM com transparência**. Esse vídeo entra no preview e na exportação como um clipe de vídeo comum.
- Qualquer mudança no HTML (feita pelo Claude ou à mão) exige um novo render. São segundos a minutos, e enquanto isso o clipe mostra a versão antiga ou nada.
- Só dá para editar a animação pelo chat ou num editor de código. O editor não sabe o que existe dentro dela.

## 3. O que o HyperFrames faz (pesquisa no código aberto)

O código está em [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes) (Apache-2.0). As peças relevantes já estão publicadas no npm.

| Peça | Onde | O que faz | Uso para nós |
|---|---|---|---|
| Formato da composição | HTML | Raiz `[data-composition-id]` com `data-width`/`data-height`. Elementos com `data-start`, `data-duration`, `data-track-index`. Subcomposições via `data-composition-src`. Variáveis via `data-composition-variables`. | É o "modelo" da sequência: as trilhas e clipes internos saem daqui. |
| Timelines GSAP | script da composição | Timelines criadas pausadas e registradas em `window.__timelines[id]`. | Controlar o tempo é só um `seek`. |
| Runtime | `@hyperframes/core/runtime` (≈850 KB) | É injetado no iframe; cuida de mídia, fontes e prontidão. | Servimos junto com a composição. |
| Player | `@hyperframes/player` (≈235 KB) | `<hyperframes-player>` carrega a composição num iframe. Dá `seek` direto na timeline ou via `postMessage`. API `play/pause/seek/currentTime`. | Referência, ou uso direto no preview da sequência. |
| Leitura e escrita de GSAP | `@hyperframes/parsers` (`gsap-parser`, `gsap-parser-acorn`, `gsap-writer-acorn`) | Lê tweens e keyframes. Adiciona, move e remove keyframes **alterando só o trecho necessário do código**. Diz o que é editável e o que não é. | Núcleo do "editar a sequência grava o HTML". |
| Atributos HTML | `@hyperframes/parsers/html-attribute-spans`, `hf-ids` | Edita atributos sem reformatar o arquivo. Usa ids estáveis por elemento. | Mover e aparar elementos (`data-start`/`data-duration`), trocar textos. |
| Edição ao vivo | `@hyperframes/core/runtime/patch-tween`, `live-retime`, `soft-reload` | Altera um tween em execução, move tweens no tempo ou reexecuta o script **sem recarregar a página e sem perder o tempo atual**. | Arrastar um keyframe e ver na hora, a 60 fps. |
| HTML-in-Canvas | `@hyperframes/core/html-in-canvas` e `htmlInCanvasDefects` | O próprio HyperFrames já usa a API (motion blur, efeitos). Publica a detecção de suporte (formato antigo `layoutsubtree` e formato novo `drawable`) e uma lista de defeitos conhecidos da captura. | Detecção pronta e um mapa das armadilhas. |
| Render | CLI `hyperframes render` | Aceita `--start/--end` (só um trecho), `-q draft` e `--variables '{...}'`. | Render em segundo plano mais rápido e valores por instância. |
| Studio | `@hyperframes/studio` (React 19 + zustand) | O editor visual deles, com timeline, código e preview. Sobe com `hyperframes preview`. | Alternativa para não construir a nossa interface (seção 6.3). |

**Como o Studio faz pequenas edições sem render:**

1. Lê o HTML e o script com os parsers e monta a timeline.
2. Enquanto você arrasta algo, manda o runtime do iframe alterar o tween vivo (`patch-tween`/`live-retime`).
3. Ao soltar, grava o arquivo pelo servidor dele e faz um `soft-reload`, que reexecuta o script e volta ao mesmo instante.

O render só acontece na exportação. É exatamente esse fluxo que proponho reproduzir.

## 4. O conceito de sequência no ChrisCut

### 4.1 Experiência

- **Abrir:** duplo clique no clipe HyperFrames ou menu "Abrir sequência" (atalho a definir). A área da timeline troca para a sequência e aparece uma trilha de navegação no topo: `Projeto › Tarja Ana Souza`.
- **Timeline da sequência:**
  - Uma trilha por `data-track-index`.
  - Os elementos com `data-start`/`data-duration` aparecem como clipes.
  - Abaixo de cada elemento, os tweens GSAP aparecem como barras, com losangos nos keyframes.
  - O trecho cortado no projeto (entrada e duração do clipe) aparece sombreado.
- **Inspector:** os mesmos controles de arrastar o valor da tela atual (posição, zoom, rotação, opacidade, curva) atuam sobre o elemento selecionado e gravam keyframes GSAP. Também dá para editar texto e as variáveis declaradas.
- **Preview:**
  - A composição roda ao vivo, sem render.
  - Opção **"Ver no contexto"**: mostra por baixo o quadro do projeto naquele instante, para posicionar a tarja em relação ao vídeo.
- **Voltar:** pela trilha de navegação ou com Esc. A timeline principal já mostra a versão nova (seção 7).
- **Composições aninhadas** (`data-composition-src`): duplo clique entra mais um nível, como no Premiere.

### 4.2 Regras de instância (igual ao nest do Premiere)

- Editar a sequência **muda todas as instâncias** que usam aquele HTML.
- **"Separar este clipe"** copia a pasta da animação (`animacoes/tarja` → `animacoes/tarja-2`), cria um asset novo e repõe só aquele clipe. Faz parte da lista de ações sugerida ao abrir uma sequência usada em mais de um lugar.
- **Valores por instância sem copiar a pasta:** usamos as variáveis do HyperFrames (`data-composition-variables`). O mesmo HTML de tarja serve para "Ana Souza" e para "João Lima". O nome fica no clipe do JSON e vai para o render via `--variables` e para o preview via `data-variable-values`.
- **Duração:** se a sequência ficar mais longa ou mais curta, o clipe que usava a duração inteira acompanha. Um clipe cortado mantém o corte, como no Premiere.

## 5. Problema 1: JSON × HTML

### 5.1 Princípio

O HTML é a fonte da verdade da animação. O JSON é a fonte da verdade da montagem.

- **O JSON guarda:** o caminho do HTML (como hoje), onde e quanto tempo o clipe aparece, a transformação dele no quadro e os valores de variáveis por instância.
- **O JSON não guarda:** uma cópia da animação. Uma cópia viraria duas verdades que divergem, principalmente porque o Claude e o usuário editam o HTML direto.

Mudança no formato (retrocompatível, campo opcional):

```jsonc
{ "id": "c7", "asset": "tarja", "track": "v2", "start": 12, "in": 0, "duration": 5,
  "vars": { "nome": "Ana Souza", "cargo": "Reitora" } }   // novo: valores por instância
```

### 5.2 Fluxo de uma edição

1. Você arrasta um keyframe na sequência.
2. Durante o arraste, o runtime do iframe altera o tween vivo e o preview atualiza na hora, sem tocar no disco.
3. Ao soltar, o servidor aplica a mudança com o gravador do HyperFrames. Só o literal alterado muda; comentários, formatação e o resto do código ficam intactos.
4. O servidor grava com escrita atômica e devolve o novo conteúdo.
5. O editor registra um passo de desfazer `{arquivo, antes, depois}`.
6. O preview faz um `soft-reload` no mesmo instante, para confirmar que o arquivo gravado bate com o que se vê.
7. Roda o `lint` do HyperFrames, só para avisar.
8. A impressão digital muda e o render da exportação é refeito em segundo plano (seção 7.4).

### 5.3 O que dá para editar visualmente e o que fica somente leitura

O parser do HyperFrames classifica cada tween como editável ou não. Exemplos:

| Editável na interface | Somente leitura (editar no código ou pedir ao Claude) |
|---|---|
| `tl.to/from/fromTo/set` com valores literais | Tweens gerados em laço ou por função |
| Keyframes de x, y, escala, rotação, opacidade, largura e altura | Valores calculados (`Math.random()`, variáveis JS) |
| Posição no tempo, duração e curva | Animações CSS (`@keyframes`) |
| `data-start`/`data-duration` dos elementos | Canvas, WebGL, Lottie, bibliotecas de terceiros |
| Textos e variáveis declaradas | Estilos arbitrários de CSS (na primeira versão) |

O somente leitura aparece na timeline da sequência com um cadeado e a dica "Peça ao Claude ou edite o código".

### 5.4 Desfazer

- Uma única pilha de desfazer para o projeto, como no Premiere. Os passos de HTML entram nela como `{arquivo, antes, depois}`.
- Ctrl+Z regrava o "antes" **se o arquivo ainda for igual ao "depois"**. Se outra coisa mexeu no arquivo nesse meio-tempo, o editor avisa e não sobrescreve.
- Copiar a pasta ("Separar este clipe") também entra na pilha.

### 5.5 Edições de fora (Claude, VS Code)

- Enquanto a sequência está aberta, o servidor observa a pasta dela (hoje observamos só o arquivo do projeto).
- Uma mudança externa recarrega o modelo da sequência e faz `soft-reload` no preview. Ela entra na pilha como "Alteração externa", guardando o texto anterior.
- Para evitar perda, toda gravação do editor envia o hash do texto que ele leu. Se o arquivo mudou, a gravação é recusada e o modelo é recarregado.

### 5.6 Pontos negativos e alternativas

- **Dependência de APIs internas do HyperFrames.** Os pacotes são 0.x e algumas exportações já foram movidas (o `gsap-parser` do core virou `@hyperframes/parsers`). *Mitigação:*
  - Fixar a mesma versão exata da CLI.
  - Isolar tudo num módulo adaptador nosso (`src/core/hf-edit.ts`).
  - Criar testes de contrato com as nossas animações (tarja, legendas, exemplos), para que uma atualização que quebre algo seja vista antes de chegar ao usuário.
- **Nem todo HTML é editável na interface** (tabela acima). Animações feitas pelo Claude seguem o padrão literal e ficam editáveis. Modelos baixados da internet podem não ficar.
- **Alternativa A, parser próprio** com `acorn` e `magic-string`. Dá controle total, mas é semanas de trabalho para refazer o que já existe e funciona.
- **Alternativa B, o JSON guardar a animação** e gerar o HTML a cada mudança. A conversão fica simples, mas perde o código escrito à mão ou pelo Claude e cria duas fontes de verdade. **Não recomendo.**

## 6. Problema 2: preview dentro da sequência sem renderizar

### 6.1 Como fazer

- O servidor passa a servir a pasta da animação no **mesmo endereço do editor** (`/hf/<assetId>/…`), injetando o runtime do HyperFrames e as variáveis do clipe.
- O preview da sequência é um iframe dessa URL. A cada quadro, o nosso relógio faz `__timelines[id].seek(t)`, com o mesmo truque do `<hyperframes-player>`. Play, pausa, J/K/L, scrub e os atalhos continuam iguais.
- Edição ao vivo com `patch-tween`, `live-retime` e `soft-reload` (seção 5.2).
- **Fidelidade:** é o mesmo HTML, o mesmo runtime e o mesmo motor (Chromium) que o render usa. A diferença esperada é pequena: rasterização por GPU contra captura do render e conversão de cor do vídeo final.

### 6.2 Pontos negativos

- **Mídia dentro da composição** (vídeo ou áudio no HTML) precisa ficar sincronizada no seek. O runtime cuida disso, mas é o caso mais frágil.
- **Som da composição.** Hoje o editor já ignora o som de dentro das animações (a animação entra como vídeo sem áudio). A proposta é mudar isso:
  - O iframe fica mudo.
  - Os `<audio>`/`<video>` da composição (com `data-start`, `data-volume`, `data-fade-in/out`) são lidos do HTML e tocados pelo **nosso mixer**, como se fossem clipes de áudio: sincronia, volume, keyframes, fades, mudo e forma de onda já existem.
  - A exportação mistura esses arquivos pelo ffmpeg, do mesmo jeito.
  - Só não cobre som sintetizado por script (raro). Esforço: P.
- **Fontes e imagens carregam de forma assíncrona.** Antes de mostrar, é preciso esperar `document.fonts.ready` e a prontidão do runtime, senão aparece um quadro com a fonte errada.

### 6.3 Alternativa: embutir o Studio do HyperFrames

Seria rodar `hyperframes preview` num painel ou janela apontando para a pasta da animação.

- **A favor:** pronto em poucos dias e com todas as funções deles.
- **Contra:**
  - Interface estranha ao app, provavelmente em inglês e com outro visual.
  - Não usa nosso desfazer, atalhos e inspector.
  - Não tem "ver no contexto".
  - Mais um servidor rodando.
  - Depende de React.

Serve como **ponte temporária**, não como solução final.

## 7. Problema 3: voltar à timeline e ver sem renderizar

### 7.1 Opções

| Opção | Fidelidade | Integração com o compositor (transformação, opacidade, dissolve, chroma, ordem das camadas) | Disponibilidade | Esforço |
|---|---|---|---|---|
| **A. Render melhorado** (o atual, em segundo plano, rascunho, versão antiga na tela) | Total (é o render) | Total | Hoje | Pequeno |
| **B. Iframe sobreposto** (o canvas é dividido em camadas e os iframes ficam entre elas, posicionados por CSS) | Muito alta | Parcial: transformação e opacidade por CSS, sem chroma, ordem das camadas trabalhosa | Hoje, em qualquer navegador | Médio a grande |
| **C. HTML-in-Canvas** (o iframe vira textura WebGL) | Muito alta | **Total**: entra no compositor como um quadro de vídeo | Electron 45 com a flag (**testado, funciona**). Electron 46+ sem flag. | Médio |
| **D. Janela invisível do Electron** (renderização offscreen virando textura) | Muito alta | Total | Só no app desktop, hoje | Médio a grande, com cópia de quadros pesada em 1080p |

**Recomendação: C como motor principal e A como reserva.**

- A **opção C** integra de verdade com o que já existe. O compositor trata a animação como trata um vídeo, então posição, escala, keyframes, opacidade, dissolve, chroma, máscara de camadas e "Ver no contexto" funcionam sem código especial.
- A **opção A** continua: o vídeo renderizado é usado no preview sempre que estiver em dia (é o mais leve de tocar), na exportação (o ffmpeg precisa de um vídeo) e para uma animação pesada demais ao vivo. As duas fontes mostram a mesma imagem, então a troca não aparece.
- A **opção B** só vale se a C falhar na prova de conceito.
- A **opção D** só vale se for preciso funcionar no Electron 45 sem a flag. Não recomendo.

### 7.2 Como a opção C funciona no nosso compositor

1. Cada clipe HyperFrames visível no instante atual ganha um iframe (o mesmo da seção 6), filho do `<canvas>` do compositor com `content="drawable"`/`drawable`. A detecção do formato vem pronta do `@hyperframes/core/html-in-canvas`.
2. A cada quadro, o motor calcula o tempo local de cada clipe (`t - start + in`) e faz `seek` na timeline GSAP dele.
3. No evento `paint` do canvas, o motor copia cada iframe para uma textura com `texElementSubImage2D`. O código de hoje, que desenha a textura com transformação, opacidade e chroma, fica igual.
4. Os iframes são criados um pouco antes de o clipe aparecer e descartados depois que ele sai, como já fazemos com o pool de vídeos.
5. Qualidade do preview em 1, ½ e ¼, como o HyperFrames faz (`PREVIEW_QUALITY_LEVELS`), para máquinas fracas.
6. Se o tempo de quadro estourar, aquele clipe passa a usar o WebM (opção A) e mostra um aviso discreto.

### 7.3 Pontos negativos da opção C

- **Versão do Chromium.** O alvo é só o Electron, então controlamos a versão.
  - No Electron 45 ligamos a flag `CanvasDrawElement` (testado).
  - Ao atualizar para o Electron 46+, o formato do recurso muda um pouco (`layoutsubtree` vira `content="drawable"`). A detecção pronta do `@hyperframes/core/html-in-canvas` cobre os dois.
- **Desempenho.**
  - Iframes do mesmo endereço rodam na **mesma thread** do editor, então uma animação pesada (muito blur, filtros, centenas de elementos) deixa a interface lenta.
  - Seek em cada quadro de várias composições 1080p ao mesmo tempo ainda precisa ser medido na prova de conceito.
  - *Mitigação:* limite de camadas ao vivo, qualidade reduzida e queda automática para o WebM.
- **Sincronia.** No teste, a captura saiu no instante exato pedido em 30 de 30 quadros (seek → evento `paint` → textura). Falta confirmar com composições reais.
- **Escala.** A captura sai na escala do canvas (tamanho interno ÷ tamanho na tela). O canvas de captura precisa ter o tamanho da composição na tela ou a textura precisa ser maior. Isso é só um detalhe de implementação, já visto no teste.
- **Segurança.** Para a captura funcionar, o iframe precisa estar no mesmo endereço do editor (conteúdo de outra origem não é pintado). Isso significa que um HTML baixado da internet roda com acesso ao endereço da nossa API. *Mitigação:*
  - Exigir nas mutações da API um cabeçalho secreto que o iframe não conhece.
  - Política de segurança de conteúdo restritiva nas páginas das composições.
  - Aviso ao importar modelos de terceiros.
- **Defeitos conhecidos da captura.** O HyperFrames mantém uma lista (`findCaptureDefect`, por exemplo faces traseiras em 3D). Quando houver defeito, aquele clipe usa o WebM.
- **Testes.** O Chromium do Playwright instalado aqui é o 153. Os testes da camada ao vivo rodam no próprio Electron (como o teste do app já faz) ou com a flag, e os testes de pixel ao vivo × render precisam de tolerância.
- **Atualizar o Electron** pode quebrar a assinatura e o empacotamento dos instaladores e trazer regressões. É uma trilha separada.

### 7.4 O que muda no render (opção A, que continua existindo)

Medido aqui (4 núcleos, sem placa de vídeo): uma tarja de 5 s em 1080p leva **14 s** para renderizar. Em rascunho (`-q draft`) leva 12 s, porque o tempo é gasto capturando os quadros no Chrome, não codificando. Durante o render, o HyperFrames abre processos do Chrome que ocupam a CPU, então renderizar enquanto se edita deixa a edição mais pesada. Por isso o render só roda com o app ocioso.

**Regra decidida pelo usuário:**

- **Render quando ocioso.** Com o app parado por alguns segundos (sem tocar e sem editar), o editor renderiza as animações que estão sem vídeo em dia. Usa um só processo e pausa ao primeiro toque, para não pesar na edição; retoma quando o app volta a ficar parado.
- **Vídeo em dia tem preferência no preview.** O vídeo é o mais leve de tocar. Enquanto não existe, ou se ficou velho, o preview mostra a animação **ao vivo**, sem esperar.
- **Qualquer mudança descarta o render.** Mudou qualquer arquivo da pasta da animação (HTML, CSS, imagem, fonte) ou os campos do clipe (`vars`): o vídeo antigo deixa de ser usado na hora, o preview passa para o ao vivo no mesmo quadro e um novo render entra na fila do ocioso. A chave do render é a impressão digital da pasta mais os campos do clipe, então cada combinação de campos tem o seu vídeo.
- **Dentro da sequência, sempre ao vivo**, porque é onde se edita.
- **Exportação.** Se ainda faltar algum vídeo, a exportação renderiza o que falta antes de começar.
- **Reserva por animação.** Uma animação pesada demais ao vivo mostra o vídeo antigo, avisando que está desatualizado, até o novo ficar pronto.
- **Render por trecho** (`--start/--end`). Possível, mas frágil: uma propriedade alterada continua valendo até o fim. **Fica para depois.**

### 7.5 Teste rápido no nosso Electron 45 (dez/2026)

Feito antes da Fase 0, com um iframe de 1920×1080 (uma caixa com texto e sombra movida por script), dentro de um canvas WebGL2, no Electron 45.6.1 com a flag:

| Verificação | Resultado |
|---|---|
| Recurso presente sem a flag | Não |
| Recurso presente com a flag | Sim (`drawElementImage`, `texElementSubImage2D`, `requestPaint`, evento `paint`) |
| Iframe do mesmo servidor vira textura | Sim, pixel certo no lugar certo |
| Quadro capturado no instante pedido | 30 de 30 |
| Tempo por quadro, 1080p, renderização por software | 16,5 ms (o limite do ritmo de pintura de 60 Hz) |
| Canvas fora da área visível | Não pinta: o canvas de captura precisa estar na tela (pode ficar atrás da interface) |

Com placa de vídeo deve sobrar mais folga. Falta medir composições reais do HyperFrames (GSAP, fontes, várias ao mesmo tempo) na Fase 0.

## 8. Riscos consolidados

| Risco | Impacto | Probabilidade | Mitigação |
|---|---|---|---|
| APIs internas do HyperFrames mudam | Médio | Alta (0.x) | Versão fixa, adaptador, testes de contrato |
| Desempenho ao vivo ruim em máquinas fracas | Alto | Média | Qualidade ½/¼, limite de camadas, queda para o WebM |
| A flag do Electron 45 muda de comportamento ao atualizar | Médio | Média | Detecção dos dois formatos, teste no Electron, WebM como reserva |
| HTML difícil de editar visualmente | Baixo | Alta | Somente leitura, com Claude e código |
| Conflito de gravação com o Claude ou um editor externo | Médio | Média | Hash na gravação, observador de pasta, desfazer com verificação |
| Diferença visual preview × exportação | Médio | Baixa | Mesmo motor e runtime, testes de pixel |
| Script malicioso em modelo baixado | Alto | Baixa | Token na API, CSP, aviso na importação |
| Interface da sequência fica complexa | Médio | Média | Fases pequenas, começar somente leitura |

## 9. Plano em fases

Esforço: **P** ≈ 1 a 3 dias, **M** ≈ 1 semana, **G** ≈ 2 semanas ou mais de trabalho focado.

| Fase | Entrega | Esforço | Pronto quando |
|---|---|---|---|
| **0. Provas de conceito** | Três PoCs descartáveis (abaixo) | P | Desempenho, fidelidade e round-trip medidos; decisão de seguir |
| **1. Motor ao vivo na timeline principal** | Flag no Electron 45; servir composições no mesmo endereço; camada HTML-in-Canvas no compositor com reserva no WebM; render quando ocioso, vídeo em dia com preferência e ao vivo enquanto não está, mudança descarta o render; qualidade do preview; som das composições pelo nosso mixer | M | Uma edição do Claude no HTML aparece na timeline em menos de 1 s, sem render, com som |
| **2. Sequência somente leitura** | Duplo clique, trilha de navegação, timeline interna (elementos, tweens, keyframes), preview sincronizado, "Ver no contexto" | M | Navegar e tocar qualquer animação nossa |
| **3. Edição** | Mover e aparar elementos e tweens; keyframes pelo inspector; textos e variáveis; preview ao vivo no arraste; gravação que preserva o código; desfazer único; detecção de conflito; lint | G | Ajustar a entrada da tarja sem abrir código; diff do HTML mínimo |
| **4. Instâncias** | `vars` por clipe no JSON (preview e render); "Separar este clipe"; composições aninhadas; duração da sequência acompanhando o clipe | M | Duas tarjas com nomes diferentes a partir do mesmo HTML |
| **5. Claude na sequência** | Contexto do chat com a sequência aberta, o elemento selecionado e o tempo local; ajuste do prompt | P | "Faz o título entrar mais devagar" altera o tween certo |
| **6. Testes, documentação, versão** | Testes de round-trip, de pixel (ao vivo × render), de interface; Playwright novo; FORMATO, ARQUITETURA e README | M | Suíte verde local e no CI |
| **Trilha paralela: Electron 46** | Atualizar quando sair a versão estável (recurso ligado por padrão) | P a M | Instaladores funcionando, camada ao vivo sem flag |

Bônus da Fase 1: as **legendas animadas** também são composições HyperFrames, então podem usar o mesmo motor. O preview passaria a mostrar a legenda exatamente como sai na exportação, em vez da imitação em DOM de hoje.

### Fase 0: provas de conceito

1. **PoC ao vivo.**
   - O mecanismo já foi validado (seção 7.5). Falta repetir com **composições reais do HyperFrames** (runtime, GSAP, fontes) dentro do canvas do compositor.
   - Medir fps com 1, 3 e 5 animações 1080p simultâneas, numa máquina com placa de vídeo.
   - Comparar os pixels de um quadro com o WebM renderizado.
2. **PoC de round-trip.** Com o `@hyperframes/parsers`:
   - Ler os tweens das nossas animações (tarja, legendas, exemplos).
   - Alterar um keyframe e gravar.
   - Conferir que o diff só muda o literal e que o render do resto sai idêntico.
3. **PoC de edição ao vivo.** `patch-tween` e `soft-reload` num iframe nosso, arrastando um valor, sem perder o tempo atual.

**Critérios para seguir:**
- 30 fps com 3 animações a ½ qualidade numa máquina comum.
- Diff mínimo nas nossas animações.
- Diferença visual imperceptível.

**Se a PoC 1 falhar:** a Fase 1 vira a opção A melhorada, e a opção B fica para avaliar.

## 10. Decisões para você

1. ~~Instâncias?~~ **Decidido: A.** Editar a sequência muda todas as cópias; o botão **"Separar este clipe"** (antes "Separar este clipe") faz uma cópia só para aquele clipe.
2. ~~Flag no Electron 45 ou esperar o 46?~~ **Decidido pelo teste:** flag no Electron 45 agora; o Electron 46 entra como atualização normal.
3. ~~Interface própria ou Studio embutido?~~ **Decidido: interface própria.**
5. ~~Quando renderizar?~~ **Decidido:** quando ocioso; vídeo em dia tem preferência no preview; qualquer mudança descarta o render e o preview fica ao vivo até o novo (seção 7.4).
4. ~~Áudio fora da primeira versão?~~ **Entra na Fase 1**, pelo nosso mixer (seção 6.2).

## 11. Fontes

- HyperFrames, código e licença: <https://github.com/heygen-com/hyperframes>
- Pacotes npm usados como referência: `@hyperframes/core`, `@hyperframes/parsers`, `@hyperframes/player`, `@hyperframes/studio` (0.10.25)
- HTML-in-Canvas, proposta e API: <https://github.com/WICG/html-in-canvas>
- Anúncio do Chrome: <https://developer.chrome.com/blog/html-in-canvas>
- Compatibilidade: <https://github.com/mdn/browser-compat-data/pull/30938> e <https://html-in-canvas.dev/docs/browser-support/>
- Chrome 157: <https://dev.to/leobaniak/html-in-canvas-ships-in-chrome-157-and-the-canvas-finally-holds-real-markup-1kcl>

## 12. Decisões do usuário (dez/2026)

- **Som das animações habilitado.** A IA pode gerar animações com som. Na sequência, cada elemento aparece na sua camada (`data-track-index`), **inclusive o áudio**, com forma de onda.
- **Toda edição na sequência vira HTML:** posição, dimensões, rotação, opacidade, tempo (início/duração), camada, dissolve (fade de entrada/saída como tween de opacidade), volume e fades do áudio. Com tween no elemento, a edição vira keyframe GSAP no instante do cursor; sem tween, vira o valor base do elemento.
- **CSS que o editor não entende** fica só para a IA (aparece como somente leitura).
- **Legendas sem regra especial:** as legendas animadas aparecem reais, com o motor ao vivo, em todos os previews, inclusive a tela de transcrição (que hoje mostra a legenda sem animação).
- **Legendas são um tipo especial:** usam o mesmo motor para aparecer reais, mas clicar (ou dar duplo clique) numa legenda **não abre a sequência**; abre a edição do texto, como hoje.

## 13. Fase 0 (prova 1) e fase 1: o que foi feito (dez/2026)

**Feito:**
- Flag `CanvasDrawElement` no Electron 45 (`src/electron/main.ts`). O Chromium do Playwright instalado (158) já traz o recurso ligado, no formato `content="drawable"`, então os testes de interface exercitam o motor ao vivo de verdade; o teste do app Electron confere que ele está ligado.
- `/hf/<asset>/…` serve a pasta da animação no mesmo endereço (`src/core/hf-live.ts`), com o runtime do HyperFrames da própria CLI (0.10.23, sem dependência nova), página muda e gancho para valores por clipe (`?vars=` → `window.__hfVariables`).
- Camada ao vivo (`web/src/engine/live-layer.ts`). Diferente do esboço da seção 7.2, o iframe não é filho do canvas do compositor: a captura sai na escala tamanho interno ÷ tamanho CSS do canvas, e o canvas do preview tem outro tamanho. Cada clipe tem um canvas 2D de captura (tamanho CSS = composição, tamanho interno = tamanho do clipe no preview: a "qualidade do preview" da seção 7.2, automática) e o compositor o desenha como um quadro de vídeo. Os canvas ficam numa caixa de 1×1 px no canto, atrás da interface: testado que assim o Chromium pinta e captura a composição inteira (com opacidade 0 a captura sai vazia; fora da tela não pinta).
- Render quando ocioso, vídeo em dia com preferência, mudança na pasta descartando o render (observador recursivo da pasta), exportação renderizando o que falta: como na seção 7.4 (`src/core/render-policy.ts`). Ao ficar pronto, o vídeo só substitui o ao vivo quando já mostra o quadro certo (sem piscar).
- Legendas animadas reais: o preview mostra a composição da exportação (`captionsHtml`) num iframe por cima do canvas. Não precisa do HTML-in-Canvas porque a legenda é sempre a camada de cima da exportação; assim vale em qualquer navegador e na tela de transcrição, que deixou de ter regra própria.

**Medido** (4 núcleos sem placa de vídeo, renderização por software, Electron 45 com xvfb, máquina compartilhada com outros processos, carga média de 3 a 4 durante a medição; composição 1080×1920 com GSAP, fonte, sombras, gradiente e 12 elementos animados; preview de 405×720, captura automática a 0,375):

| Animações ao vivo | Só as animações (tempo por quadro tocando) | Com os 3 vídeos do exemplo por baixo | Sem animação (referência) |
|---|---|---|---|
| 1 | 16,7 ms (60 fps) | 32,6 ms | 26,1 ms |
| 3 | 20,1 ms (50 fps) | 49,3 ms | |
| 5 | 31,0 ms (32 fps) | 56,3 ms | |

- Com captura em resolução cheia (1080×1920), 1 animação sobre os vídeos ficou em ~67 ms por quadro: a qualidade automática é o que torna 3 a 5 animações viáveis sem placa de vídeo.
- **Fidelidade:** captura ao vivo em resolução cheia × quadro do WebM renderizado (t = 1 s, 1080×1920, comparando com o alfa aplicado): diferença média 0,31 de 255, 0,2% dos pixels com diferença acima de 24. No canvas do preview (282×501), ao vivo × vídeo: diferença média 0,06.
- Uma edição num arquivo da pasta aparece no preview em 0,8 a 1,1 s (observador, nova impressão, recarga do iframe e do runtime).

**Falta:** som das composições pelo mixer (6.2); a sequência (fases 2 a 5); queda automática para o WebM quando o tempo de quadro estoura (7.2, item 6) e a lista de defeitos de captura (`findCaptureDefect`); o cabeçalho secreto nas mutações da API e a CSP das composições (7.3, segurança); medir numa máquina com placa de vídeo.

## 14. Editor de código (dez/2026)

Para o que o editor visual não edita (cadeado), a sequência ganhou um editor de código ao lado do preview (botão **Código** ou tecla **E**): CodeMirror 6 carregado sob demanda, abas com os arquivos de texto da pasta da animação, cores para HTML (com o CSS e o JS embutidos), CSS, JS, JSON e Markdown, busca, desfazer da digitação e recuo automático. O salvamento é explícito (Ctrl+S), com a bolinha de "modificado". O HTML principal grava pelo mesmo `PUT /api/sequence/:assetId` do desfazer, com o hash (um passo no Ctrl+Z do projeto, a página ao vivo segue como numa edição visual); os outros arquivos por `PUT /api/sequence/:assetId/file`, presos à pasta da animação, e o preview recarrega. Conflito (409) e mudanças de fora com edições pendentes viram um aviso com "recarregar" ou "sobrescrever/manter as minhas"; sem edições pendentes, o editor acompanha a versão nova mantendo o cursor. Detalhes em `docs/ARCHITECTURE.md` (Sequências › Código).

## 15. Variáveis: textos por clipe (dez/2026)

Feito como previsto em 4.2: o HTML declara as variáveis (formato nativo do HyperFrames) e o clipe do projeto guarda os valores.

- **Criar na sequência.** No inspetor da sequência, digitar `$nome` no texto de um elemento (ou o botão "Tornar variável") vira a operação `bind-variable` (`src/core/hf-edit.ts`): o elemento ganha `data-var-text="nome"` e, se a variável ainda não existe, a declaração `{"id":"nome","type":"string","label":"Nome","default":<texto que estava lá>}` entra em `data-composition-variables` (no elemento raiz, ou no `<html>` se é lá que elas já estão). O texto continua dentro do elemento como reserva. "Remover variável" (`unbind-variable`) tira o atributo, escreve o padrão como texto fixo e apaga a declaração quando nada mais a usa (outro elemento, `var(--nome)` no CSS, script que lê as variáveis). As duas são emendas mínimas no HTML, como as outras operações, e entram no Ctrl+Z. Textos que o Claude já ligou com `data-var-text` aparecem como variáveis, com o selo `$nome` nas camadas e no inspetor.
- **Valores por clipe.** `clips[].variables` (id → string, número ou booleano; `setClipVariable` em `src/core/edit.ts`). O servidor manda as declarações de cada animação no snapshot (`media[id].hyperframes.variables`, lidas por `declaredVariables` em `src/core/hf-variables.ts`). O inspetor do projeto mostra "Textos / Variáveis": um campo por variável conforme o tipo (texto, número, cor, caixa, lista), o padrão como dica e o botão de voltar ao padrão. Digitar atualiza o preview na hora (edição transitória) e vira um passo do desfazer depois de uma pausa curta ou ao sair do campo.
- **Preview.** A página ao vivo (`/hf/<assetId>/…`) recebe os valores do clipe na carga (`?vars=`, lidos pelo runtime como `window.__hfVariables`) e, depois, por `window.__chrisSetVariables` (injetado em `src/core/hf-live.ts`): reaplica `data-var-text`, `data-var-src` e as propriedades `--id` sem recarregar, e a camada ao vivo captura o quadro de novo. Quando um script da composição lê as variáveis sozinho (`getVariables`), a página é recarregada com os valores novos (a versão anterior fica na tela até a nova ficar pronta). Cada clipe tem a sua página, então dois clipes da mesma animação mostram textos diferentes.
- **Render em segundo plano: decisão.** Continua um WebM por animação, com os padrões. Um clipe com valores diferentes dos padrões aparece sempre ao vivo no preview (re-renderizar a cada letra digitada não compensa). Sem HTML-in-Canvas (ou se a página falhar), o preview cai no WebM dos padrões.
- **Exportação e rascunhos.** `src/render/render.ts` renderiza cada clipe com valores próprios com `--variables-file` (um JSON ao lado do arquivo de saída, caminho absoluto) num arquivo próprio: `.chris-cache/hyperframes/<animação>-<versão>-v<hash dos valores>.webm` (`proxyPath` com os valores; o hash é `valuesKey`, de `src/core/content-key.ts`). Clipes com os mesmos valores dividem o arquivo; só valores diferentes dos padrões contam. O `test/preview.test.ts` compara o preview ao vivo com o render de um clipe com variável, pixel a pixel.
- **Legendas animadas** (`captionsHtml`) não usam variáveis e não mudaram.
