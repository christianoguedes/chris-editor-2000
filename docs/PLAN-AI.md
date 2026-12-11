# Plano: a IA do ChrisCut com vários fornecedores

Estado (dez/2026): **fases 0, 2, 3, 4, parte da 5 e o OpenCode da 6 feitos.** O chat usa Codex, Gemini e OpenCode pelos CLIs oficiais via ACP (`src/server/acp.ts`, `chat-acp.ts`), com as ferramentas do editor por MCP/HTTP; o Claude segue no Agent SDK. Nenhum CLI vai no instalador: detectados ou baixados com sha512 (`src/server/agents.ts`). Troca de assistente com passagem das últimas mensagens; configuração inicial guiada (`web/onboarding.html`). Falta: lista de sessões (fase 1), a interface `AgentBackend` (o Claude ainda é um caminho próprio em `chat.ts`) e a bateria de avaliação (fase 7). Detalhes em `docs/ARCHITECTURE.md` › Outros assistentes.

## 1. Onde estamos

- O chat roda o **Claude Code** pelo Agent SDK (`src/server/chat.ts`). O binário do CLI vem dentro do pacote do SDK (um por plataforma), então o usuário não instala nada.
- O Claude Code já é um harness local de verdade: lê e escreve arquivos, roda comandos, busca na web, e usa as ferramentas do editor por MCP. Essas ferramentas rodam dentro do processo, com `createSdkMcpServer`.
- Freio: apagar arquivos ou mexer fora do projeto pede OK no painel (`canUseTool`).
- Login pela assinatura do usuário (`claude auth login`) ou pela chave da API.
- Uma conversa por projeto (`.chris-cache/chat.json`, com o `sessionId` do CLI para retomar). Não há lista de sessões.

O que você pediu:

1. Um harness que execute coisas na máquina local, não só chamadas de API.
2. Conversar com Claude, ChatGPT e Gemini, e talvez outros.
3. Sessões: listar, trocar, e escolher o modelo de cada fornecedor.
4. Se possível, manter a conversa ao trocar de fornecedor, desde que isso não piore o harness.
5. Não inchar o instalador com todos os CLIs: detectar o que já existe ou baixar.
6. Algo como o Kimi CLI, que troca de modelo, desde que os testes provem que funciona tão bem quanto os CLIs dos próprios fornecedores.

## 2. A peça-chave: ACP (Agent Client Protocol)

O ACP é o protocolo que o Zed criou para um editor conversar com qualquer agente de código, como o LSP fez para linguagens:

- JSON-RPC pelo stdin/stdout de um processo local.
- Mensagens para abrir sessão (`session/new`, `session/load`), mandar mensagem (`session/prompt`) e receber o andamento (`session/update`): texto, raciocínio, chamadas de ferramenta, diffs e plano.
- O agente pede permissão ao editor (`session/request_permission`).
- O editor passa ao agente os servidores MCP que ele deve usar.

Agentes que falam ACP hoje (lista oficial em agentclientprotocol.com):

| Agente | Fornecedor / modelos | Como fala ACP | Login |
|---|---|---|---|
| Claude Code | Anthropic | adaptador do Zed sobre o Agent SDK (`claude-code-acp`) | assinatura Claude ou chave |
| Codex CLI | OpenAI | adaptador do Zed (`codex-acp`) | conta ChatGPT ou chave |
| Gemini CLI | Google | nativo (`gemini --acp`) | conta Google (cota gratuita) ou chave |
| Kimi CLI | Moonshot + outros (Anthropic, compatíveis com OpenAI) | nativo (`kimi acp`) | conta Kimi ou chaves |
| OpenCode | qualquer provedor (75+, via models.dev) | nativo | chaves (e alguns logins) |
| Goose, Qwen Code, Copilot CLI, Cursor, Junie… | vários | nativo ou adaptador | cada um o seu |

Em resumo: se o ChrisCut virar um **cliente ACP**, como o Zed e o JetBrains, cada CLI novo vira só uma linha de configuração, e o harness de cada um continua sendo o do próprio fornecedor. Isso responde aos itens 1, 2 e 6 sem a gente reescrever um agente.

## 3. Opções

### Opção A: um integrador por fornecedor (SDKs nativos)

Claude pelo Agent SDK (como hoje), Codex pelo `codex app-server` ou pelo SDK dele, e Gemini pelo `--output-format stream-json`.

- **A favor:**
  - Cada um no seu melhor: todos os recursos e eventos do SDK oficial.
  - Claude continua exatamente como está.
