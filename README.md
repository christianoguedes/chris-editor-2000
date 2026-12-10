# ChrisCut

Motor de edição de vídeo não linear pensado para dois tipos de usuário: **você**, editando numa timeline com preview leve, e **agentes de IA**, que montam a edição inteira escrevendo o arquivo do projeto, `<nome>.chris` (um JSON).

- **Preview rápido:** usa *proxies* de 720p (ajustável) com keyframe a cada 10 quadros e taxa de quadros constante, gerados automaticamente. Vídeo HDR de celular (HLG ou PQ) é detectado e vira SDR com cores corretas, sem ficar pálido: o tone mapping preserva os meios-tons e as cores e só comprime os realces.
- **Render em qualidade máxima:** usa os arquivos originais (4K etc.) via ffmpeg.
- **Uma fonte da verdade:** o arquivo do projeto, `<nome>.chris` (JSON em UTF-8). A UI, o render e os agentes leem e escrevem o mesmo arquivo. Projetos antigos, com um `project.json`, continuam abrindo normalmente (o arquivo não é renomeado).

> **Status: app para Windows (instalador `.exe`) e Mac Apple Silicon (`.dmg`, [veja abaixo](#instalação-no-mac-apple-silicon-o-app)).** Render, preview, edição pela timeline, keyframes, cross dissolve, atalhos no estilo do Premiere, chat com um assistente de IA à sua escolha — Claude, ChatGPT (Codex), Gemini ou OpenCode — que age no seu computador, com memórias; configuração inicial guiada, animações HyperFrames na timeline, legendas animadas palavra por palavra, recursos e músicas, e instaladores (`.exe` e `.dmg`) publicados em Releases a cada versão. Veja o [roteiro](docs/ARQUITETURA.md#fases).

![Editor com keyframes, cross dissolve e o chat com o Claude](docs/fase4.png)

## O que já funciona

| Recurso | Status |
|---|---|
| Interface em inglês (EUA), português (Brasil), espanhol e chinês simplificado | ✅ |
| Vários vídeos e PNGs em camadas (trilhas) | ✅ |
| Posição no tempo, trecho do arquivo (`in`/`out`) | ✅ |
| Posição, zoom, rotação, opacidade, modos `contain`/`cover`/`fill`/`none` | ✅ |
| Chroma key por clipe: presets verde, azul e magenta, ou qualquer `#RRGGBB` | ✅ |
| Legendas SRT (importar, posição, estilo, texto editável no JSON) | ✅ estáticas |
| 9:16 e 16:9 | ✅ |
| Proxies automáticos (em cache): 720p por padrão (480p ou 1080p nas Configurações), taxa de quadros constante | ✅ |
| HDR (iPhone/Samsung) convertido para SDR no preview e no render | ✅ |
| Forma de onda do áudio nos clipes da timeline | ✅ |
| Configurações (⚙) organizadas em seções (Geral, Desempenho, Claude, Memórias, Transcrição, Google Drive): chave da API, modelo e esforço padrão, pasta de recursos, qualidade do preview | ✅ |
| Desempenho: codificar vídeo pela **placa de vídeo (GPU)** — NVIDIA, Intel, AMD ou Apple, detectada com um teste real — ou pelo **processador (CPU)**; vale para render, rascunho, proxies, exportação e animações. Se a placa falhar, o processador termina o trabalho, com um aviso | ✅ |
| Janela **Renderizar** (Ctrl+M): alta qualidade (HQ) ou rascunho, o vídeo todo ou o trecho entre as marcas, pasta e nome do arquivo, desempenho **Máximo** (padrão) ou **Equilibrado** (metade dos núcleos e prioridade baixa: o computador continua usável), progresso, abrir o vídeo e mostrar na pasta | ✅ |
| App para Windows (instalador `.exe`) e Mac Apple Silicon (`.dmg`) com tela inicial e projetos recentes | ✅ |
| Render final (H.264 ou ProRes) e render de rascunho (`--draft`, a partir dos proxies) | ✅ |
| Servidor local: API HTTP + WebSocket + mídia com suporte a *range* | ✅ |
| Preview no navegador (WebGL): camadas, chroma key, zoom, legendas, play/pausa quadro a quadro | ✅ |
| "Original ao pausar": mostra o quadro do arquivo original (4K) quando o vídeo está parado | ✅ |
| Troca 9:16/16:9, botão Renderizar | ✅ |
| Atualização automática quando um agente edita o arquivo do projeto (`.chris`) | ✅ |
| Timeline editável: arrastar no tempo e entre trilhas, aparar bordas, cortar, duplicar, excluir, ímã, zoom | ✅ |
| Trilhas: criar, excluir, reordenar, ocultar, silenciar, travar | ✅ |
| Alças no preview: mover, redimensionar (zoom) e girar o clipe, com guias de centro | ✅ |
| Inspetor: posição, zoom, rotação, opacidade, encaixe, volume, chroma key (presets, RGB, conta-gotas, tolerância, suavidade) | ✅ |
| Legendas: editar o texto com duplo clique no preview, arrastar a posição, estilo, adicionar/excluir, importar e exportar SRT | ✅ |
| Biblioteca de mídia: importar arquivos do computador (sem copiar) ou arrastar do Explorer (copia para `media/`) | ✅ |
| Desfazer/refazer e salvamento automático no arquivo do projeto (`.chris`) | ✅ |
| Keyframes de posição, zoom, rotação e opacidade, com suavização (linear, suave, acelerando, desacelerando, parado) | ✅ |
| Cross dissolve no estilo do Premiere (no corte, usando as alças), aparecer/sumir, com duração ajustável arrastando | ✅ |
| Atalhos de teclado no estilo do Premiere (J/K/L, I/O, Ctrl+K, Ctrl+D, Q/W, lâmina, ripple delete…) | ✅ |
| Chat com o Claude Code dentro do editor (age no seu computador, pede permissão para apagar), com escolha de modelo e esforço | ✅ |
| Outros assistentes no chat: ChatGPT (Codex), Gemini e OpenCode, pelos programas oficiais via ACP, baixados sob demanda e detectados se já instalados | ✅ |
| Configuração inicial guiada (assistentes, chaves, transcrição, desempenho, pastas), com detecção do que já existe no computador | ✅ |
| Memória permanente e memória do projeto do Claude, editáveis nas Configurações | ✅ |
| Animações HyperFrames (criadas ou baixadas pelo Claude) como blocos na timeline, com o som delas, ao vivo no preview sem esperar render | ✅ |
| Abrir uma animação como sequência (duplo clique, como o aninhamento do Premiere): camadas, keyframes, inspector e preview ao vivo, gravando no HTML | ✅ (primeira versão) |
| Editor de código das animações ao lado do preview (HTML, CSS, JS e JSON com cores, busca, desfazer), salvando com Ctrl+S e o preview acompanhando | ✅ |
| Variáveis nas animações: digite `$nome` num texto da sequência e cada clipe da animação no projeto ganha o seu campo (Textos / Variáveis no inspetor), com preview ao vivo e render por clipe | ✅ |
| Recursos: pasta de transições, logos, vinhetas e músicas compartilhada entre projetos, com "Usar" que já posiciona cada tipo | ✅ |
| Músicas de fundo de catálogos públicos (Kevin MacLeod, Openverse): buscar, ouvir antes, baixar só a escolhida, crédito automático | ✅ |
| `snapshot` (imagem de um quadro) e render de um trecho (`--from/--to`, ou marcas I/O) | ✅ |
| Legendas animadas palavra por palavra (padrão UFCAT e outros estilos), feitas com HyperFrames; o preview mostra a composição de verdade | ✅ |
| Transcrição com a ElevenLabs (lista de chaves com troca automática) e cortes automáticos sugeridos pelo Claude, com aprovação numa tela de diff | ✅ |
| App para Mac Apple Silicon (`.dmg`) | ✅ |
| Exportar projeto: escolher o que levar (com selecionar tudo), copiar inteiro ou só o trecho usado, exportar como `.zip` | ✅ |
| Google Drive: exportar o projeto para uma pasta do Drive e abrir um projeto (pasta ou `.zip`) de lá, com login OAuth | ✅ |

## Instalação (Windows): o app

1. No GitHub, abra a aba **Releases** do repositório e baixe o `ChrisCut-<versão>-setup.exe` mais recente (como o repositório é privado, precisa estar logado no GitHub).
2. Execute. O Windows pode mostrar "O Windows protegeu o computador" (o instalador ainda não é assinado): clique em **Mais informações** e depois em **Executar assim mesmo**.
3. O instalador tem uma tela de opções com a caixa **Associar arquivos .chris ao ChrisCut** (marcada por padrão): com ela, os projetos abrem no editor com um clique duplo e ganham o ícone de projeto. O app instala só para o seu usuário (sem pedir administrador), cria atalho na área de trabalho e no menu Iniciar, e já vem com o ffmpeg. Não precisa de Node nem de nada mais. Desinstalar remove a associação.
4. Na tela inicial: **Novo projeto** (escolha uma pasta e o formato 9:16 ou 16:9; o projeto é criado como `<nome da pasta>.chris`) ou **Abrir projeto…** (um arquivo `.chris`, ou um `project.json` de projetos antigos). Os projetos recentes ficam listados.
5. Na primeira vez, o app abre a **configuração inicial**: escolha e baixe o assistente de IA do chat (Claude, ChatGPT, Gemini ou OpenCode), entre com a sua conta (ou use uma chave da API), e configure a transcrição, a placa de vídeo e a pasta de recursos. Ela volta pelo menu **Ajuda → Configuração inicial…**, e tudo também fica em **⚙ Configurações**.

Cada versão nova (veja [Versões](#versões)) aparece em Releases com a lista do que mudou. Para atualizar, baixe e execute o instalador novo: os projetos e as configurações continuam.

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
   git clone https://github.com/christianoguedes/chriscut
   cd ChrisCut
   npm install
   npm link   # opcional: deixa o comando `chriscut` disponível em qualquer pasta
   ```

Sem o `npm link`, use `npx chriscut ...` dentro da pasta do repositório.

## Instalação no Mac (Apple Silicon): o app

Para Macs com chip Apple (M1 ou mais novo). Macs com processador Intel não são suportados.

1. No GitHub, abra a aba **Releases** do repositório e baixe o `ChrisCut-<versão>-mac-arm64.dmg` mais recente (precisa estar logado no GitHub).
2. Abra o `.dmg` e arraste o **ChrisCut** para a pasta **Aplicativos**.
3. **Primeira vez:** o app não é assinado pela Apple, então o macOS não o abre com duplo clique. Clique com o botão direito no app (em Aplicativos) → **Abrir** → **Abrir**. No macOS 15 (Sequoia) ou mais novo, se não aparecer o botão **Abrir**: tente abrir uma vez, depois vá em **Ajustes do Sistema → Privacidade e Segurança** e clique em **Abrir Mesmo Assim**. Se o macOS disser que o app "está danificado", rode no Terminal:
   ```sh
   xattr -dr com.apple.quarantine /Applications/ChrisCut.app
   ```
   Depois disso ele abre normalmente.
4. O app já vem com o ffmpeg (com legendas, HDR→SDR e VP9 para as animações). Os assistentes de IA não vêm embutidos: a configuração inicial baixa o que você escolher (ou usa o que já estiver instalado). Não precisa de Homebrew, Node nem de nada mais.
5. Na primeira vez, o app abre a **configuração inicial** (assistente de IA, transcrição, desempenho, pastas); ela volta por **Ajuda → Configuração inicial…**. Os arquivos `.chris` abrem no app com um clique duplo (o app se registra para eles ao ser copiado para Aplicativos). Um `project.json` antigo: botão direito no arquivo → **Abrir com** → ChrisCut.

Para atualizar, baixe o `.dmg` novo e arraste o app de novo para Aplicativos (substituir): os projetos e as configurações continuam. Veja também [o que muda em relação ao Windows](#o-que-muda-no-mac).

## Instalação no Mac (Apple Silicon), manual (desenvolvimento)

Para rodar a partir do código (desenvolvimento, ou para testar algo antes de uma versão). Quem só quer usar o editor deve instalar o `.dmg` acima.

1. **Ferramentas de linha de comando da Apple** (traz o `git`, que o Claude Code usa). No Terminal:
   ```sh
   xcode-select --install
   ```
2. **Homebrew**, se ainda não tiver: siga https://brew.sh (o comando de uma linha da página).
3. **Dependências:**
   ```sh
   brew install node ffmpeg-full
   ```
   (Em vez do `ffmpeg-full` do Homebrew dá para usar o mesmo ffmpeg que vai no app: `npm run ffmpeg:mac` baixa para `vendor/ffmpeg/`; aí defina `CHRIS_FFMPEG` e `CHRIS_FFPROBE` com o caminho completo de cada um.)
   - `node`: Node.js 20 ou mais novo (o `brew install node` traz o atual). Só serve para instalar e compilar; o app em si roda no Node que vem com o Electron.
   - `ffmpeg-full`: **não use o `ffmpeg` simples do Homebrew**: ele vem sem `libass` (legendas no render) e sem `zimg` (o filtro `zscale`, que converte vídeo HDR de iPhone para SDR). O `ffmpeg-full` tem tudo, mas o Homebrew não o coloca no PATH; o editor o encontra sozinho em `/opt/homebrew/opt/ffmpeg-full/bin`.
   - Para conferir: `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg -hide_banner -filters | grep -E " (zscale|ass|chromakey|perspective) "` deve listar os quatro filtros.
4. **O projeto:**
   ```sh
   git clone https://github.com/christianoguedes/chriscut
   cd ChrisCut
   npm ci
   npm run app        # compila e abre o app
   ```
   Para atualizar depois: `git pull && npm ci && npm run app`.
5. **Opcional: gerar o app na própria máquina.**
   ```sh
   npm run ffmpeg:mac   # baixa o ffmpeg que vai dentro do app (vendor/ffmpeg)
   npm run dist:mac     # gera release/ChrisCut-<versão>-mac-arm64.dmg e release/mac-arm64/ChrisCut.app
   cp -R release/mac-arm64/ChrisCut.app /Applications/
   ```
   O app recebe uma assinatura ad-hoc (sem conta de desenvolvedor da Apple). Gerado na própria máquina, abre normalmente.

<a id="o-que-muda-no-mac"></a>
O que muda em relação ao Windows (vale para o app e para a instalação manual):

- **Atalhos:** onde o README diz Ctrl, use **⌘ Cmd** (Cmd+K corta, Cmd+Z desfaz, Cmd+. abre o chat…). Configurações ficam em **ChrisCut → Configurações…** (Cmd+,).
- **Claude Code** é baixado pela configuração inicial (ou encontrado, se já estiver instalado; na instalação manual, o do `npm ci` também serve); o login da conta Claude é igual. Os comandos que ele roda usam o seu shell (normalmente o `zsh`) e enxergam o que está no Homebrew mesmo quando o app é aberto pelo Finder ou pelo Dock.
- **HyperFrames:** na primeira animação ou legenda animada ele baixa o Chrome que usa para renderizar (uns 150 MB, uma vez só).
- **Configurações** em `~/Library/Application Support/ChrisCut/` (`settings.json`, `memoria.md`); a chave da API, se usar, fica criptografada com o **Chaves (Keychain)** do macOS. Na primeira vez o macOS pode perguntar se o app pode usar o Chaves: clique em **Sempre Permitir**.
- **Pendrives e cartões de memória** aparecem em **Volumes** no diálogo "Importar…".
- **Fechar a janela encerra o app** (como no Windows), porque o servidor do projeto vive junto com ela.
- O preview usa a GPU (WebGL2) e os Macs com Apple Silicon dão conta; o render usa a placa de vídeo do Mac (VideoToolbox) para codificar o H.264, a menos que você escolha o processador em Configurações → Desempenho.

## Teste rápido

```powershell
npm run example                                        # gera vídeos sintéticos + examples\sample\Exemplo.chris
npx chriscut serve examples\sample\Exemplo.chris --open   # abre o editor no navegador
npx chriscut validate examples\sample\Exemplo.chris
npx chriscut render examples\sample\Exemplo.chris --draft   # rascunho ~480p (a partir dos proxies), segundos
npx chriscut render examples\sample\Exemplo.chris           # final 1080x1920
```

O resultado fica em `examples\sample\out\`.

## Fluxo com seus arquivos

```powershell
mkdir C:\edicoes\video1; cd C:\edicoes\video1
chriscut init video1.chris --aspect 9:16
chriscut import video1.chris D:\brutos\entrevista.mp4 D:\brutos\broll.mp4 .\logo.png .\transicao.mp4
chriscut srt video1.chris .\legenda.srt
# edite video1.chris (é um JSON; ou deixe um agente editar) adicionando os clipes
chriscut serve video1.chris --open   # editor no navegador (os proxies são gerados em segundo plano)
chriscut render video1.chris --draft
chriscut render video1.chris
```

Nos comandos, `<projeto.chris>` também pode ser a pasta do projeto ou um `project.json` antigo. `init` com uma pasta (ou um nome sem extensão) cria `<nome>.chris` dentro dela.

```powershell
chriscut init C:\edicoes\video2   # cria C:\edicoes\video2\video2.chris
```

## Comandos

| Comando | O que faz |
|---|---|
| `init <projeto.chris \| pasta> [--aspect 9:16\|16:9] [--fps 30]` | Cria um projeto vazio com 3 trilhas |
| `import <projeto.chris> <arquivos...>` | Adiciona assets (o id vem do nome do arquivo) |
| `srt <projeto.chris> <arquivo.srt>` | Importa legendas |
| `validate <projeto.chris> [--json]` | Valida e mostra duração e avisos |
| `probe <arquivo>` | Informações de mídia (JSON) |
| `proxy <projeto.chris>` | Gera os proxies (720p por padrão) |
| `render <projeto.chris> [-o saida.mp4] [--draft] [--from s] [--to s] [--keep-temp] [--equilibrado] [--cpu]` | Renderiza (o projeto inteiro ou um trecho); `--equilibrado` usa metade dos núcleos com prioridade baixa, `--cpu` não usa a placa de vídeo |
| `snapshot <projeto.chris> <segundos> [-o quadro.png] [--draft]` | Imagem de um quadro do vídeo final |
| `plan <projeto.chris> [--draft]` | Mostra o comando ffmpeg e o grafo de filtros, sem renderizar |
| `serve <projeto.chris> [--port 4800] [--open] [--recursos pasta]` | Abre o editor: servidor local + interface em http://127.0.0.1:4800 |
| `setup [--port 4801] [--open]` | Configuração inicial no navegador: assistentes de IA, chaves, transcrição, desempenho e pastas |
| `schema [--out arquivo]` | JSON Schema do arquivo do projeto (`.chris`) |

## Usando o editor

Os atalhos seguem os do **Premiere Pro**. Aperte **?** (ou o botão ⌨ embaixo do preview) para abrir ou fechar a lista completa: uma categoria por vez, com busca (é só começar a digitar); no Mac ela mostra ⌘ ⌥ ⇧. No teclado ABNT2 sem a tecla **?**, AltGr+W também funciona. Os principais:

| Atalho | Ação |
|---|---|
| Espaço · J / K / L | Play/pausa · para trás / parar / para frente (aperte de novo para 2× e 4×) |
| ← / → (Shift: 5 quadros) · ↑ / ↓ | Quadro anterior/seguinte · ponto de edição anterior/seguinte |
| I / O · Ctrl + Shift + X | Marcar entrada/saída (o render pode usar só o trecho marcado) · limpar |
| V · C | Ferramenta de seleção · lâmina (clique no clipe para cortar ali) |
| Ctrl + K (Ctrl + Shift + K) | Cortar no cursor o clipe selecionado (todas as trilhas) |
| Ctrl + D | Dissolve de 1 s na entrada e na saída do clipe selecionado; sem seleção, no ponto de edição mais perto do cursor |
| Delete · Shift + Delete | Excluir · excluir fechando o buraco (ripple delete) |
| Q / W | Aparar o início / o fim do clipe até o cursor, fechando o buraco |
| Alt + ← / → | Mover o clipe 1 quadro (Alt + Shift: 5) |
| Alt + arrastar clipe | Duplicar arrastando a cópia |
| Ctrl + C / X / V · Ctrl + Shift + D | Copiar / recortar / colar no cursor · duplicar |
| Alt + K · [ / ] | Keyframe em todas as propriedades animadas · keyframe anterior/seguinte |
| S | Liga/desliga o ímã (segure Alt ao arrastar para soltar só naquele arraste) |
| = / − · \\ · Ctrl + roda · Shift + roda | Zoom da timeline · ajustar ao projeto · zoom com o mouse · rolar para os lados |
| Ctrl + Z / Ctrl + Shift + Z (Ctrl + Y) | Desfazer / refazer |
| Ctrl + S · Ctrl + M (Ctrl + Shift + M) | Salvar agora · janela Renderizar (rascunho rápido, direto) |
| Ctrl + . | Ir para o chat com o Claude |
| Esc | Volta para a seleção / tira a seleção / cancela |

**Editando:**
- **Adicionar mídia:** "+ Importar…" na biblioteca (à esquerda) abre um navegador de arquivos do seu computador; o projeto passa a apontar para o arquivo onde ele está, sem copiar. Arrastar arquivos do Explorer para a biblioteca envia uma cópia para a pasta `media/` do projeto. Depois arraste o item da biblioteca para a timeline (ou use o **＋**, que insere no cursor numa trilha nova).
- **Timeline:** a trilha de cima fica por cima no vídeo. Arraste o meio do clipe para mover (inclusive para outra trilha) e as bordas para aparar. Passe o mouse no nome da trilha para ver os botões (ocultar, silenciar, travar, subir/descer, excluir).
- **Trilha ativa:** a trilha do clipe selecionado (ou a última em que você clicou no nome) fica destacada, com uma faixa azul à esquerda e o fundo um pouco mais claro: é a camada em que você está trabalhando.
- **Renomear trilha:** duplo clique no nome da trilha abre a edição ali mesmo; Enter (ou clicar fora) salva, Esc cancela. O nome fica no `project.json` e Ctrl+Z desfaz.
- **Barra de zoom (como no Premiere):** embaixo da timeline, a barra mostra o trecho visível. Arraste o meio para rolar; arraste as bolinhas das pontas para dar zoom (a outra ponta fica parada); duplo clique na barra ajusta ao projeto. =, −, \\ e Ctrl+roda mexem na mesma barra.
- **Painéis laterais:** o **«** no canto do painel da esquerda (Mídia/Recursos/Músicas) e o **»** no do inspetor recolhem o painel numa faixa fina na borda da janela; clique na faixa para abrir de novo. O preview e a timeline ocupam o espaço livre, e a escolha fica guardada neste computador.
- **Preview:** clique num clipe para selecionar; arraste para mover, use os cantos para zoom e a alça redonda de cima para girar (Shift gira de 15 em 15°). Perto do centro, o clipe encaixa nas guias. A moldura e as alças aparecem mesmo quando o clipe passa da borda do quadro (por cima da área cinza em volta), e continuam funcionando ali; a imagem em si continua cortada no quadro.
- **Chroma key:** selecione o clipe e, no inspetor, clique numa das amostras (verde, azul, magenta), na amostra colorida para escolher qualquer cor (o código `#RRGGBB` aparece ao lado e pode ser digitado), ou use o **conta-gotas** ao lado das amostras e clique no fundo no preview.
- **Legendas:** duplo clique na legenda do preview para editar o texto (Enter confirma, Shift+Enter quebra linha). Arrastar a legenda muda a posição de todas; no inspetor dá para dar a uma legenda uma posição própria. Clique em "Legendas" na timeline para o estilo (fonte, tamanho, cores, contorno, fundo).
- **Inspetor:** como no Premiere, os números (azuis) mudam **arrastando para os lados** (Shift: 10×); clique para digitar, ↑/↓ para passo a passo. Tempo do clipe numa linha só (Início, Entrada, Duração); em **Movimento**, Posição (X e Y juntos), Zoom, Rotação e Opacidade; as explicações ficam no ⓘ de cada seção.
- **Keyframes:** no inspetor, o ⏱ ao lado de Posição, Zoom, Rotação, Opacidade ou Volume liga a animação daquela propriedade (a posição tem um keyframe só para X e Y). A partir daí, mudar o valor (no inspetor ou arrastando no preview) grava um keyframe no cursor. ◆ adiciona/remove o keyframe no cursor, ◀ ▶ pulam entre eles, e "Até o próximo ◆" escolhe a suavização. Os keyframes do clipe selecionado aparecem como losangos amarelos na timeline (clique para ir até ele).
- **Transições:** arraste o **⧖ Dissolve** (na barra da timeline ou na seção Transições do inspetor) até um clipe: a metade esquerda acende para o **início**, a direita para o **fim**, com a prévia do dissolve de 1 s na borda; solte para aplicar (Esc cancela, Ctrl+Z desfaz). Solto **no corte entre dois clipes encostados**, vira fusão (cross dissolve); numa ponta livre, o clipe aparece/some do transparente, e continua assim mesmo que depois você encoste outro clipe ali (para virar fusão, aplique o dissolve de novo no corte). Ctrl+D (ou clicar no ⧖ Dissolve) põe o dissolve na entrada **e** na saída do clipe selecionado; sem seleção, no ponto de edição mais perto do cursor. Também dá para usar "+ Dissolve" na seção Transições do inspetor. A transição aparece como uma caixa sobre o corte; arraste as bordas dela para mudar a duração, clique para selecionar e Delete para remover.
- **Som:** a forma de onda cresce com a altura das trilhas (botão na barra da timeline ou **Alt + roda**: três alturas). A linha sobre a onda mostra o volume; as **bolinhas nos cantos de cima** do clipe arrastam o **fade in** e o **fade out** do som, independentes do dissolve (os dois convivem, cada um com a sua duração). O **alto-falante** à direita do clipe liga/desliga o som. No inspetor, **Áudio** tem o volume do clipe inteiro (com ⏱ para keyframes de volume), os fades e "Sem som".
- **Botão direito** num clipe ou legenda: Editar transcrição, Desvincular legenda, Silenciar, Dividir, Duplicar, Excluir.
- Tudo é salvo sozinho no arquivo do projeto (`.chris`) (o indicador ao lado de desfazer/refazer mostra "Salvo").

### Recursos e músicas

A coluna da esquerda tem três abas: **Mídia** (os arquivos do projeto), **Recursos** e **Músicas**.

![Aba Recursos](docs/recursos.png)

**Recursos** é uma pasta sua, a mesma para todos os projetos: por padrão `Documentos\ChrisCut\Recursos` (mude com `serve --recursos D:\minha-pasta` ou com a variável `CHRISCUT_RECURSOS`). Ela tem quatro subpastas, e você pode pôr arquivos nelas pelo Explorer, pelo "+ Adicionar…" de cada categoria, arrastando arquivos para a categoria, ou pela ☆ de um item da aba Mídia. O botão **Usar** já coloca cada tipo no lugar certo (também dá para arrastar para a timeline):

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

### Sequências: editar uma animação por dentro

Dê um **duplo clique** num bloco de animação HyperFrames na timeline (ou botão direito › **Abrir sequência**). A animação abre no lugar da timeline, como uma sequência aninhada do Premiere, com a trilha `Projeto › <nome>` no topo; **Esc** ou um clique em **Projeto** volta. As **legendas animadas** não abrem como sequência: o duplo clique nelas continua editando o texto.

- **Camadas:** uma por `data-track-index`, com cada elemento da animação como um bloco (texto, imagem, **áudio com a forma de onda**, vídeo, composição). Embaixo de cada elemento, as animações GSAP dele em barras, com losangos nos keyframes. O trecho que o clipe do projeto não mostra (antes da entrada e depois do fim) fica escurecido.
- **Editar:** arraste um bloco para mudar o início (ou para outra camada), as bordas para aparar, os losangos para mover keyframes (Delete remove o keyframe selecionado). No inspector, o elemento selecionado tem posição, zoom, rotação, opacidade e tamanho no instante do cursor (se a propriedade já é animada, vira keyframe; se não, muda o valor fixo), o relógio e o losango para keyframes, dissolve de entrada e saída, volume, fades e início da mídia do som, texto, e (sem nada selecionado) as variáveis da animação.
- **Preview ao vivo:** o preview mostra a própria animação rodando, sem render; play, J/K/L, setas, Home/End e o scrub na régua funcionam como na timeline. Enquanto você arrasta um número no inspector, o preview já mostra o resultado; o arquivo é gravado ao soltar.
- **Som:** o play da sequência toca os sons da animação (`<audio>` e `<video>` com som) no tempo da animação, com o volume e os fades do HTML. Mover, aparar, trocar o volume, os fades ou o início da mídia, ou pôr e tirar um som, vale na hora. O volume e o mudo do bloco no projeto não entram aqui (a sequência é a animação por dentro); enquanto ela está aberta, o som do projeto fica parado.
- **Tudo vai para o HTML** da animação, mexendo só no trecho necessário do código. Cada mudança entra no mesmo **Ctrl+Z** do projeto. Se o arquivo foi alterado por outro programa (o Claude, um editor de código), o editor recarrega a sequência e avisa, em vez de sobrescrever.
- **Somente leitura:** o que o editor não sabe editar com segurança (animações geradas em laço ou calculadas pelo código, CSS) aparece com um **cadeado**: peça ao Claude ou edite o código.
- **Variáveis (textos por clipe):** no texto de um elemento, digite `$nome` (ou clique em **Tornar variável**): o texto vira a variável `nome`, com o texto que estava lá como padrão, e ganha o selo `$nome` nas camadas. **Remover variável** volta ao texto fixo. De volta ao projeto, selecione um clipe da animação: o inspetor mostra **Textos / Variáveis**, um campo por variável (o padrão aparece apagado; ↻ volta ao padrão). O preview mostra o texto enquanto você digita, cada clipe com o seu (duas tarjas iguais com nomes diferentes), e a exportação renderiza cada um com os seus valores. O Claude também cria variáveis e preenche os valores dos clipes.
- **Mesma animação em vários lugares:** a mudança vale para todos os clipes que usam aquela pasta; a barra amarela mostra quantos são e o botão **Separar este clipe** copia a pasta (`tarja` → `tarja-2`) só para o clipe aberto (também se desfaz com Ctrl+Z).
- **Código:** o botão **Código** da barra da sequência (ou a tecla **E**) abre um editor de código ao lado do preview, com os arquivos de texto da pasta da animação em abas (o `index.html` primeiro; também `.css`, `.js`, `.json`, `.svg`, `.md`). Tem cores por linguagem (inclusive o CSS e o JS dentro do HTML), números de linha, destaque do par de parênteses/tags, **Ctrl+F** para procurar e substituir, Ctrl+Z/Ctrl+Shift+Z da digitação e recuo automático. A bolinha amarela marca o que não foi salvo; **Ctrl+S** (ou **Salvar**) grava. Salvar o HTML principal entra no Ctrl+Z do projeto e o preview mostra na hora; salvar outro arquivo (um `.css`, por exemplo) recarrega o preview. Se o Claude ou o inspector mudarem o arquivo, o editor acompanha (mantendo o cursor) quando você não tem alterações pendentes; se tiver, ele avisa e deixa você escolher entre recarregar ou manter as suas (e, ao salvar por cima de uma versão nova, pergunta antes de sobrescrever). A borda esquerda do painel muda a largura.
- Ainda não: "Ver no contexto" (o quadro do projeto por baixo), entrar numa composição aninhada e o som de composições aninhadas na sequência.

### Chat com o assistente de IA

O botão **💬** (ou Ctrl + .) abre o chat à direita. Por trás dele roda um assistente no seu computador — o **Claude Code** ou, se preferir, o **ChatGPT (Codex)**, o **Gemini** ou o **OpenCode** — e ele não só responde, ele age. Peça em português: "põe um dissolve de meio segundo em todos os cortes", "cria uma tarja com meu nome aparecendo aqui por 4 segundos", "baixa uma animação de contagem regressiva e coloca no começo", "deixa as legendas animadas". Ele altera o arquivo do projeto, cria e renderiza animações HyperFrames, baixa arquivos, roda comandos, tira screenshots para conferir o resultado e começa renders. Cada mudança no projeto aparece na hora na timeline e se desfaz com Ctrl+Z.

- **Contexto em toda mensagem:** o tempo exato do cursor (ex.: `00:12.400`, quadro 372) e tudo o que está na tela nesse instante (clipes de cima para baixo, com posição, zoom, opacidade e chroma; a legenda; o áudio), mais a seleção e o trecho marcado (I/O). "Aqui", "agora" e "esse clipe" funcionam.
- **Screenshot quando ele achar preciso:** por tempo ("em 12 s"), por número do quadro ("quadro 372"), por frase falada ("onde ela diz *nossa região*") ou na posição atual do cursor; no app, também da janela do editor.
- **Autonomia com freio:** ele trabalha sozinho dentro da pasta do projeto, da pasta de recursos e das memórias. Antes de **apagar arquivos** ou **mexer fora dessas pastas**, aparece um pedido no chat com **Permitir** e **Negar**.
- **Animações HyperFrames:** ele cria (ou baixa do catálogo do HyperFrames) a animação em `animacoes/<nome>/` dentro do projeto e coloca na timeline como um bloco roxo (✦), igual a um vídeo com fundo transparente. A animação aparece **ao vivo** no preview na hora, sem esperar render, e qualquer mudança nos arquivos dela aparece em menos de um segundo. O vídeo usado na exportação é renderizado só quando o editor fica parado por alguns segundos (um por vez; qualquer clique, tecla, edição ou a reprodução interrompe, e ele recomeça quando você para); quando ele fica pronto, o preview passa a tocar o vídeo, que é mais leve. Se ainda faltar algum vídeo na hora de exportar, a exportação renderiza antes de começar. Você também pode importar uma animação pela biblioteca (escolha o `index.html`). Na primeira vez, o HyperFrames baixa o Chrome que usa para renderizar.
- **Som nas animações:** a animação pode ter som (efeitos, música): os `<audio>` e os `<video>` com som dentro da composição tocam no preview e entram na exportação, no tempo certo, mesmo depois de mover ou aparar o bloco. O volume, os keyframes de volume, os fades e o mudo do bloco valem por cima do volume e dos fades definidos no HTML, e a forma de onda aparece no bloco. Peça ao Claude ("põe um whoosh quando o título entra"): ele coloca o arquivo na pasta da animação.
- **Memórias:** o Claude tem uma memória **permanente** (vale para todos os projetos: preferências de estilo, cores, jeito de editar) e uma **do projeto** (`memoria.md` ao lado do arquivo do projeto). Ele anota sozinho o que aprende; você lê, edita ou limpa as duas em **⚙ Configurações → Memórias do Claude**.
- **Qual assistente:** o seletor embaixo da caixa de texto troca de assistente (só aparecem os prontos; "Configurar assistentes…" abre as Configurações). Cada um é o programa oficial do fornecedor, baixado pelo ChrisCut na versão testada ou encontrado no computador: o Claude Code pelo Agent SDK, os outros pelo protocolo [ACP](https://agentclientprotocol.com) (Codex pelo `codex-acp`, `gemini --acp`, `opencode acp`). Todos usam as mesmas ferramentas do editor (servidas por MCP) e os mesmos freios. Ao trocar no meio da conversa, o novo assistente recebe as últimas mensagens; cada um guarda a sua sessão.
- **Contas dos outros:** ChatGPT (conta do ChatGPT ou chave `OPENAI_API_KEY`), Gemini (conta Google ou chave `GEMINI_API_KEY`), OpenCode (funciona sem conta, com os modelos gratuitos, e usa as chaves salvas dos outros). O login abre o navegador; as chaves ficam só no seu computador. Chaves em variáveis de ambiente e logins já feitos nos programas são encontrados sozinhos.
- **Conta do Claude:** o normal é entrar com a sua **conta Claude** (assinatura Pro ou Max): **⚙ Configurações → Assistentes de IA → Claude → Entrar com a conta Claude** abre o navegador; se a página mostrar um código, cole-o no campo que aparece. Também dá para usar uma **chave da API** (cobrada por uso no Claude Console): clique em **Usar uma chave da API** e cole a chave (se ela já estiver na variável `ANTHROPIC_API_KEY`, o botão **Usar essa chave** a guarda no app). A chave fica só no seu computador (no app, criptografada pelo Windows ou pelo Chaves do macOS); nunca a cole no chat.
- **Créditos:** cada mensagem consome créditos da conta do fornecedor do assistente (da API ou do limite do seu plano); os modelos gratuitos do OpenCode não custam nada.
- **Anexos:** o clipe 📎 (ou arrastar/colar no chat) anexa arquivos à mensagem; eles são copiados para `anexos/` na pasta do projeto e o Claude os lê de lá.
- **Modelo** e **esforço** ficam discretos embaixo da caixa de texto (os modelos são os que o assistente escolhido oferece; o esforço é só do Claude). No Claude, modelo: Sonnet 5.5 (padrão), Opus 5.5, Haiku 5.5 (o mais rápido) ou Fable 5.2 (o mais capaz). **Esforço:** de Baixo a Máximo: quanto ele pensa antes de agir. O padrão é Sonnet com esforço Médio, e muda nas Configurações; o seletor do chat muda só a conversa atual.
- Os seus ajustes e skills do Claude Code (pasta `~/.claude`) também valem aqui.
- A conversa fica salva na pasta do projeto (`.chris-cache/chats/`) e continua a mesma sessão do assistente; "Nova conversa" começa outra e guarda a atual no **histórico** (botão do relógio no topo do chat). No histórico: as conversas deste projeto ou de **todos os projetos**; clicar abre a conversa (uma de outro projeto é trazida para o projeto aberto); **Continuar com…** começa uma conversa nova com outro assistente (ou o mesmo), que recebe um resumo da anterior: o pedido inicial, o que já foi feito no editor e as últimas falas.

### Legendas animadas

As legendas que vêm da **transcrição** (com o tempo de cada palavra) são animadas. A animação se escolhe na tela da transcrição, na aba **Legenda**, com uma prévia de cada uma:

| Animação | O que faz |
|---|---|
| **Destaque** (padrão, o antigo "UFCAT") | as palavras entram uma a uma quando são ditas; a falada fica na cor de destaque |
| **Surgir** | cada palavra sobe e aparece quando é dita |
| **Máquina de escrever** | as letras aparecem no ritmo da fala |
| **Negrito na fala** | a frase aparece apagada e a palavra falada fica em negrito, colorida |
| **Karaokê** | a frase vai acendendo conforme é dita |
| **Caixa na palavra** | uma caixa colorida acompanha a palavra falada |
| **Palavra em foco** | a palavra falada cresce e muda de cor |

Cada uma tem os seus parâmetros (cor de destaque, cor da caixa, quanto as outras palavras apagam, tamanho da palavra em foco), além de fonte, tamanho, cor e palavras por frase. O preview (inclusive a prévia da tela de transcrição), o Rascunho e o Render mostram a mesma animação: o preview roda a própria composição da exportação. Legendas digitadas à mão (sem tempo por palavra) ficam paradas. O estilo padrão é Work Sans branco com contorno cinza noite e destaque laranja `#FC831E`, acima da interface do Instagram; as frases sobem quando uma tarja de nome está na tela. No inspetor de legendas ficam o estilo (animação e **Estilo padrão**), **Texto** (fonte, tamanho, cores, contorno, alinhamento), **Posicionamento** (X e Y numa linha, arrastáveis como no Premiere, e a largura máxima: valem para todas as legendas) e **Caixa atrás do texto**. A fonte pode ser qualquer fonte instalada no computador (a lista vem do sistema; Work Sans vem com o app); a fonte das legendas de projetos novos fica em **Configurações › Geral**.

Arraste a legenda no preview para mudar a posição (de todas, ou só desta se ela tiver posição própria) e dê **duplo clique** para trocar o texto (Enter salva, Esc cancela).

**Legenda vinculada ao vídeo:** as legendas da transcrição ficam presas ao pedaço de vídeo de onde veio a fala (ícone 🔗 no clipe). Mover, cortar ou apagar o clipe faz o mesmo com as legendas, e arrastar a legenda move o clipe. **Botão direito → Desvincular** solta os dois (a animação pode sair do tempo da fala; decisão sua).

### Transcrição e cortes automáticos

Na biblioteca, o botão **📝** de um vídeo (ou áudio) transcreve com a **ElevenLabs** e manda o Claude ler a fala. Abre a tela **Transcrição**, como um diff:

- **À esquerda, "O que foi dito"**: tudo, exatamente como foi falado, com hesitações ("é…", "né"), frases repetidas, sons ("(risos)", tosse) e pausas ("⏸ 3,2 s"). O que o Claude sugere cortar aparece **tachado**, com o motivo (erro, repetição, hesitação, som, pausa, fora de contexto). Clique num corte para ligar ou desligar; sugestões em dúvida vêm desligadas (sublinhado tracejado). Arraste sobre as palavras (ou Shift + clique) e aperte **X** para cortar um trecho você mesmo.
- **À direita, "Texto final"**: o texto "bonito", com pontuação, só com o que fica. Muda na hora conforme os cortes.
- **Prévia** no formato do projeto, com a legenda animada por cima, para conferir o tempo antes de inserir. As abas ao lado separam **Cortes** (pausas e seleção), **Legenda** (animação, fonte e parâmetros) e **Claude** (resumo e pedido de ajuste).
- **Cortar pausas maiores que _N_ s**: corta silêncios longos entre uma frase e outra (padrão 5 s; 1, 2, 3, 10 s ou o valor que quiser; desmarque para desativar).
- Clique numa palavra para ouvir dali; **▶ Ouvir resultado** toca só o que fica.
- **Reanalisar com o Claude** (com instruções, ex.: "seja mais agressivo nas hesitações") e **Transcrever de novo**.
- **Aprovar e inserir na timeline**: o vídeo entra no cursor já cortado, um clipe por trecho. Com **Gerar legenda com o texto final** marcado (o padrão), a legenda vai junto, na faixa de legendas do topo, com o tempo de cada palavra (a legenda animada acompanha a fala). Ctrl+Z desfaz tudo de uma vez.
- **Editar transcrição** (botão direito no clipe na timeline): volta para esta tela com as escolhas de antes; **Atualizar na timeline** troca o vídeo e as legendas vinculadas no mesmo lugar, empurrando o que vem depois se ficar mais longo.

O Claude do chat também sabe usar isso ("transcreve o bruto e me sugere os cortes"), mas sempre pede a sua aprovação antes de inserir. As transcrições ficam em `.chris-cache/transcricoes/` na pasta do projeto; transcrever o mesmo arquivo de novo não gasta créditos, a menos que você peça.

**Chaves da ElevenLabs:** em **⚙ Configurações → Transcrição (ElevenLabs)**, adicione uma ou mais chaves (crie em elevenlabs.io → API Keys). Elas são tentadas em ordem: se uma ficar sem crédito, for recusada ou atingir o limite, o app passa para a próxima e marca o erro na lista. **Testar** mostra os créditos restantes. As chaves ficam só no seu computador (criptografadas no app) e nunca voltam para a tela.

### Exportar projeto

O botão **📦 Exportar projeto** no topo (ou **Arquivo → Exportar projeto…** no app) cria uma pasta (ou um `.zip`, veja abaixo), por padrão `<nome do projeto> - exportado` ao lado da pasta do projeto, com um arquivo de projeto novo, `<nome do projeto>.chris` (caminhos relativos, abre no Windows e no Mac) e tudo o que a edição usa. O projeto aberto não é alterado.

- **O que levar**: cada grupo mostra quantos arquivos e o tamanho; a caixa **O que levar** marca ou desmarca todos de uma vez. Grupos: vídeos, áudios/músicas, imagens, animações HyperFrames (a pasta inteira de cada uma), legendas (um `.srt` gerado das legendas do projeto, em `legendas/`), fontes do projeto, vídeos exportados (de `out/` para `renders/`; com mais de um, dá para escolher cada arquivo, e o mais recente vem marcado), transcrições e a memória do projeto (`memoria.md`). Os grupos vazios aparecem numa linha só. Um grupo usado na timeline que fica de fora continua apontando para o arquivo original neste computador (a tela avisa).
- **Exportar como .zip** (embaixo, ao lado do botão Exportar; desmarcado por padrão): em vez da pasta, sai um único `<nome>.zip` no destino, com a pasta dentro. O campo vira **Nome do arquivo** e o total avisa que tudo vai em um .zip. Os arquivos são montados numa pasta temporária oculta ao lado (no mesmo disco), que é apagada no fim, também se der erro ou a exportação for cancelada: no destino fica só o `.zip`. Se já existir um com o mesmo nome, o novo vira `<nome> (2).zip`, como acontece com as pastas.
- No fim, **Mostrar na pasta** (no app) mostra a pasta exportada ou o `.zip`; no navegador, aparece o caminho para copiar.
- **Mais opções**: por padrão os vídeos e áudios vão **inteiros**. Dá para levar **só o trecho usado** de cada um (somando as sobras dos dissolves e uma margem, 1 s por padrão), recodificado em alta qualidade (H.264 CRF 16, AAC 256k, mesma resolução, quadros e cores); os clipes passam a apontar para os trechos, com a edição idêntica. E dá para incluir as mídias da biblioteca que não estão na timeline.

### Google Drive

O app conversa direto com o Google Drive (sua conta Google, sem precisar do app do Drive instalado):

- **Conectar**: em **⚙ Configurações → Google Drive**, clique em **Conectar com o Google**. A página de login do Google abre no navegador; depois de autorizar, volte ao app: aparece "Conectado como <seu e-mail>". **Desconectar** revoga o acesso no Google e apaga o token deste computador. O token fica só no seu computador (criptografado no app) e nunca volta para a tela.
- **Exportar para o Drive**: na tela **📦 Exportar projeto**, troque o **Destino** de "Este computador" para **Google Drive**. Por padrão vai para a pasta **ChrisCut** que o app cria no seu Meu Drive; **Escolher…** navega pelas subpastas dela (com **Nova pasta**) ou abre **Outra pasta do Google Drive…** (a janela de escolha do próprio Google, o *Google Picker*). O projeto é exportado numa pasta temporária e enviado (a pasta inteira, ou só o `.zip` se a caixa do .zip estiver marcada) para uma pasta nova dentro da escolhida; a cópia local é apagada no fim. O envio é retomável: se a conexão cair, continua de onde parou.
- **Abrir do Drive**: botão **☁** no topo, **Arquivo → Importar projeto do Google Drive…** ou **Abrir do Google Drive…** na tela inicial do app. A lista mostra os projetos que o app enviou (pastas com `.chris` ou `project.json`, e `.zip`). Para outro projeto, **Escolher no Google Drive…** abre o Picker: escolha o **.zip** do projeto (o jeito mais fácil) ou a pasta. O projeto é baixado inteiro (mídias, animações, legendas, renders…) para `Documentos/ChrisCut/Google Drive/<nome>` (dá para mudar; se já existir, vira "<nome> (2)") e abre. Arquivos do Google Docs/Planilhas/Apresentações dentro da pasta são pulados com um aviso.

**Por que o app só vê alguns arquivos:** ele usa a permissão mais restrita do Drive (`drive.file`): enxerga apenas o que ele mesmo criou e o que você escolher no Picker. Isso dispensa a auditoria de segurança do Google e qualquer conta pode conectar. Uma pasta enviada à mão pelo site do Drive pode aparecer vazia para o app mesmo escolhida no Picker: nesse caso envie o projeto como `.zip` e escolha o `.zip`.

#### Criar o cliente OAuth no Google Cloud (uma vez)

1. Em [console.cloud.google.com](https://console.cloud.google.com/), crie um projeto (ex.: "ChrisCut").
2. **APIs e serviços → Biblioteca**: ative a **Google Drive API** e a **Google Picker API**.
3. **Tela de permissão OAuth** (Google Auth Platform → Branding/Público): tipo **Externo**, nome do app, e-mail de suporte; em **Acesso a dados**, adicione os escopos `.../auth/drive.file`, `openid` e `.../auth/userinfo.email` (todos não sensíveis). Em **Público**, clique em **Publicar app** (status **Em produção**). Sem publicar, o app fica em modo "Teste": só os usuários de teste cadastrados (até 100) conseguem entrar e o login expira a cada 7 dias (o app avisa e pede para conectar de novo).
4. **Credenciais → Criar credenciais → ID do cliente OAuth → App para computador**: guarde o **ID do cliente** e o **segredo do cliente**. (Para apps de computador o Google não considera o segredo confidencial, mas não o coloque no código.)
5. **Credenciais → Criar credenciais → Chave de API**: restrinja a chave à **Google Picker API** (sem restrição de site: o Picker roda numa página local `http://127.0.0.1`).
6. O **número do projeto** está em **Configurações do projeto** (ou no painel inicial): só dígitos.

Onde colocar:

- **No app**: ⚙ Configurações → Google Drive → **ID do cliente OAuth**, **Segredo do cliente**, **Chave do Google Picker** e **Número do projeto** → Salvar.
- **Nos instaladores** (para todo mundo já receber configurado): no GitHub, **Settings → Secrets and variables → Actions**, crie os segredos `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_PICKER_API_KEY` e `GOOGLE_CLOUD_PROJECT_NUMBER`. O build grava `dist/google-oauth.json` com eles (`scripts/google-oauth-config.mjs`); sem os segredos o build funciona igual e o usuário preenche nas Configurações. As mesmas variáveis de ambiente também valem ao rodar o servidor (`npm run dev -- serve`). O que for preenchido nas Configurações tem prioridade.

### Configurações (⚙)

O botão ⚙ no topo (ou **Arquivo → Configurações** no app) guarda preferências que valem para todos os projetos:

- **Idioma** (em Geral): inglês (EUA), português (Brasil), espanhol ou chinês simplificado; **Automático** segue o idioma do sistema (sem um deles, inglês). Também dá para escolher na primeira tela da configuração inicial. O assistente responde no idioma da interface, a menos que você escreva em outro.
- **Assistentes de IA**: para cada um (Claude, ChatGPT, Gemini, OpenCode), se está instalado (e onde), baixar ou remover, entrar com a conta ou usar uma chave da API (as chaves nunca voltam para a tela), e qual é o padrão do chat. No Claude, também se ele entra com a conta ou com a chave.
- **Transcrição (ElevenLabs)**: a lista de chaves, em ordem (adicionar, remover, reordenar, testar).
- **Google Drive**: o cliente OAuth, a chave do Google Picker, conectar e desconectar (veja [Google Drive](#google-drive)).
- **Memórias do Claude**: a permanente e a do projeto, para ler, editar ou limpar.
- **Modelo padrão** e **esforço padrão** do chat.
- **Pasta de recursos** (transições, logos, vinhetas, músicas).
- **Qualidade do preview**: 480p, 720p ou 1080p. Os proxies são refeitos no novo tamanho.

Ficam em `%APPDATA%\ChrisCut\settings.json` (no Mac, `~/Library/Application Support/ChrisCut/`); a chave fica num arquivo separado ao lado (no app, criptografada pelo Windows ou pelo Chaves do macOS), e a memória permanente em `memoria.md`, na mesma pasta.

### Sobre o ChrisCut

O botão ⓘ no topo (ou **Ajuda → Sobre o ChrisCut** no Windows, **ChrisCut → Sobre o ChrisCut** no Mac, ou o link no rodapé das Configurações) mostra a versão, o autor (Christiano Guedes), o [repositório](https://github.com/christianoguedes/chris-editor-2000) e as **licenças de código aberto** de tudo que vem com o app: Electron/Chromium, ffmpeg (builds GPL), HyperFrames, GSAP, a fonte Work Sans e cada pacote npm de produção, com busca. Os textos completos das licenças podem ser abertos ou baixados (`THIRD-PARTY-NOTICES.txt`).

A lista não é escrita à mão: `scripts/licenses.mjs` (rodado pelo `npm run build`, ou sozinho com `npm run licenses`) lê o `package-lock.json` e o `node_modules` e grava `dist/licenses.json` e `dist/THIRD-PARTY-NOTICES.txt`, que vão no instalador. Rode depois do `npm run ffmpeg:win`/`ffmpeg:mac` para incluir a versão e a licença do ffmpeg baixado.

### App para desenvolvimento

```powershell
npm run app          # compila e abre o app Electron a partir do código
npm run ffmpeg:win   # baixa o ffmpeg para vendor\ffmpeg (usado pelo instalador)
npm run dist:win     # gera release\ChrisCut-<versão>-setup.exe
npm run ffmpeg:mac   # (no Mac) baixa o ffmpeg estático arm64 para vendor/ffmpeg (usado pelo app)
npm run dist:mac     # (no Mac) gera release/ChrisCut-<versão>-mac-arm64.dmg (assinatura ad-hoc, sem notarização)
```

Ícones: `build/icon.png` é o do app e `build/file-icon.png` é o **ícone de documento** dos arquivos `.chris` (quadrado, 512 ou 1024 px). Os formatos que o Windows e o Mac pedem (`build/file-icon.ico` e `build/file-icon.icns`) são gerados dele a cada build, por `scripts/file-icons.cjs` (hook `beforePack`); para trocar o ícone de documento, troque só o PNG. A associação da extensão no Windows fica em `build/installer.nsh`; no Mac, em `mac.fileAssociations` e `mac.extendInfo` do `package.json`.

O workflow `.github/workflows/installers.yml` faz o mesmo no GitHub Actions para cada versão. Para testar o build sem criar versão, rode-o à mão (aba **Actions → Instaladores → Run workflow**): ele gera o `.exe` e o `.dmg` como artefatos do run, sem publicar Release.

### Versões

- Cada commit na `main` (e cada pull request) só roda os testes.
- Uma versão sai de uma **branch `release_…` criada a partir da `main`** ([versionamento semântico](https://semver.org/lang/pt-BR/): X muda o que é incompatível, Y traz novidades, Z só corrige):

  ```bash
  git fetch origin && git push origin origin/main:refs/heads/release_0.5.0   # ou release_patch / release_minor / release_major
  ```

- A pipeline (`.github/workflows/release.yml`) faz o resto, sem ninguém criar tag à mão:
  1. confere que todo commit da branch já está na `main` (nada de outro lugar) e que a versão é maior que a do `package.json` e ainda não tem tag;
  2. roda os testes e gera o `.exe` (Windows) e o `.dmg` (Mac Apple Silicon) já com a versão nova;
  3. só se tudo passar: faz o commit "Versão X.Y.Z" (`npm version`: `package.json` e `package-lock.json`), leva-o para a `main`, cria a tag `vX.Y.Z`, publica a Release com os dois instaladores e os títulos dos commits desde a versão anterior, e apaga a branch.
- Se algo falhar, nada é publicado: corrija na `main` e envie a branch de novo.

## Documentação

- [Formato do projeto](docs/FORMATO-DO-PROJETO.md): manual do arquivo do projeto (`.chris`, JSON), para pessoas e agentes.
- [Arquitetura](docs/ARQUITETURA.md): módulos, decisões e roteiro das fases.
- [JSON Schema](schema/project.schema.json): para validar em editores e agentes. No VS Code, associe os `.chris` a JSON e ao schema (`"files.associations": {"*.chris": "json"}` e `"json.schemas": [{"fileMatch": ["*.chris"], "url": "./schema/project.schema.json"}]`); o campo `$schema` dos projetos novos já aponta para ele.

## Desenvolvimento

```bash
npx playwright install chromium   # uma vez, para os testes do preview
npm test          # testes: renders reais, preview no Chrome headless comparado com o render e edição pela interface
npm run typecheck
npm run build     # compila a CLI/servidor e a interface (dist/web)
npm run web:dev   # interface com recarga automática (junto com: npm run dev -- serve <projeto.chris>)
```
