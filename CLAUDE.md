# chris-editor-2000 — notas para agentes

- Motor de edição: `project.json` é a fonte da verdade. Manual do formato: `docs/FORMATO-DO-PROJETO.md`. Arquitetura e fases: `docs/ARQUITETURA.md`.
- Usuário final no **Windows**: sempre usar `path` do Node, nunca concatenar caminhos com `/`. Caminhos não vão dentro do grafo de filtros: o ffmpeg roda com `cwd` na pasta temporária do render.
- `src/schema`, `src/core/layout.ts`, `src/core/timeline.ts` e `src/core/srt.ts` não podem importar módulos do Node: o preview no navegador reaproveita esse código.
- Ao mudar o schema, rode `npm run dev -- schema --out schema/project.schema.json` e atualize a documentação.
- Testes: `npm test`. Os testes de render fazem renders reais e checam pixels. `npm run typecheck`.
- Documentação e mensagens da CLI em português; código e comentários em inglês.
