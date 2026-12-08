/**
 * Chat with Claude inside the editor.
 *
 * A manual, streaming tool loop on the Messages API. Claude sees the project
 * and edits it through tools (the same project.json the UI edits, so every
 * change shows up live in the editor and can be undone with Ctrl+Z), looks at
 * rendered frames, imports media and starts renders.
 *
 * Credentials: the key saved in the user settings (⚙); without one, the
 * zero-argument Anthropic client, i.e. `ant auth login` or
 * the ANTHROPIC_API_KEY environment variable on the machine running the server.
 * The conversation is saved in <project>/.chris-cache/chat.json.
 */
import Anthropic from "@anthropic-ai/sdk";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { CACHE_DIR } from "../core/proxy.js";
import { ProjectValidationError, type Project } from "../schema/project.js";
import type {
  CatalogQuery,
  CatalogResult,
  RecursoCategory,
  ChatContext,
  ChatEffort,
  ChatEvent,
  ChatItem,
  ChatModelOption,
  ChatState,
  JobSummary,
} from "./types.js";

export const CHAT_MODELS: ChatModelOption[] = [
  {
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    note: "padrão: o melhor equilíbrio para editar",
  },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    note: "mais rápido e barato",
  },
  {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    note: "o mais rápido, para pedidos simples",
  },
  {
    id: "claude-fable-5-2",
    label: "Claude Fable 5.2",
    note: "o mais capaz, mais caro",
  },
];

export const CHAT_EFFORTS: ChatState["efforts"] = [
  { id: "low", label: "Baixo" },
  { id: "medium", label: "Médio" },
  { id: "high", label: "Alto" },
  { id: "xhigh", label: "Muito alto" },
  { id: "max", label: "Máximo" },
];

const MAX_TOOL_ROUNDS = 40;
const MAX_TOKENS = 32_000;

/** What the chat needs from the server. */
export interface ChatHost {
  dir(): string;
  project(): Project;
  /** Timeline summary, media info, warnings (JSON-able). */
  describe(): unknown;
  setProject(next: unknown): Promise<void>;
  importFiles(paths: string[]): Promise<string[]>;
  listDir(path?: string): Promise<unknown>;
  /** PNG of the frame at time t (draft quality). */
  frame(t: number): Promise<Buffer>;
  startRender(o: {
    draft: boolean;
    range?: { start: number; end: number };
  }): JobSummary;
  /** Recursos folder (transições, logos, vinhetas, músicas). */
  listRecursos(): Promise<unknown>;
  searchMusic(q: CatalogQuery): Promise<CatalogResult>;
  /** Downloads a catalog track into Recursos/Músicas; returns its recursos path. */
  downloadMusic(id: string): Promise<string>;
  /** Adds a recurso to the project and places it on the timeline (category defaults). */
  useRecurso(o: { path: string; category: RecursoCategory; where?: "start" | "end"; playhead: number }): Promise<{ clipId: string }>;
  emit(ev: ChatEvent): void;
}

/** The parts of the SDK's MessageStream the loop uses (tests inject a fake). */
export interface StreamLike {
  on(ev: "text" | "thinking", cb: (delta: string) => void): unknown;
  finalMessage(): Promise<Anthropic.Message>;
}
export type StreamFactory = (
  params: Anthropic.MessageStreamParams,
  signal: AbortSignal,
) => StreamLike;

/**
 * The real API. `apiKey()`: the key saved in the settings, or null to use the
 * SDK's own lookup (ANTHROPIC_API_KEY, `ant auth login`). A new key takes
 * effect on the next message.
 */
export const defaultFactory = (apiKey: () => string | null = () => null): StreamFactory => {
  let client: Anthropic | undefined;
  let usedKey: string | null = null;
  return (params, signal) => {
    const key = apiKey();
    if (!client || key !== usedKey) {
      client = key ? new Anthropic({ apiKey: key }) : new Anthropic();
      usedKey = key;
    }
    return client.messages.stream(params, { signal });
  };
};

/** Checks a key with a free call (model info). Throws a friendly message. */
export async function checkApiKey(key: string, model: string): Promise<void> {
  try {
    await new Anthropic({ apiKey: key }).models.retrieve(model);
  } catch (e) {
    throw new Error(friendlyError(e));
  }
}

// ------------------------------------------------------------------ tools