- **Contra:**
  - Três integrações diferentes (eventos, permissões, sessões e MCP), e cada fornecedor novo é outra integração.
  - O código de chat vira um emaranhado de casos especiais.

### Opção B: ChrisCut como cliente ACP (recomendada como espinha)

Uma única integração (`AcpBackend`) fala com qualquer agente ACP.

- **A favor:**
  - Uma integração para todos.
  - Padrão aberto, com o Zed, o JetBrains e o Google por trás.
  - Permissões, diffs, plano e chamadas de ferramenta já vêm num formato comum.
  - As ferramentas do editor viram um servidor MCP passado na abertura de cada sessão.
- **Contra:**
  - Os adaptadores do Claude e do Codex são de terceiros (Zed) e podem atrasar em relação ao CLI.
  - Partes do protocolo ainda são "instáveis" e variam por agente: escolha de modelo, listar e retomar sessões, modos.
  - Recursos exclusivos de um CLI (por exemplo, `effort` do Claude) só passam se o adaptador expuser.

### Opção C: um harness multimodelo pronto (Kimi CLI, OpenCode ou Goose)

Um único agente que troca de modelo por dentro.

- **A favor:**
  - Trocar de modelo no meio da conversa é nativo: a mesma sessão continua com outro fornecedor (item 4 de verdade).
  - Um só binário para todos os modelos.
- **Contra:**
  - **Qualidade:** cada modelo funciona melhor no harness que o próprio fornecedor afinou (prompts, ferramentas, formato de edição). Num harness genérico, GPT e Gemini costumam ficar abaixo do Codex e do Gemini CLI.
  - **Assinaturas:** quase sempre exige chave de API, ou seja, pagar por uso. A assinatura do Claude (Pro/Max) **não pode** ser usada fora do Claude Code pelos termos da Anthropic. A do ChatGPT funciona oficialmente no Codex.
  - **Dependências:** o Kimi CLI é Python (precisa de `uv`), mais pesado de distribuir que um binário.

### Opção D: um harness próprio (loop de agente + Vercel AI SDK ou similar)

- **A favor:**
  - Controle total, e conversa portátil entre fornecedores por construção.
- **Contra:**
  - É reescrever um Claude Code.
  - Meses para chegar perto da qualidade dos CLIs: edição de arquivos robusta, sandbox, compactação de contexto, prompts por modelo.
  - Manutenção eterna.
- **Recomendação:** não fazer.

### Recomendação: B + C por cima, mantendo o Claude nativo no começo

```
                 ┌────────────── ChrisCut (painel de chat, sessões) ──────────────┐
                 │  AgentBackend (interface única: abrir/retomar/mandar/cancelar) │
                 └───────┬───────────────────────────────┬───────────────────────┘
        ClaudeSdkBackend │ (o atual, Agent SDK)           │ AcpBackend (genérico)
                         │                                ├── codex-acp      → GPT
                         │                                ├── gemini --acp   → Gemini
                         │                                ├── claude-code-acp→ Claude (quando empatar com o nativo)
                         │                                └── opencode/kimi  → "multimodelo" (chaves de API)
                         └──────── MCP "editor" (servidor HTTP local com token) ───────┘
```

- **Claude continua no Agent SDK** enquanto ele for melhor que o adaptador ACP. Quando os testes (seção 8) mostrarem empate, ele pode migrar para o ACP e o código fica com um só caminho.
- **Codex e Gemini entram pelo ACP**, cada um no seu próprio harness, com o login do usuário (conta ChatGPT, conta Google).
- **Um agente multimodelo** (OpenCode ou Kimi) fica como opção "avançada" para quem tem chaves e quer trocar de modelo dentro da mesma sessão, ou usar DeepSeek, Qwen, Kimi, Grok, Mistral ou modelos locais (Ollama).

## 4. Sessões

O ChrisCut passa a ter o seu próprio índice de sessões, por projeto: `.chris-cache/sessoes/<id>.json`.

```jsonc
{
  "id": "s_…", "title": "Cortes da entrevista", "createdAt": …, "updatedAt": …,
  "agent": "codex",            // claude | codex | gemini | opencode | kimi | …
  "model": "gpt-5.x",          // o que o agente aceitar
  "native": { "sessionId": "…" }, // para retomar no próprio agente
  "items": [ … ]               // o que o painel mostra (como o chat.json de hoje)
}
```

