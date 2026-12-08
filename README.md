# chris-editor-2000

Motor de edição de vídeo não linear pensado para dois tipos de usuário: **você**, editando numa timeline com preview leve, e **agentes de IA**, que montam a edição inteira escrevendo um `project.json`.

- **Preview rápido:** usa *proxies* de 720p (ajustável) com keyframe a cada 10 quadros e taxa de quadros constante, gerados automaticamente. Vídeo HDR de celular vira SDR com cores corretas.
- **Render em qualidade máxima:** usa os arquivos originais (4K etc.) via ffmpeg.
- **Uma fonte da verdade:** o `project.json`. A UI, o render e os agentes leem e escrevem o mesmo arquivo.

> **Status: app para Windows.** Render, preview, edição pela timeline, keyframes, cross dissolve, atalhos no estilo do Premiere, chat com o Claude, recursos e músicas, e um instalador `.exe` gerado a cada commit na `main`. Legendas animadas ficam para a próxima fase. Veja o [roteiro](docs/ARQUITETURA.md#fases).

![Editor com keyframes, cross dissolve e o chat com o Claude](docs/fase4.png)

## O que já funciona

| Recurso | Status |
|---|---|
| Vários vídeos e PNGs em camadas (trilhas) | ✅ |
| Posição no tempo, trecho do arquivo (`in`/`out`) | ✅ |
| Posição, zoom, rotação, opacidade, modos `contain`/`cover`/`fill`/`none` | ✅ |
| Chroma key por clipe: presets verde, azul e magenta, ou qualquer `#RRGGBB` | ✅ |
| Legendas SRT (importar, posição, estilo, texto editável no JSON) | ✅ estáticas |
| 9:16 e 16:9 | ✅ |
| Proxies automáticos (em cache): 720p por padrão (480p ou 1080p nas Configurações), taxa de quadros constante | ✅ |
| HDR (iPhone/Samsung) convertido para SDR no preview e no render | ✅ |
| Forma de onda do áudio nos clipes da timeline | ✅ |
| Configurações (⚙): chave da API, modelo e esforço padrão, pasta de recursos, qualidade do preview | ✅ |
| App para Windows (instalador `.exe`) com tela inicial e projetos recentes | ✅ |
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
| Keyframes de posição, zoom, rotação e opacidade, com suavização (linear, suave, acelerando, desacelerando, parado) | ✅ |
| Cross dissolve no estilo do Premiere (no corte, usando as alças), aparecer/sumir, com duração ajustável arrastando | ✅ |
| Atalhos de teclado no estilo do Premiere (J/K/L, I/O, Ctrl+K, Ctrl+D, Q/W, lâmina, ripple delete…) | ✅ |
| Chat com o Claude dentro do editor, com escolha de modelo e esforço | ✅ |
| Recursos: pasta de transições, logos, vinhetas e músicas compartilhada entre projetos, com "Usar" que já posiciona cada tipo | ✅ |
| Músicas de fundo de catálogos públicos (Kevin MacLeod, Openverse): buscar, ouvir antes, baixar só a escolhida, crédito automático | ✅ |
| `snapshot` (imagem de um quadro) e render de um trecho (`--from/--to`, ou marcas I/O) | ✅ |
| Legendas animadas no render | ⏳ próxima fase |

## Instalação (Windows): o app

1. No GitHub, abra a aba **Releases** do repositório e baixe o `chris-editor-2000-<versão>-setup.exe` mais recente (como o repositório é privado, precisa estar logado no GitHub).
2. Execute. O Windows pode mostrar "O Windows protegeu o computador" (o instalador ainda não é assinado): clique em **Mais informações** e depois em **Executar assim mesmo**.
3. O app instala só para o seu usuário (sem pedir administrador), cria atalho na área de trabalho e no menu Iniciar, e já vem com o ffmpeg. Não precisa de Node nem de nada mais.
4. Na tela inicial: **Novo projeto** (escolha uma pasta e o formato 9:16 ou 16:9) ou **Abrir projeto…** (um `project.json`). Os projetos recentes ficam listados.
5. Para usar o chat, abra **⚙ Configurações** e cole a sua chave da API do Claude.

Cada commit na `main` roda os testes e, se passarem, publica uma nova versão em Releases (`v0.1.N`). Para atualizar, baixe e execute o instalador novo: os projetos e as configurações continuam.

## Instalação para desenvolvimento (Windows)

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
npx chris-editor render examples\sample\project.json --draft   # rascunho ~480p (a partir dos proxies), segundos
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
| `proxy <project.json>` | Gera os proxies (720p por padrão) |
| `render <project.json> [-o saida.mp4] [--draft] [--from s] [--to s] [--keep-temp]` | Renderiza (o projeto inteiro ou um trecho) |
| `snapshot <project.json> <segundos> [-o quadro.png] [--draft]` | Imagem de um quadro do vídeo final |
| `plan <project.json> [--draft]` | Mostra o comando ffmpeg e o grafo de filtros, sem renderizar |
| `serve <project.json> [--port 4800] [--open] [--recursos pasta]` | Abre o editor: servidor local + interface em http://127.0.0.1:4800 |
| `schema [--out arquivo]` | JSON Schema do `project.json` |

## Usando o editor

Os atalhos seguem os do **Premiere Pro**. Aperte **?** (ou o botão ⌨ embaixo do preview) para ver a lista completa. Os principais:

| Atalho | Ação |
|---|---|
| Espaço · J / K / L | Play/pausa · para trás / parar / para frente (aperte de novo para 2× e 4×) |
| ← / → (Shift: 5 quadros) · ↑ / ↓ | Quadro anterior/seguinte · ponto de edição anterior/seguinte |
| I / O · Ctrl + Shift + X | Marcar entrada/saída (os renders usam só o trecho marcado) · limpar |
| V · C | Ferramenta de seleção · lâmina (clique no clipe para cortar ali) |
| Ctrl + K (Ctrl + Shift + K) | Cortar no cursor o clipe selecionado (todas as trilhas) |
| Ctrl + D | Cross dissolve de 1 s no ponto de edição mais perto do cursor |
| Delete · Shift + Delete | Excluir · excluir fechando o buraco (ripple delete) |
| Q / W | Aparar o início / o fim do clipe até o cursor, fechando o buraco |
| Alt + ← / → | Mover o clipe 1 quadro (Alt + Shift: 5) |
| Alt + arrastar clipe | Duplicar arrastando a cópia |
| Ctrl + C / X / V · Ctrl + Shift + D | Copiar / recortar / colar no cursor · duplicar |
| Alt + K · [ / ] | Keyframe em todas as propriedades animadas · keyframe anterior/seguinte |
| S | Liga/desliga o ímã (segure Alt ao arrastar para soltar só naquele arraste) |
| = / − · \\ · Ctrl + roda | Zoom da timeline · ajustar ao projeto · zoom com o mouse |
| Ctrl + Z / Ctrl + Shift + Z (Ctrl + Y) | Desfazer / refazer |
| Ctrl + S · Ctrl + M (Ctrl + Shift + M) | Salvar agora · render final (rascunho) |
| Ctrl + . | Ir para o chat com o Claude |
| Esc | Volta para a seleção / tira a seleção / cancela |

**Editando:**
- **Adicionar mídia:** "+ Importar…" na biblioteca (à esquerda) abre um navegador de arquivos do seu computador; o projeto passa a apontar para o arquivo onde ele está, sem copiar. Arrastar arquivos do Explorer para a biblioteca envia uma cópia para a pasta `media/` do projeto. Depois arraste o item da biblioteca para a timeline (ou use o **＋**, que insere no cursor numa trilha nova).
- **Timeline:** a trilha de cima fica por cima no vídeo. Arraste o meio do clipe para mover (inclusive para outra trilha) e as bordas para aparar. Passe o mouse no nome da trilha para ver os botões (ocultar, silenciar, travar, subir/descer, excluir).
- **Preview:** clique num clipe para selecionar; arraste para mover, use os cantos para zoom e a alça redonda de cima para girar (Shift gira de 15 em 15°). Perto do centro, o clipe encaixa nas guias.
- **Chroma key:** selecione o clipe e, no inspetor, escolha Verde, Azul ou Magenta, qualquer cor no seletor RGB (ou digite `#RRGGBB`), ou use o **Conta-gotas** e clique no fundo no preview.
- **Legendas:** duplo clique na legenda do preview para editar o texto (Enter confirma, Shift+Enter quebra linha). Arrastar a legenda muda a posição de todas; no inspetor dá para dar a uma legenda uma posição própria. Clique em "Legendas" na timeline para o estilo (fonte, tamanho, cores, contorno, fundo).
- **Keyframes:** no inspetor, o ⏱ ao lado de Zoom, X, Y, Rotação ou Opacidade liga a animação daquela propriedade. A partir daí, mudar o valor (no inspetor ou arrastando no preview) grava um keyframe no cursor. ◆ adiciona/remove o keyframe no cursor, ◀ ▶ pulam entre eles, e "Até o próximo ◆" escolhe a suavização. Os keyframes do clipe selecionado aparecem como losangos amarelos na timeline (clique para ir até ele).
- **Transições:** Ctrl+D no corte, ou "+ Dissolve" na seção Transições do inspetor. A transição aparece como uma caixa sobre o corte; arraste as bordas dela para mudar a duração, clique para selecionar e Delete para remover.
- Tudo é salvo sozinho no `project.json` (o indicador ao lado de desfazer/refazer mostra "Salvo").

### Recursos e músicas

A coluna da esquerda tem três abas: **Mídia** (os arquivos do projeto), **Recursos** e **Músicas**.

![Aba Recursos](docs/recursos.png)

**Recursos** é uma pasta sua, a mesma para todos os projetos: por padrão `Documentos\chris-editor\Recursos` (mude com `serve --recursos D:\minha-pasta` ou com a variável `CHRIS_EDITOR_RECURSOS`). Ela tem quatro subpastas, e você pode pôr arquivos nelas pelo Explorer, pelo "+ Adicionar…" de cada categoria, arrastando arquivos para a categoria, ou pela ☆ de um item da aba Mídia. O botão **Usar** já coloca cada tipo no lugar certo (também dá para arrastar para a timeline):

| Categoria | O que o "Usar" faz |
|---|---|
| **Transições** (vídeos com fundo verde, azul ou magenta) | Trilha "Transições", centralizada no corte mais perto do cursor, com chroma key (azul/magenta se o nome do arquivo disser) |
| **Logos** (PNG com transparência) | Trilha "Logos" no topo, canto superior direito, ~22% da largura, o vídeo todo |
| **Vinhetas** (abertura e encerramento) | **Início** empurra a edição (e as legendas) para depois; **Fim** coloca depois do último clipe |
| **Músicas** | Trilha "Música", do começo, volume 30% e fade out de 2 s |

![Aba Músicas](docs/musicas.png)

**Músicas** busca trilhas de fundo em catálogos públicos. Nada é baixado até você pedir:

- **Kevin MacLeod** (incompetech.com): ~1.400 músicas feitas para vídeo, com filtros de gênero, clima, duração e ordem. Licença **CC BY 4.0**: pode usar, inclusive em vídeo monetizado, **dando o crédito**.
- **Openverse**: milhares de músicas Creative Commons (Jamendo e outros). Cada faixa tem sua licença; as marcadas **NC** (laranja) não podem ser usadas comercialmente; marque "Uso comercial" para escondê-las. Sem cadastro, o Openverse limita o número de buscas por minuto; se aparecer o aviso, espere os segundos indicados.
- **▶ ouve antes de baixar**: o áudio vem direto do catálogo, sem salvar nada. **Baixar e usar** salva em `Recursos\Músicas` e põe no vídeo; **⬇** só baixa. Música já baixada mostra "✓ baixada" e não é baixada de novo.
- O crédito pedido pela licença fica guardado junto com o arquivo e no projeto. O botão **Créditos** (aba Mídia) junta os créditos de tudo que está na edição, pronto para copiar para a descrição do vídeo.
- Se a sua rede usa proxy, defina `HTTPS_PROXY` antes de abrir o editor.

### Chat com o Claude

O botão **💬 Claude** (ou Ctrl + .) abre o chat à direita. Peça edições em português ("põe um dissolve de meio segundo em todos os cortes", "faz o logo entrar com zoom", "o chroma desse clipe está sobrando verde"). O Claude lê e altera o `project.json`, olha quadros renderizados para conferir o resultado e pode começar renders. Também busca e coloca músicas e usa os seus recursos ("põe uma música calma de fundo", "coloca o logo"). Cada mudança aparece na hora na timeline e se desfaz com Ctrl+Z. Ele sabe onde está o cursor, o que está selecionado e o trecho marcado (I/O), então "aqui" e "esse clipe" funcionam.

- **Modelo:** Opus 5.5 (padrão), Sonnet 5.5 (mais rápido e barato), Haiku 5.5 (o mais rápido) ou Fable 5.2 (o mais capaz e mais caro).
- **Esforço:** de Baixo a Máximo: quanto o modelo pensa antes de agir. Mais esforço deixa a resposta mais lenta e mais cara; Médio é um bom padrão para edições.
- **Acesso à API:** o chat usa a API do Claude, cobrada por uso numa conta do **Claude Console** (separada da assinatura do claude.ai). Crie uma chave no Console e cole em **⚙ Configurações → Chave da API** (o botão **Testar** confere se ela funciona). A chave fica só no seu computador: no app, criptografada pelo Windows; nunca a cole no chat. Alternativas, sem o app: `ant auth login` (precisa do CLI `ant`) ou a variável de ambiente `ANTHROPIC_API_KEY`.
- **Modelo e esforço padrão** também ficam nas Configurações; o seletor do chat muda só a conversa atual.
- Se você usa o Claude Code no mesmo computador e ele avisar que o `/login` dele está expirando ou expirou, rode `/login` lá antes de continuar; senão ele pode passar a usar esta mesma conta do Console, cobrando a conversa dele nela.
- A conversa fica salva em `.chris-cache/chat.json` na pasta do projeto; "Nova conversa" apaga.

- O preview usa os **proxies** (720p por padrão; **⚙ Configurações → Qualidade do preview** troca para 480p, mais leve, ou 1080p). Vídeo com taxa de quadros variável (comum em celular) vira taxa constante no proxy, e HDR vira SDR. Enquanto um proxy não fica pronto, o preview usa o arquivo original. O progresso aparece no canto superior direito.
- **Original ao pausar:** com o vídeo parado, o editor carrega o quadro do arquivo original para você conferir foco e detalhes. Vídeos que o navegador não consegue tocar (por exemplo, HEVC sem suporte de hardware) continuam no proxy.
- **Rascunho** e **Render** rodam no servidor. Ao terminar, aparece um link "abrir vídeo".
- **O `project.json` é tudo.** Cada mudança é gravada nele na hora, inclusive o estado da tela (cursor, marcas I/O, seleção, zoom, ímã, aba aberta) na seção `editor`. Se você (ou uma IA) editar o `project.json` em outro programa, a interface atualiza sozinha: timeline, preview, inspetor, cursor e seleção. Um caminho de arquivo errado só tira aquele clipe do preview; um JSON inválido deixa a tela na última versão válida, com um aviso, até ser corrigido. Dá para combinar: o agente monta a edição e você ajusta na interface, ou o contrário.
- Use o **Chrome** ou o **Edge** (ou o app).
- Os clipes com áudio mostram a **forma de onda** na timeline, já com o volume do clipe.

### Configurações (⚙)

O botão ⚙ no topo (ou **Arquivo → Configurações** no app) guarda preferências que valem para todos os projetos:

- **Chave da API do Claude**: salvar, testar e remover. Ela nunca volta para a tela: aparece só o final (`…wxyz`).
- **Modelo padrão** e **esforço padrão** do chat.
- **Pasta de recursos** (transições, logos, vinhetas, músicas).
- **Qualidade do preview**: 480p, 720p ou 1080p. Os proxies são refeitos no novo tamanho.

Ficam em `%APPDATA%\chris-editor\settings.json`; a chave fica num arquivo separado ao lado (no app, criptografada pelo Windows).

### App para desenvolvimento

```powershell
npm run app          # compila e abre o app Electron a partir do código
npm run ffmpeg:win   # baixa o ffmpeg para vendor\ffmpeg (usado pelo instalador)
npm run dist:win     # gera release\chris-editor-2000-<versão>-setup.exe
```

O workflow `.github/workflows/build.yml` faz o mesmo no GitHub Actions a cada commit na `main`.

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