const PatchOp = z.object({
  op: z.enum(["replace", "add", "remove"]),
  path: z.string().startsWith("/"),
  value: z.unknown().optional(),
});
const inputs = {
  get_project: z.object({}),
  update_project: z.object({ project: z.record(z.string(), z.unknown()) }),
  patch_project: z.object({ ops: z.array(PatchOp).min(1) }),
  view_frame: z.object({ time: z.number().min(0) }),
  import_media: z.object({ paths: z.array(z.string().min(1)).min(1) }),
  list_folder: z.object({ path: z.string().optional() }),
  render_video: z.object({
    draft: z.boolean().default(true),
    start: z.number().min(0).optional(),
    end: z.number().positive().optional(),
  }),
  list_recursos: z.object({}),
  search_music: z.object({
    provider: z.enum(["incompetech", "openverse"]).default("incompetech"),
    q: z.string().optional(),
    genre: z.string().optional(),
    mood: z.string().optional(),
    length: z.enum(["short", "medium", "long"]).optional(),
    commercial: z.boolean().optional(),
    page: z.number().int().min(1).optional(),
  }),
  use_music: z.object({ id: z.string().min(1) }),
  use_recurso: z.object({
    path: z.string().min(1),
    category: z.enum(["transicoes", "logos", "vinhetas", "musicas"]),
    where: z.enum(["start", "end"]).optional(),
  }),
} as const;
type ToolName = keyof typeof inputs;

const TOOLS: Anthropic.Tool[] = [
  {
    name: "get_project",
    description:
      "Lê o project.json atual (exatamente como está salvo) e um resumo: duração, avisos da timeline e informações das mídias (duração, resolução, áudio). Chame antes de editar se não tiver certeza do estado atual: o usuário pode ter editado na interface.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "patch_project",
    description:
      'Edita partes do project.json com operações JSON Patch (RFC 6902: replace, add, remove; caminhos JSON Pointer, ex.: "/clips/2/start", "/clips/-" para acrescentar, "/subtitles/items/0/text"). Aplicado de uma vez; se o resultado for inválido nada muda e o erro diz o campo. Prefira esta ferramenta para mudanças pontuais.',
    input_schema: {
      type: "object",
      properties: {
        ops: {
          type: "array",
          items: {
            type: "object",
            properties: {
              op: { type: "string", enum: ["replace", "add", "remove"] },
              path: { type: "string" },
              value: {},
            },
            required: ["op", "path"],
          },
        },
      },
      required: ["ops"],
    },
    eager_input_streaming: true,
  },
  {
    name: "update_project",
    description:
      "Substitui o project.json inteiro (validado antes de salvar). Use para reestruturações grandes; para ajustes, use patch_project.",
    input_schema: {
      type: "object",
      properties: { project: { type: "object" } },
      required: ["project"],
    },
    eager_input_streaming: true,
  },
  {
    name: "view_frame",
    description:
      "Renderiza (em rascunho, ~480p) o quadro do vídeo final no instante dado, em segundos, e devolve a imagem. Use para conferir enquadramento, chroma key, legendas e animações.",
    input_schema: {
      type: "object",
      properties: { time: { type: "number" } },
      required: ["time"],
    },
  },
  {
    name: "import_media",
    description:
      "Adiciona arquivos de mídia (vídeo, imagem, áudio) do computador do usuário aos assets do projeto, por caminho absoluto. Devolve os ids criados.",
    input_schema: {
      type: "object",
      properties: { paths: { type: "array", items: { type: "string" } } },
      required: ["paths"],
    },
  },
  {
    name: "list_folder",
    description:
      "Lista as subpastas e os arquivos de mídia de uma pasta do computador do usuário (padrão: a pasta do projeto).",
    input_schema: { type: "object", properties: { path: { type: "string" } } },
  },
  {
    name: "render_video",
    description:
      "Começa um render em segundo plano (a interface mostra o progresso). draft=true é rápido, a partir dos proxies; draft=false é a qualidade final. start/end limitam o trecho. Só renderize em qualidade final quando o usuário pedir.",
    input_schema: {
      type: "object",
      properties: {
        draft: { type: "boolean" },
        start: { type: "number" },
        end: { type: "number" },
      },
    },
  },
  {
    name: "list_recursos",
    description:
      "Lista a pasta de recursos do usuário, compartilhada entre projetos: transições (vídeos com fundo verde/azul), logos (PNG), vinhetas (abertura/encerramento) e músicas já baixadas, com duração, resolução e licença.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "search_music",
    description:
      'Busca músicas de fundo livres. provider "incompetech" (padrão): ~1.400 trilhas de Kevin MacLeod, CC BY 4.0; o resultado traz os ids de gênero e de clima (mood, ex.: "Uplifting", "Calming", "Epic") para filtrar. provider "openverse": músicas Creative Commons de vários artistas (Jamendo etc.), busca em inglês funciona melhor; commercial=true exclui licenças NC. length: short (<1 min), medium (1–3 min), long (>3 min).',
    input_schema: {
      type: "object",
      properties: {
        provider: { type: "string", enum: ["incompetech", "openverse"] },
        q: { type: "string" },
        genre: { type: "string" },
        mood: { type: "string" },
        length: { type: "string", enum: ["short", "medium", "long"] },
        commercial: { type: "boolean" },
        page: { type: "integer" },
      },
    },
  },
  {
    name: "use_music",
    description:
      "Baixa uma música do catálogo (id de search_music) para Recursos/Músicas, se ainda não foi baixada, e a coloca como trilha de fundo: trilha \"Música\", do início ao fim do vídeo, volume 30% e fade de 2 s no fim. Depois ajuste com patch_project se precisar. O crédito da licença fica no asset (campo credit).",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "use_recurso",
    description:
      'Coloca um arquivo da pasta de recursos (path de list_recursos) na edição com o padrão da categoria: transição com chroma key verde centrada no corte mais perto do cursor; logo no canto superior direito durante o vídeo todo; vinheta no início (where="start", empurra o resto) ou no fim (where="end"); música como trilha de fundo.',
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        category: { type: "string", enum: ["transicoes", "logos", "vinhetas", "musicas"] },
        where: { type: "string", enum: ["start", "end"] },
      },
      required: ["path", "category"],
    },
  },
];