- **Lista no painel:** título (gerado da primeira mensagem, editável), fornecedor, modelo, data, busca. Ações: abrir, renomear, apagar, duplicar.
- **Retomar:** no Claude pelo `resume` do SDK (como hoje); no ACP por `session/load` quando o agente oferecer. Se não oferecer, a sessão abre só para leitura, com "continuar numa sessão nova", que leva o resumo.
- **Escolher modelo:** cada agente informa os modelos dele (pelas opções de sessão do ACP, quando expostas, ou por uma lista nossa por agente) e a gente mostra agrupado por empresa: Anthropic › Opus / Sonnet / Haiku, OpenAI › …, Google › Gemini Pro / Flash.
- **Migração:** o `chat.json` atual vira a primeira sessão da lista.
- **Concorrência:** só uma sessão por vez edita o projeto. As outras podem ler; um aviso aparece se duas tentarem gravar.

## 5. Trocar de fornecedor no meio da conversa (item 4)

Uma sessão nativa não passa de um CLI para outro: cada um guarda o histórico no seu formato, com as chamadas de ferramenta e os resultados dele. Três níveis:

1. **Passagem de bastão (padrão):** "Continuar com o Gemini" abre uma sessão nova no outro agente com:
   - um resumo gerado pelo agente que está saindo ("o que foi pedido, o que foi feito, o que falta");
   - as últimas mensagens em texto;
   - o estado atual do projeto, que já vai em toda mensagem.

   O harness novo trabalha com força total: não perde nada, só não "lembra" dos detalhes das ferramentas antigas. A lista mostra as duas sessões ligadas ("continuação de…").
2. **Mesmo harness, outro modelo:** no OpenCode ou no Kimi, a troca de modelo é na própria sessão, sem perda. É aqui que o item 4 é atendido de verdade, ao custo do harness genérico.
3. **Reescrever o histórico de um formato no outro:** não fazer. É frágil (formatos internos que mudam a cada versão) e ganha pouco sobre o nível 1.

## 6. Binários: detectar ou baixar (item 5)

O instalador continua trazendo só o Claude Code (já vem no SDK). Para os outros:

- **Detectar:** procurar `codex`, `gemini`, `opencode`, `kimi` e os adaptadores no PATH e em lugares comuns (npm global, Homebrew, `~/.local/bin`, `%APPDATA%\npm`). Ler a versão (`--version`) e ver se está logado.
- **Baixar sob demanda:** botão "Instalar" na tela de IA das Configurações. Baixa para a pasta do app (`%APPDATA%\ChrisCut\agentes\<nome>\<versão>`, ou `~/Library/Application Support/ChrisCut/agentes` no Mac), sem mexer no sistema e sem precisar de Node instalado:
  - **Codex:** binário nativo (Rust) por plataforma, do pacote npm ou da release do GitHub.
  - **Gemini CLI, `codex-acp`, `claude-code-acp`:** pacotes Node, executados com o próprio Electron como Node (`ELECTRON_RUN_AS_NODE`, como já fazemos com o HyperFrames).
  - **OpenCode:** binário nativo por plataforma.
  - **Kimi:** precisa de Python. Instalar via `uv` (outro binário) ou só detectar.
- **Versões fixadas e testadas:** o ChrisCut conhece uma faixa de versões que passou nos testes. O botão "Atualizar" leva à versão testada mais nova; versões fora da faixa funcionam com aviso.
- **Integridade:** conferir o hash (sha512 do npm ou checksum da release) antes de usar. No Mac, tirar a quarentena só do que nós baixamos e verificamos.
- **Login:** cada agente usa o login dele. A tela mostra "Entrar com a conta ChatGPT", "Entrar com Google" etc. e abre o fluxo do próprio CLI no navegador, como já fazemos com `claude auth login`. Chaves de API ficam no SecretStore (como a da Anthropic) e vão para o agente por variável de ambiente, nunca para o `settings.json`.

Tamanho do instalador: não muda. Cada agente baixado ocupa de ~20 MB a ~150 MB na pasta do app, só se o usuário quiser.

## 7. As ferramentas do editor para qualquer agente

Hoje o MCP "editor" roda dentro do processo, e só o Agent SDK o enxerga. Para os outros:

- Servir o mesmo conjunto de ferramentas como servidor MCP local (HTTP "streamable", em 127.0.0.1, porta aleatória, token por sessão no cabeçalho), passado ao agente no `session/new` do ACP. Todos os CLIs listados aceitam MCP por HTTP ou stdio.
  - Se algum não aceitar HTTP, há uma ponte stdio: um script pequeno que o agente roda e que repassa para o HTTP.
