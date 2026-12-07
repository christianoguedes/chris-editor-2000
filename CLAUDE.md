# chris-editor-2000 — notas para agentes

- Motor de edição: `project.json` é a fonte da verdade. Manual do formato: `docs/FORMATO-DO-PROJETO.md`. Arquitetura e fases: `docs/ARQUITETURA.md`.
- Usuário final no **Windows**: sempre usar `path` do Node, nunca concatenar caminhos com `/`. Caminhos não vão dentro do grafo de filtros: o ffmpeg roda com `cwd` na pasta temporária do render.
- `src/schema`, `src/core/layout.ts`, `src/core/animation.ts`, `src/core/edit.ts`, `src/core/timeline.ts`, `src/core/srt.ts`, `src/core/chroma.ts`, `src/core/place-recurso.ts`, `src/core/content-key.ts` e `src/server/types.ts` não podem importar módulos do Node: a interface em `web/` reaproveita esse código.
- Qualquer mudança de geometria, chroma ou legenda precisa valer no render (`src/render`) **e** no preview (`web/src/engine`); o `test/preview.test.ts` compara os dois pixel a pixel.
- Ao mudar o schema, rode `npm run dev -- schema --out schema/project.schema.json` e atualize a documentação.
- Atalhos: o despacho fica em `web/src/main.ts`, a lista do painel "?" em `web/src/ui/shortcuts.ts`; mantenha os dois iguais.
- Chat (`src/server/chat.ts`): as ferramentas editam pelo mesmo caminho do `PUT /api/project`. Testes usam o `chatStream` falso; nunca chame a API de verdade nos testes.
- Testes: `npm test` (renders reais + preview no Chrome headless via Playwright). `npm run typecheck` checa o Node e o `web/`. `npm run build` compila os dois.
- Documentação e mensagens da CLI em português; código e comentários em inglês.