/** Applies RFC 6902 replace/add/remove operations to a copy. */
export function applyPatch(
  doc: unknown,
  ops: z.infer<typeof PatchOp>[],
): unknown {
  const root = structuredClone(doc) as Record<string, unknown>;
  for (const [i, o] of ops.entries()) {
    const parts = o.path
      .slice(1)
      .split("/")
      .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
    const key = parts.pop()!;
    let parent: unknown = root;
    for (const p of parts) {
      parent = (parent as Record<string, unknown>)?.[p];
      if (parent === undefined || parent === null || typeof parent !== "object")
        throw new Error(`ops[${i}]: caminho inexistente: ${o.path}`);
    }
    if (Array.isArray(parent)) {
      const idx = key === "-" ? parent.length : Number(key);
      if (
        !Number.isInteger(idx) ||
        idx < 0 ||
        idx > parent.length ||
        (o.op !== "add" && idx >= parent.length)
      )
        throw new Error(`ops[${i}]: índice inválido: ${o.path}`);
      if (o.op === "add") parent.splice(idx, 0, o.value);
      else if (o.op === "replace") parent[idx] = o.value;
      else parent.splice(idx, 1);
    } else {
      const obj = parent as Record<string, unknown>;
      if (o.op !== "add" && !(key in obj))
        throw new Error(`ops[${i}]: campo inexistente: ${o.path}`);
      if (o.op === "remove") delete obj[key];
      else obj[key] = o.value;
    }
  }
  return root;
}

function validationMessage(e: unknown): string {
  if (e instanceof ProjectValidationError)
    return `Projeto inválido, nada foi alterado:\n${e.issues.map((i) => `${i.path}: ${i.message}`).join("\n")}`;
  return (e as Error).message;
}

// ------------------------------------------------------------------ prompt

const DOCS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "docs",
  "FORMATO-DO-PROJETO.md",
);