- As mesmas ferramentas continuam valendo para o Claude (pode até passar a usar o servidor HTTP também, e sobra um caminho só).
- **Instruções:** o prompt de sistema com memórias, contexto e regras do editor hoje vai pelo SDK. No ACP não há campo padrão para isso. Vai como primeira mensagem de contexto e/ou como arquivo de instruções que cada CLI lê na pasta do projeto (`AGENTS.md`, que Codex, OpenCode e outros leem; o Gemini lê `GEMINI.md`).
  - Proposta: gerar `.chris-cache/agente/AGENTS.md` e apontar cada CLI para ele por configuração, sem sujar a pasta do projeto do usuário.
- **Freio:** os pedidos de permissão do ACP caem no mesmo painel de OK de hoje. As regras atuais (apagar arquivo, fora do projeto) viram uma política aplicada a qualquer agente, mais os modos de cada um (o sandbox do Codex, os modos de aprovação do Gemini).

## 8. Testes: como provar que "funciona bem" (item 6)

Três camadas:

1. **Contrato (CI, sempre):** um agente ACP falso (como o `test/fake-agent.ts` de hoje), cobrindo:
   - sessões: abrir, retomar, cancelar;
   - permissões, eventos e ferramentas do editor pelo MCP HTTP;
   - passagem de bastão, detecção e download de binários (com um "registro" falso);
   - nenhuma chamada a fornecedor de verdade, como hoje.
2. **Integração real (manual ou noturno, com contas de teste, fora do CI público):** cada agente real abre sessão, chama uma ferramenta do editor, pede permissão e retoma. Isso pega quebras de versão dos CLIs.
3. **Avaliação de qualidade (o "comprova"):** uma bateria de 20 a 30 tarefas reais do editor, com verificação automática no `.chris` resultante. Exemplos:
   - "corte as pausas maiores que 2 s";
   - "ponha a tarja com o nome X aos 3 s";
   - "crie uma animação de título com som";
   - "troque a legenda para o estilo Y";
   - "renderize um rascunho do trecho".

   Cada agente/modelo roda a bateria. Medimos acerto, tempo, custo e quantas permissões pediu. A referência é o Claude Code atual: um agente só ganha o selo "recomendado" se ficar perto dela. É isso que decide, com número, se o Claude migra para o ACP e se o OpenCode/Kimi ficam como "avançado".

## 9. Cenários negativos e riscos

| Risco | Probabilidade | Efeito | O que fazer |
|---|---|---|---|
| Adaptador ACP do Claude ou do Codex (do Zed) atrasa ou quebra numa versão nova | média | agente para ou perde recurso | versões fixadas e testadas; Claude fica no SDK nativo; teste de integração noturno |
| Protocolo ACP muda (partes instáveis: modelo, listar e retomar sessões) | média | código de sessão quebra | isolar no `AcpBackend`; detectar as capacidades que cada agente anuncia |
| Termos de uso: assinatura Claude só no Claude Code; logins de terceiros "não oficiais" (ex.: plugin que usa a conta ChatGPT no OpenCode) | alta, se ignorado | conta do usuário bloqueada | usar cada assinatura só no CLI oficial; no multimodelo, só chaves de API |
| Modelos de outros fornecedores erram mais nas ferramentas do editor | média | edições ruins no projeto | o schema (zod) já recusa projeto inválido; tudo passa pelo desfazer; a bateria de avaliação mostra quem é "recomendado" |
| Custo: chaves de API cobram por uso, e uma tarefa longa pode custar caro | média | susto na fatura | mostrar tokens e custo por sessão (quando o agente informa); preferir logins de assinatura |
| Cotas e limites (Gemini gratuito, limite de 5 h etc.) | alta | o agente para no meio | mensagem clara; sugerir continuar em outro fornecedor (passagem de bastão) |
| Windows: Codex e outros CLIs historicamente melhores no WSL/Unix; caminhos e shell (PowerShell × bash) | média | comandos falham no Windows | testar cada agente no Windows antes de marcar "recomendado"; o CI do Windows já existe |
| Mac: Gatekeeper/quarentena em binário baixado; Windows Defender/SmartScreen | média | "app danificado", bloqueio | baixar do canal oficial, conferir o hash, tirar a quarentena só do que verificamos; documentar |
| Proxy corporativo ou rede bloqueada impede baixar e logar | baixa/média | instalação falha | aceitar o binário já instalado (detecção); caminho manual nas Configurações |
| Execução local = risco de segurança (injeção de prompt num arquivo baixado manda rodar comando) | média | dano no computador do usuário | o freio de permissões vale para todos; sandbox do agente quando houver; o MCP só em 127.0.0.1 com token |
| Duas sessões editando o mesmo projeto | baixa | edições se atropelam | uma sessão "dona" da escrita por vez |
| Manutenção: cada fornecedor muda o CLI todo mês | alta | trabalho contínuo | o ACP reduz a superfície; testes de contrato; registro de versões testadas atualizável sem nova versão do app (opcional) |
| Kimi exige Python/uv | alta | instalação mais pesada | começar pelo OpenCode (binário único) como multimodelo; o Kimi entra se a avaliação justificar |
| Passagem de bastão perde detalhe | certa (limitação) | o novo agente pode refazer algo já tentado | resumo bom + estado do projeto + últimas mensagens; deixar claro na interface |

