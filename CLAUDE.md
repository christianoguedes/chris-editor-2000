# chris-editor-2000 — notas para agentes

- Motor de edição: `project.json` é a fonte da verdade. Manual do formato: `docs/FORMATO-DO-PROJETO.md`. Arquitetura e fases: `docs/ARQUITETURA.md`.
- Usuário final no **Windows** (e no Mac Apple Silicon, instalação manual; ffmpeg do Homebrew `ffmpeg-full`): sempre usar `path` do Node, nunca concatenar caminhos com `/`. Caminhos não vão dentro do grafo de filtros: o ffmpeg roda com `cwd` na pasta temporária do render.
- `src/schema`, `src/core/layout.ts`, `src/core/animation.ts`, `src/core/edit.ts`, `src/core/timeline.ts`, `src/core/srt.ts`, `src/core/chroma.ts`, `src/core/place-recurso.ts`, `src/core/content-key.ts` e `src/server/types.ts` não podem importar módulos do Node: a interface em `web/` reaproveita esse código.
- Qualquer mudança de geometria, chroma ou legenda precisa valer no render (`src/render`) **e** no preview (`web/src/engine`); o `test/preview.test.ts` compara os dois pixel a pixel.
- Ao mudar o schema, rode `npm run dev -- schema --out schema/project.schema.json` e atualize a documentação.
- Atalhos: o despacho fica em `web/src/main.ts`, a lista do painel "?" em `web/src/ui/shortcuts.ts`; mantenha os dois iguais.
- Chat (`src/server/chat.ts`): roda o Claude Code pelo Agent SDK; as ferramentas do editor (MCP `editor`) editam pelo mesmo caminho do `PUT /api/project`. Testes usam o agente falso (`test/fake-agent.ts`, opção `agentQuery`); nunca chame o CLI nem a API de verdade nos testes.
- HyperFrames: `src/core/hyperframes.ts` (clipes) e `src/core/captions.ts` + `src/render/captions.ts` (legendas animadas). `src/core/captions.ts` e `src/core/describe-moment.ts` também rodam no navegador (sem Node). Os testes renderizam de verdade com o headless shell do Playwright (`HYPERFRAMES_BROWSER_PATH` no `vitest.config.ts`).
- `src/core/color.ts` e `src/core/waveform.ts` são só do Node. Mudança de cor/tone mapping vale no proxy **e** no render (`src/render/plan.ts`). O instalador traz ffmpeg 9.x (o CI do Linux usa o 6.x): tags de cor vão no grafo (`setparams`), não nas opções de saída, e vídeo sem tag é tratado como BT.709, como no navegador.
- Configurações do usuário: `src/server/settings.ts`. A chave da API nunca volta por `GET /api/settings` nem vai para o `settings.json`. Testes nunca tocam as configurações reais (`vitest.config.ts` aponta para `test/.tmp`).
- Versões: o CI só gera o instalador e a Release para uma tag `vX.Y.Z`. Só crie versão quando o usuário pedir: `npm version X.Y.Z -m "Versão %s"` e `git push origin main --follow-tags`. Títulos de commit claros: viram as notas da Release.
- App Electron: `src/electron/` (main ESM, preload `.cts` compilado para CJS) e `electron/start.html`. A ponte para a interface é `window.chrisDesktop` (`web/src/desktop.ts`): tudo que a usa precisa funcionar também no navegador, sem ela. CI e instalador: `.github/workflows/build.yml`.
- Testes: `npm test` (renders reais + preview no Chrome headless via Playwright; o teste do app Electron precisa de tela: no Linux, `xvfb-run -a npm test`). `npm run typecheck` checa o Node e o `web/`. `npm run build` compila os dois.
- Documentação e mensagens da CLI em português; código e comentários em inglês.