function systemPrompt(): Anthropic.TextBlockParam[] {
  const manual = existsSync(DOCS) ? readFileSync(DOCS, "utf8") : "";
  return [
    {
      type: "text",
      text: `Você é o assistente de edição do chris-editor-2000, um editor de vídeo que roda no computador do usuário (Windows). Você conversa com o usuário dentro do próprio editor, em português do Brasil.

A edição inteira é o arquivo project.json, descrito no manual abaixo. Você a altera com as ferramentas: cada mudança aparece na hora na timeline e no preview do usuário, e ele pode desfazer com Ctrl+Z. O usuário também edita pela interface enquanto vocês conversam, então releia o projeto (get_project) quando precisar do estado atual.

Cada mensagem do usuário começa com um bloco <editor> com a posição do cursor da timeline, a seleção e o trecho marcado (I/O): "aqui", "esse clipe" e "este trecho" se referem a eles.

Como trabalhar:
- Faça o que foi pedido e confira o resultado visual com view_frame quando mexer em enquadramento, chroma key, legendas, animações ou transições.
- Ao terminar, diga em poucas frases o que mudou (tempos e ids ajudam o usuário a achar na timeline).
- Renders finais demoram: só chame render_video com draft=false quando o usuário pedir.
- Caminhos de arquivo são do computador do usuário.
- Para música de fundo, transições, logos e vinhetas, use os recursos (list_recursos, use_recurso) e o catálogo de músicas livres (search_music, use_music). Ao usar música com licença CC BY, lembre o usuário de pôr o crédito na descrição (botão "Créditos" na aba Mídia).

# Manual do project.json

${manual}`,
      cache_control: { type: "ephemeral" },
    },
  ];
}

function contextBlock(c: ChatContext | undefined, p: Project): string {
  if (!c) return "";
  const lines: string[] = [];
  if (c.time !== undefined) lines.push(`cursor: ${c.time.toFixed(2)}s`);
  const s = c.selection as
    | {
        kind?: string;
        id?: string;
        index?: number;
        clipId?: string;
        side?: string;
      }
    | null
    | undefined;
  if (s?.kind === "clip") {
    const clip = p.clips.find((x) => x.id === s.id);
    lines.push(
      `seleção: clipe "${s.id}"${clip ? ` (asset ${clip.asset}, trilha ${clip.track}, começa em ${clip.start}s)` : ""}`,
    );
  } else if (s?.kind === "subtitle")
    lines.push(
      `seleção: legenda ${s.index} ("${p.subtitles.items[s.index!]?.text ?? ""}")`,
    );
  else if (s?.kind === "transition")
    lines.push(
      `seleção: transição ${s.side === "in" ? "de entrada" : "de saída"} do clipe "${s.clipId}"`,
    );
  else lines.push("seleção: nenhuma");
  if (c.marks && (c.marks.in !== undefined || c.marks.out !== undefined))
    lines.push(
      `trecho marcado: ${c.marks.in?.toFixed(2) ?? "início"}s → ${c.marks.out?.toFixed(2) ?? "fim"}s`,
    );
  return `<editor>\n${lines.join("\n")}\n</editor>\n\n`;
}

// ------------------------------------------------------------------ session

interface Saved {
  version: 1;
  model: string;
  effort: ChatEffort;
  items: ChatItem[];
  messages: Anthropic.MessageParam[];
}

export class ChatSession {
  private items: ChatItem[] = [];
  private messages: Anthropic.MessageParam[] = [];
  private model = CHAT_MODELS[0].id;
  private effort: ChatEffort = "medium";
  private abort: AbortController | null = null;
  /** Playhead of the editor at the last message (for "here"). */
  private playhead = 0;
  private loaded = false;

  constructor(
    private readonly host: ChatHost,
    private readonly stream: StreamFactory = defaultFactory(),
    /** Model and effort for conversations without a saved choice (user settings). */
    private readonly defaults: () => { model: string; effort: ChatEffort } = () => ({ model: CHAT_MODELS[0].id, effort: "medium" }),
  ) {}

  private get file(): string {
    return path.join(this.host.dir(), CACHE_DIR, "chat.json");
  }

  async load(): Promise<void> {
    this.loaded = true;
    this.items = [];
    this.messages = [];
    const d = this.defaults();
    if (CHAT_MODELS.some((m) => m.id === d.model)) this.model = d.model;
    if (CHAT_EFFORTS.some((e) => e.id === d.effort)) this.effort = d.effort;
    try {
      const s = JSON.parse(await readFile(this.file, "utf8")) as Saved;
      if (s.version === 1) {
        this.items = s.items;
        this.messages = s.messages;
        if (CHAT_MODELS.some((m) => m.id === s.model)) this.model = s.model;
        if (CHAT_EFFORTS.some((e) => e.id === s.effort)) this.effort = s.effort;
      }
    } catch {
      /* no saved chat */
    }
  }

  private async save(): Promise<void> {
    const s: Saved = {
      version: 1,
      model: this.model,
      effort: this.effort,
      items: this.items,
      messages: this.messages,
    };
    await mkdir(path.dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify(s), "utf8");
  }