## 10. Fases

Tamanhos em ordem de grandeza, para o trabalho direto (sem subagentes).

0. **Prova de conceito ACP (pequena):** um cliente ACP mínimo no servidor que abre o `gemini --acp` e o `codex-acp`, manda uma mensagem e mostra a resposta, com o MCP do editor por HTTP. **Decide:** o MCP por HTTP funciona nos dois? Dá para escolher o modelo? `session/load` existe? Medir latência e qualidade em três tarefas.
1. **Interface `AgentBackend` + sessões (média):**
   - extrair o Claude atual para `ClaudeSdkBackend`;
   - criar o índice de sessões, a lista no painel e migrar o `chat.json`;
   - nenhum fornecedor novo ainda: só a fundação, com o Claude funcionando igual.
2. **MCP do editor por HTTP (pequena/média):** o mesmo conjunto de ferramentas, com token, em 127.0.0.1, usado também pelo Claude para validar.
3. **`AcpBackend` + Codex e Gemini (média/grande):**
   - eventos e permissões no painel, escolha de modelo agrupada por empresa;
   - detecção dos binários e login de cada um;
   - testes de contrato com o agente ACP falso.
4. **Baixar sob demanda (média):** registro de versões testadas, download com hash para a pasta do app, Electron como Node para os pacotes JS, botão atualizar.
5. **Passagem de bastão entre fornecedores (pequena/média):** resumo, sessão ligada, interface "Continuar com…".
6. **Multimodelo avançado (média):** OpenCode via ACP com chaves de API (SecretStore), troca de modelo na mesma sessão. Kimi depois, se a avaliação mostrar ganho.
7. **Bateria de avaliação (média, contínua):** tarefas e verificadores, relatório por agente/modelo; decide o selo "recomendado" e se o Claude migra para o ACP.

## 11. Decisões para você

1. **Espinha:** cliente ACP (recomendado) ou integrador por fornecedor?
2. **Fornecedores da primeira leva:** Codex (ChatGPT) e Gemini? Entra algum outro (Copilot CLI, Qwen Code, Grok, modelos locais pelo Ollama)?
3. **Multimodelo:** OpenCode (binário único, 75+ provedores, só chaves de API) ou Kimi CLI (Python, ACP nativo, bom com Kimi/DeepSeek)? Ou deixar para depois da avaliação?
4. **Trocar de fornecedor:** a passagem de bastão (nova sessão com resumo, harness completo) basta como padrão?
5. **Download:** baixar automaticamente na primeira vez que o usuário escolher o fornecedor, ou só pelo botão nas Configurações?
6. **Custo:** mostrar tokens e custo por sessão é importante para você?

## Fontes

- [Agent Client Protocol: agentes](https://agentclientprotocol.com/overview/agents) e [clientes](https://agentclientprotocol.com/overview/clients)
- [Zed: ACP](https://zed.dev/acp), [relatório de progresso](https://zed.dev/blog/acp-progress-report), [Kimi CLI no Zed](https://zed.dev/acp/agent/kimi-cli)
- [Kimi CLI (MoonshotAI)](https://github.com/MoonshotAI/kimi-cli), [provedores e modelos](https://moonshotai.github.io/kimi-cli/en/configuration/providers.html)
- [OpenCode: servidor](https://opencode.ai/docs/server/) e [SDK](https://opencode.ai/docs/sdk)