  async state(): Promise<ChatState> {
    if (!this.loaded) await this.load();
    return {
      items: this.items,
      busy: !!this.abort,
      model: this.model,
      effort: this.effort,
      models: CHAT_MODELS,
      efforts: CHAT_EFFORTS,
    };
  }

  async configure(o: { model?: string; effort?: string }): Promise<ChatState> {
    if (o.model !== undefined) {
      if (!CHAT_MODELS.some((m) => m.id === o.model))
        throw new Error(`modelo desconhecido: ${o.model}`);
      this.model = o.model;
    }
    if (o.effort !== undefined) {
      if (!CHAT_EFFORTS.some((e) => e.id === o.effort))
        throw new Error(`esforço desconhecido: ${o.effort}`);
      this.effort = o.effort as ChatEffort;
    }
    await this.save();
    const st = await this.state();
    this.host.emit({ op: "state", state: st });
    return st;
  }

  async reset(): Promise<void> {
    this.stop();
    this.items = [];
    this.messages = [];
    await this.save();
    this.host.emit({ op: "state", state: await this.state() });
  }

  stop(): void {
    this.abort?.abort();
  }

  /** The project file changed (another project opened): start a new conversation. */
  async reopen(): Promise<void> {
    this.stop();
    await this.load();
    this.host.emit({ op: "state", state: await this.state() });
  }

  private push(item: ChatItem): number {
    this.items.push(item);
    const index = this.items.length - 1;
    this.host.emit({ op: "set", index, item });
    return index;
  }
  private update(index: number, item: ChatItem): void {
    this.items[index] = item;
    this.host.emit({ op: "set", index, item });
  }

  /** Sends a message and runs the tool loop to the end (resolves when Claude is done). */
  async send(text: string, context?: ChatContext): Promise<void> {
    if (!this.loaded) await this.load();
    if (this.abort) throw new Error("o Claude ainda está respondendo");
    const abort = (this.abort = new AbortController());
    this.host.emit({ op: "busy", busy: true });
    this.push({ kind: "user", text, at: Date.now() });
    if (context?.time !== undefined) this.playhead = context.time;
    this.messages.push({
      role: "user",
      content: [
        {
          type: "text",
          text: contextBlock(context, this.host.project()) + text,
        },
      ],
    });
    try {
      await this.loop(abort.signal);
    } finally {
      // A turn must not end on an unanswered user message (stopped mid-stream).
      if (this.messages.at(-1)?.role === "user")
        this.messages.push({
          role: "assistant",
          content: [{ type: "text", text: "(interrompido pelo usuário)" }],
        });
      this.abort = null;
      await this.save().catch(() => {});
      this.host.emit({ op: "busy", busy: false });
    }
  }

  private async loop(signal: AbortSignal): Promise<void> {
    let retries = 0;
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let textIdx = -1;
      let thinkIdx = -1;
      let last: "text" | "thinking" | null = null;
      let s: StreamLike;
      try {
        s = this.stream(
          {
            model: this.model,
            max_tokens: MAX_TOKENS,
            system: systemPrompt(),
            tools: TOOLS,
            messages: this.messages,
            thinking: { type: "adaptive", display: "summarized" },
            output_config: { effort: this.effort },
            cache_control: { type: "ephemeral" },
          },
          signal,
        );
      } catch (e) {
        this.push({ kind: "error", text: friendlyError(e) });
        return;
      }
      s.on("thinking", (d) => {
        if (last !== "thinking")
          thinkIdx = this.push({ kind: "thinking", text: "" });
        last = "thinking";
        (this.items[thinkIdx] as { text: string }).text += d;
        this.host.emit({ op: "append", index: thinkIdx, text: d });
      });
      s.on("text", (d) => {
        if (last !== "text")
          textIdx = this.push({ kind: "assistant", text: "" });
        last = "text";
        (this.items[textIdx] as { text: string }).text += d;
        this.host.emit({ op: "append", index: textIdx, text: d });
      });

      let msg: Anthropic.Message;
      try {
        msg = await s.finalMessage();
        retries = 0;
      } catch (e) {
        if (signal.aborted || e instanceof Anthropic.APIUserAbortError) {
          this.push({ kind: "error", text: "Interrompido." });
          return;
        }
        if (e instanceof Anthropic.APIError || retries++ >= 2) {
          this.push({ kind: "error", text: friendlyError(e) });
          return;
        }
        continue; // unparseable tool input or dropped connection: re-issue the turn
      }

      if (msg.stop_reason === "refusal") {
        this.push({ kind: "error", text: "O modelo recusou este pedido." });
        return;
      }
      const uses = msg.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
      );
      if (msg.stop_reason === "pause_turn") {
        this.messages.push({ role: "assistant", content: msg.content });
        continue;
      }
      if (uses.length && msg.stop_reason === "max_tokens") {
        this.push({
          kind: "error",
          text: "A resposta ficou longa demais e foi cortada. Tente pedir em partes.",
        });
        return;
      }
      this.messages.push({ role: "assistant", content: msg.content });
      if (!uses.length) return;

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const u of uses) {
        if (signal.aborted) {
          results.push({
            type: "tool_result",
            tool_use_id: u.id,
            is_error: true,
            content: "interrompido pelo usuário",
          });
          continue;
        }
        results.push(await this.runTool(u));
      }
      this.messages.push({ role: "user", content: results });
      if (signal.aborted) {
        this.push({ kind: "error", text: "Interrompido." });
        return;
      }
    }
    this.push({
      kind: "error",
      text: `Parei depois de ${MAX_TOOL_ROUNDS} rodadas de ferramentas. Peça para continuar se precisar.`,
    });
  }

  private async runTool(
    u: Anthropic.ToolUseBlock,
  ): Promise<Anthropic.ToolResultBlockParam> {
    const name = u.name as ToolName;
    const schema = inputs[name];
    const idx = this.push({
      kind: "tool",
      name: u.name,
      summary: describeCall(u.name, u.input),
      status: "running",
    });
    const done = (ok: boolean, detail?: string, image?: string) =>
      this.update(idx, {
        kind: "tool",
        name: u.name,
        summary: describeCall(u.name, u.input),
        status: ok ? "ok" : "error",
        detail,
        image,
      });
    if (!schema) {
      done(false, "ferramenta desconhecida");
      return {
        type: "tool_result",
        tool_use_id: u.id,
        is_error: true,
        content: `unknown tool ${u.name}`,
      };
    }
    const parsed = schema.safeParse(u.input);
    if (!parsed.success) {
      done(false, "entrada inválida");
      return {
        type: "tool_result",
        tool_use_id: u.id,
        is_error: true,
        content: JSON.stringify({
          INVALID_JSON: JSON.stringify(u.input),
          issues: parsed.error.issues,
        }),
      };
    }
    try {
      const out = await this.exec(name, parsed.data as never);
      if (typeof out === "object" && out && "image" in out) {
        done(true, undefined, `data:image/png;base64,${out.image}`);
        return {
          type: "tool_result",
          tool_use_id: u.id,
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: "image/png",
                data: out.image,
              },
            },
            { type: "text", text: out.text },
          ],
        };
      }
      done(true);
      return {
        type: "tool_result",
        tool_use_id: u.id,
        content: typeof out === "string" ? out : JSON.stringify(out),
      };
    } catch (e) {
      const m = validationMessage(e);
      done(false, m);
      return {
        type: "tool_result",
        tool_use_id: u.id,
        is_error: true,
        content: m,
      };
    }
  }

  private async exec(
    name: ToolName,
    input: Record<string, unknown>,
  ): Promise<string | object | { image: string; text: string }> {
    const h = this.host;
    switch (name) {
      case "get_project":
        return { project: h.project(), summary: h.describe() };
      case "update_project":
        await h.setProject(input.project);
        return { ok: true, summary: h.describe() };
      case "patch_project": {
        const next = applyPatch(
          h.project(),
          input.ops as z.infer<typeof PatchOp>[],
        );
        await h.setProject(next);
        return { ok: true, summary: h.describe() };
      }
      case "view_frame": {
        const t = input.time as number;
        const png = await h.frame(t);
        return {
          image: png.toString("base64"),
          text: `Quadro em ${t}s (rascunho).`,
        };
      }
      case "import_media":
        return { ids: await h.importFiles(input.paths as string[]) };
      case "list_folder":
        return (await h.listDir(input.path as string | undefined)) as object;
      case "render_video": {
        const { draft, start, end } = input as {
          draft: boolean;
          start?: number;
          end?: number;
        };
        const range =
          start !== undefined || end !== undefined
            ? { start: start ?? 0, end: end ?? Number.MAX_SAFE_INTEGER }
            : undefined;
        const job = h.startRender({ draft, range });
        return {
          job: job.id,
          status: job.status,
          note: "O render roda em segundo plano; o usuário vê o progresso e o link do arquivo na interface.",
        };
      }
      case "list_recursos":
        return (await h.listRecursos()) as object;
      case "search_music": {
        const r = await h.searchMusic(input as unknown as CatalogQuery);
        // Keep the answer compact: the model does not need everything.
        return {
          total: r.total,
          page: r.page,
          pages: r.pages,
          genres: r.genres.map((g) => `${g.id}=${g.label}`).join(", "),
          moods: r.moods.map((m) => `${m.id}=${m.label}`).join(", "),
          tracks: r.tracks.map((t) => ({
            id: t.id,
            title: t.title,
            artist: t.artist,
            duration: Math.round(t.duration),
            genres: t.genres,
            moods: t.moods,
            bpm: t.bpm,
            license: t.license,
            commercial: t.commercial,
            description: t.description?.slice(0, 160),
            downloaded: !!t.downloaded,
          })),
        };
      }
      case "use_music": {
        const path = await h.downloadMusic(input.id as string);
        const r = await h.useRecurso({ path, category: "musicas", playhead: this.playhead });
        return { ok: true, recurso: path, clip: r.clipId, summary: h.describe() };
      }
      case "use_recurso": {
        const o = input as { path: string; category: RecursoCategory; where?: "start" | "end" };
        const r = await h.useRecurso({ ...o, playhead: this.playhead });
        return { ok: true, clip: r.clipId, summary: h.describe() };
      }
    }
  }
}

function describeCall(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  switch (name) {
    case "get_project":
      return "Leu o projeto";
    case "patch_project": {
      const n = Array.isArray(i.ops) ? i.ops.length : 0;
      return `Editou o projeto (${n} ${n === 1 ? "mudança" : "mudanças"})`;
    }
    case "update_project":
      return "Reescreveu o projeto";
    case "view_frame":
      return `Olhou o quadro em ${Number(i.time ?? 0).toFixed(2)}s`;
    case "import_media":
      return `Importou ${Array.isArray(i.paths) ? i.paths.length : 0} arquivo(s)`;
    case "list_folder":
      return `Listou a pasta ${i.path ?? "do projeto"}`;
    case "list_recursos":
      return "Olhou a pasta de recursos";
    case "search_music":
      return `Buscou músicas${i.q ? `: “${i.q}”` : ""}${i.mood ? ` (${i.mood})` : ""}`;
    case "use_music":
      return "Colocou uma música de fundo";
    case "use_recurso":
      return `Usou o recurso ${String(i.path ?? "").split("/").pop()}`;
    case "render_video":
      return i.draft === false
        ? "Começou o render final"
        : "Começou um render rascunho";
    default:
      return name;
  }
}

function friendlyError(e: unknown): string {
  if (
    e instanceof Anthropic.AuthenticationError ||
    e instanceof Anthropic.PermissionDeniedError
  )
    return "Sem acesso à API do Claude. Abra as Configurações (⚙) e cole uma chave da API criada no Claude Console (console.anthropic.com). Também funciona `ant auth login` ou a variável ANTHROPIC_API_KEY no computador onde o editor roda.";
  if (e instanceof Anthropic.RateLimitError)
    return "Limite de uso da API atingido. Espere um pouco e tente de novo.";
  if (e instanceof Anthropic.NotFoundError)
    return "Esse modelo não está disponível para a sua conta. Escolha outro no seletor.";
  if (e instanceof Anthropic.BadRequestError)
    return `A API recusou o pedido: ${e.message}`;
  if (e instanceof Anthropic.APIConnectionError)
    return "Sem conexão com a API do Claude. Confira a internet.";
  if (e instanceof Anthropic.APIError)
    return `Erro da API do Claude (${e.status ?? "?"}): ${e.message}`;
  const m = (e as Error)?.message ?? String(e);
  if (/api.?key|auth/i.test(m))
    return "Sem acesso à API do Claude. Abra as Configurações (⚙) e cole uma chave da API criada no Claude Console (console.anthropic.com). Também funciona `ant auth login` ou a variável ANTHROPIC_API_KEY no computador onde o editor roda.";
  return m;
}
