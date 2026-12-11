/**
 * The editor's agent: Claude Code (the CLI) running on the user's machine,
 * or another assistant's official CLI over ACP (Codex, Gemini, OpenCode; see
 * chat-acp.ts and agents.ts), picked per conversation.
 *
 * Claude Code is driven through the Agent SDK (the CLI binary is found or
 * downloaded by agents.ts). The ACP agents get the same editor tools over
 * MCP/HTTP (handleMcp, /mcp/editor) and the same brakes. Claude Code has
 * its own tools (files, terminal, web) plus the editor's tools, served
 * in-process over MCP: read/patch the project file (the same path the UI edits,
 * so every change shows up live and can be undone), screenshots of the edit
 * at any time or phrase, media import, renders, recursos, music and
 * HyperFrames animations.
 *
 * Autonomy with brakes: it acts without asking, except that deleting files
 * and changing anything outside the project, the recursos folder and its
 * memory files need the user's OK in the chat panel.
 *
 * Every message carries the exact edit time and what is on screen. The two
 * memories (global and project, see memory.ts) go into the system prompt.
 * Each conversation (each assistant's session id + what the panel shows) is
 * saved in <project>/.chris-cache/chats/<id>.json, and chat.json names the
 * open one; "new conversation" keeps the old ones in the history. A global
 * index next to settings.json lists the projects that have conversations, so
 * the history can show them all. Switching assistant hands the last messages
 * over to the new one (handoffText); "continue with…" starts a conversation
 * seeded with a summary of another one (conversationSummary).
 */
import {
  createSdkMcpServer,
  query as sdkQuery,
  tool,
  type CanUseTool,
  type Options,
  type PermissionResult,
  type SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { CACHE_DIR } from "../core/proxy.js";
import { cleanText, insertTranscribed, keptRanges, pauseCuts, type CutSuggestion, type TranscriptBundle } from "../core/transcript.js";
import { ProjectValidationError, type Project } from "../schema/project.js";
import { memoryForPrompt, type MemoryFiles } from "./memory.js";
import type { SkillInfo } from "./agent-skills.js";
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { AGENT_IDS, AGENTS, type AgentId, type AgentManager } from "./agents.js";
import { openAcpSession, runAcpTurn, setAcpModel, type AcpSessionState } from "./chat-acp.js";
import type {
  CatalogQuery,
  CatalogResult,
  RecursoCategory,
  ChatContext,
  ChatEffort,
  ChatEvent,
  ChatItem,
  ChatModelOption,
  ChatSessionInfo,
  ChatState,
  JobSummary,
} from "./types.js";
import { getLocale, localeEnglishName, t, tn } from "../i18n/index.js";

export const CHAT_MODELS: ChatModelOption[] = [
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", get note() { return t("chatSrv.noteSonnet"); } },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", get note() { return t("chatSrv.noteOpus"); } },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", get note() { return t("chatSrv.noteHaiku"); } },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", get note() { return t("chatSrv.noteFable"); } },
];

export const CHAT_EFFORTS: ChatState["efforts"] = [
  { id: "low", get label() { return t("chatSrv.effortLow"); } },
  { id: "medium", get label() { return t("chatSrv.effortMedium"); } },
  { id: "high", get label() { return t("chatSrv.effortHigh"); } },
  { id: "xhigh", get label() { return t("chatSrv.effortXhigh"); } },
  { id: "max", get label() { return t("chatSrv.effortMax"); } },
];

/** What the agent needs from the server. */
export interface ChatHost {
  dir(): string;
  projectFile(): string;
  project(): Project;
  /** Summary for the model: timeline, media, warnings. */
  describe(): unknown;
  /** Exact time + what is on screen at t (see core/describe-moment.ts). */
  moment(t: number): string[];
  /** Where a phrase is said (subtitles). */
  findPhrase(phrase: string): { index: number; time: number; text: string }[];
  /** The playhead as last saved by the editor. */
  playhead(): number;
  setProject(next: unknown): Promise<void>;
  importFiles(paths: string[]): Promise<string[]>;
  /** PNG of the edit at t (draft render). */
  frame(t: number): Promise<Buffer>;
  /** PNG of the editor window (desktop app only). */
  captureWindow?(): Promise<Buffer>;
  startRender(o: { draft: boolean; range?: { start: number; end: number } }): JobSummary;
  listRecursos(): Promise<unknown>;
  searchMusic(q: CatalogQuery): Promise<CatalogResult>;
  /** Downloads a catalog track into the recursos folder; returns its relative path there. */
  downloadMusic(id: string): Promise<string>;
  useRecurso(o: { path: string; category: RecursoCategory; where?: "start" | "end"; playhead: number }): Promise<{ clipId: string }>;
  /** Puts a HyperFrames composition on the timeline (or refreshes it). */
  addHyperframes(o: { path: string; start?: number; track?: string; duration?: number; role?: "tarja"; name?: string }): Promise<{ assetId: string; clipId?: string; status: string }>;
  /** Render state of the HyperFrames animations in the project. */
  hyperframesStatus(): Promise<unknown>;
  /** Agent Skills (ChrisCut's and, with Remotion installed, the official Remotion ones). */
  skills?(): SkillsHost;
  /** Starts transcribing a video (ElevenLabs) and analysing it (Claude) in the background. */
  startTranscription(assetId: string, o: { force?: boolean; language?: string }): Promise<JobSummary>;
  /** The stored transcript + analysis of an asset (null: none), and the transcription job running for it. */
  transcript(assetId: string): Promise<{ bundle: TranscriptBundle | null; job?: JobSummary }>;
  memoryFiles(): MemoryFiles;
  readMemory(): Promise<{ global: string; project: string }>;
  /** Folders the agent may change without asking (besides the project folder). */
  extraDirs(): string[];
  emit(ev: ChatEvent): void;
}

/** What the skill tools need from the editor. */
export interface SkillsHost {
  list(): Promise<SkillInfo[]>;
  read(name: string, file?: string): Promise<{ path: string; text?: string; files?: string[] }>;
  /** Remotion installed (the kit), and its official skills there. */
  remotion(): { installed: boolean; skills: boolean };
  /** Downloads the official skills into an installed kit that lacks them. */
  ensure(): Promise<void>;
}

/** Result of an editor tool, in MCP form. */
export interface ToolResult {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  isError?: boolean;
}

/**
 * Starts one agent turn. The default runs the real Claude Code CLI; tests pass
 * a scripted fake, which can call the editor's tools through `helpers`.
 */
export type AgentQuery = (
  params: { prompt: string; options: Options },
  helpers: { callTool(name: string, input: unknown): Promise<ToolResult> },
) => AsyncIterable<SDKMessage>;

export interface AgentRuntime {
  query?: AgentQuery;
  /** Path of the Claude Code binary (default: the one bundled with the SDK). */
  executable?: () => string | undefined;
  /** Environment of the CLI process (PATH with ffmpeg and hyperframes, API key when chosen…). */
  env?: () => Record<string, string>;
  /** The assistants (Claude Code binary, ACP agents). */
  agents?: AgentManager;
  /** Base URL of the editor's server: the editor's tools are served at <url>/mcp/editor for ACP agents. */
  serverUrl?: () => string | undefined;
}

// ------------------------------------------------------------------ tools

const PatchOp = z.object({
  op: z.enum(["replace", "add", "remove"]),
  path: z.string().startsWith("/"),
  value: z.unknown().optional(),
});

/** Applies RFC 6902 replace/add/remove operations to a copy. */
export function applyPatch(doc: unknown, ops: z.infer<typeof PatchOp>[]): unknown {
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
      if (parent === undefined || parent === null || typeof parent !== "object") throw new Error(`ops[${i}]: caminho inexistente: ${o.path}`);
    }
    if (Array.isArray(parent)) {
      const idx = key === "-" ? parent.length : Number(key);
      if (!Number.isInteger(idx) || idx < 0 || idx > parent.length || (o.op !== "add" && idx >= parent.length))
        throw new Error(`ops[${i}]: índice inválido: ${o.path}`);
      if (o.op === "add") parent.splice(idx, 0, o.value);
      else if (o.op === "replace") parent[idx] = o.value;
      else parent.splice(idx, 1);
    } else {
      const obj = parent as Record<string, unknown>;
      if (o.op !== "add" && !(key in obj)) throw new Error(`ops[${i}]: campo inexistente: ${o.path}`);
      if (o.op === "remove") delete obj[key];
      else obj[key] = o.value;
    }
  }
  return root;
}

function validationMessage(e: unknown): string {
  if (e instanceof ProjectValidationError) return `Projeto inválido, nada foi alterado:\n${e.issues.map((i) => `${i.path}: ${i.message}`).join("\n")}`;
  return (e as Error).message;
}

const text = (v: unknown): ToolResult => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });

interface ToolDef {
  description: string;
  shape: z.ZodRawShape;
  run(input: Record<string, unknown>): Promise<ToolResult>;
}

/** Name of the in-process MCP server: its tools reach the model as mcp__editor__<name>. */
export const EDITOR_SERVER = "editor";

function editorTools(h: ChatHost): Record<string, ToolDef> {
  return {
    get_project: {
      description:
        "Lê o arquivo do projeto aberto (.chris, em JSON; exatamente como está salvo) e um resumo: duração, avisos da timeline e informações das mídias. Releia antes de editar se não tiver certeza do estado atual: o usuário edita na interface enquanto vocês conversam.",
      shape: {},
      run: async () => text({ file: h.projectFile(), project: h.project(), summary: h.describe() }),
    },
    patch_project: {
      description:
        'Edita partes do arquivo do projeto (o JSON do .chris) com operações JSON Patch (RFC 6902: replace, add, remove; caminhos JSON Pointer, ex.: "/clips/2/start", "/clips/-" para acrescentar, "/subtitles/items/0/text"). Aplicado de uma vez e validado; se o resultado for inválido nada muda e o erro diz o campo. Prefira esta ferramenta para mudanças pontuais. A mudança aparece na hora na interface e o usuário pode desfazer.',
      shape: { ops: z.array(PatchOp).min(1) },
      run: async (i) => {
        await h.setProject(applyPatch(h.project(), i.ops as z.infer<typeof PatchOp>[]));
        return text({ ok: true, summary: h.describe() });
      },
    },
    update_project: {
      description: "Substitui o conteúdo inteiro do arquivo do projeto (o JSON do .chris; validado antes de salvar). Use para reestruturações grandes; para ajustes, use patch_project.",
      shape: { project: z.record(z.string(), z.unknown()) },
      run: async (i) => {
        await h.setProject(i.project);
        return text({ ok: true, summary: h.describe() });
      },
    },
    screenshot: {
      description:
        'Mostra como fica a edição (o vídeo final, em rascunho) em um instante, para você conferir algo. Diga o instante de um destes jeitos: time (segundos na timeline), frame (número do quadro na timeline, contando do 0, na taxa de quadros do projeto), phrase (um trecho de fala/legenda: usa o momento em que ela é dita) ou at="cursor" (a posição atual do cursor do usuário na timeline). Use sempre que precisar validar enquadramento, legendas, animações, chroma key etc. interface=true mostra também a janela do editor (só no app).',
      shape: {
        time: z.number().min(0).optional(),
        frame: z.number().int().min(0).optional(),
        phrase: z.string().min(1).optional(),
        at: z.enum(["cursor"]).optional(),
        interface: z.boolean().optional(),
      },
      run: async (i) => {
        let t: number;
        let note = "";
        if (typeof i.time === "number") t = i.time;
        else if (typeof i.frame === "number") t = i.frame / h.project().format.fps;
        else if (typeof i.phrase === "string") {
          const found = h.findPhrase(i.phrase);
          if (!found.length) return { isError: true, content: [{ type: "text", text: `A frase "${i.phrase}" não está nas legendas. Use time em segundos.` }] };
          t = found[0].time;
          note = ` (legenda ${found[0].index}: "${found[0].text}")` + (found.length > 1 ? `; também aparece em ${found.slice(1).map((f) => `${f.time.toFixed(2)} s`).join(", ")}` : "");
        } else t = h.playhead();
        const content: ToolResult["content"] = [];
        const png = await h.frame(t);
        content.push({ type: "image", data: png.toString("base64"), mimeType: "image/png" });
        if (i.interface && h.captureWindow) {
          const win = await h.captureWindow().catch(() => null);
          if (win) content.push({ type: "image", data: win.toString("base64"), mimeType: "image/png" });
        }
        content.push({ type: "text", text: `Quadro em ${t.toFixed(3)} s${note}.\n${h.moment(t).join("\n")}` });
        return { content };
      },
    },
    import_media: {
      description: "Adiciona arquivos de mídia (vídeo, imagem, áudio) do computador aos assets do projeto, por caminho absoluto. Devolve os ids criados.",
      shape: { paths: z.array(z.string().min(1)).min(1) },
      run: async (i) => text({ ids: await h.importFiles(i.paths as string[]) }),
    },
    add_hyperframes: {
      description:
        "Coloca uma animação HyperFrames (composição HTML: a pasta dela ou o caminho do index.html/composição .html) na timeline como um bloco, igual a um vídeo com fundo transparente. O editor renderiza a animação sozinho (em segundo plano) e refaz o render quando os arquivos mudam; chame de novo com o mesmo path depois de editar para atualizar já. start (s, padrão: cursor), track (id da trilha; padrão: uma trilha nova no topo), duration (padrão: a da composição), role=\"tarja\" para uma tarja de nome (as legendas animadas sobem enquanto ela aparece). Também aceita a pasta de uma animação de outro motor habilitado no editor (veja «Animation engines» nas instruções).",
      shape: {
        path: z.string().min(1),
        start: z.number().min(0).optional(),
        track: z.string().optional(),
        duration: z.number().positive().optional(),
        role: z.enum(["tarja"]).optional(),
        name: z.string().optional(),
      },
      run: async (i) => text(await h.addHyperframes(i as Parameters<ChatHost["addHyperframes"]>[0])),
    },
    list_skills: {
      description:
        "Lists the available Agent Skills (agentskills.io; in English, as published): ChrisCut's (how each animation engine works inside the editor) and the official skills of the engines enabled here. Each has a name, a description and a source. Read the right ones with read_skill before writing an animation.",
      shape: {},
      run: async () => {
        const sk = h.skills?.();
        if (!sk) return text({ skills: [] });
        const st = sk.remotion();
        let note: string | undefined;
        if (st.installed && !st.skills) {
          await sk.ensure().catch((e: Error) => {
            note = `The official Remotion skills could not be downloaded now (${e.message}); follow chriscut-remotion and the documentation at remotion.dev.`;
          });
        }
        return text({ skills: await sk.list(), ...(note ? { note } : {}) });
      },
    },
    read_skill: {
      description:
        "Reads an Agent Skill: without file, its SKILL.md; file is a path inside the skill's folder as its links write it (e.g. \"references/motion.md\", \"./references/format.md\", or a sibling skill's file such as \"../hyperframes/references/motion.md\"); a folder gives the list of its files. Follow the links the skill gives for the task, reading them here too.",
      shape: { name: z.string().min(1), file: z.string().optional() },
      run: async (i) => {
        const sk = h.skills?.();
        const { name, file } = i as { name: string; file?: string };
        if (!sk) return { content: [{ type: "text", text: "Sem skills neste editor." }], isError: true };
        if (sk.remotion().installed && !sk.remotion().skills) await sk.ensure().catch(() => {});
        const r = await sk.read(name, file);
        if (r.files) return text({ skill: name, folder: r.path, files: r.files });
        return { content: [{ type: "text", text: `<skill name="${name}" file="${r.path}">\n${r.text}\n</skill>` }] };
      },
    },
    hyperframes_status: {
      description: "Render state of the project's animations (ready, rendering, error with its message) and the variables each one declares (texts editable per clip: values in clips[].variables).",
      shape: {},
      run: async () => text(await h.hyperframesStatus()),
    },
    render_video: {
      description:
        "Começa um render em segundo plano (a interface mostra o progresso). draft=true é rápido, a partir dos proxies; draft=false é a qualidade final. start/end limitam o trecho. Só renderize em qualidade final quando o usuário pedir.",
      shape: { draft: z.boolean().default(true), start: z.number().min(0).optional(), end: z.number().positive().optional() },
      run: async (i) => {
        const { draft, start, end } = i as { draft: boolean; start?: number; end?: number };
        const range = start !== undefined || end !== undefined ? { start: start ?? 0, end: end ?? Number.MAX_SAFE_INTEGER } : undefined;
        const job = h.startRender({ draft: draft !== false, range });
        return text({ job: job.id, status: job.status, note: "O render roda em segundo plano; o usuário vê o progresso e o link do arquivo na interface." });
      },
    },
    list_recursos: {
      description:
        "Lista a pasta de recursos do usuário, compartilhada entre projetos: transições (vídeos com fundo verde/azul), logos (PNG), vinhetas e músicas já baixadas, com duração, resolução e licença.",
      shape: {},
      run: async () => text(await h.listRecursos()),
    },
    search_music: {
      description:
        'Busca músicas de fundo livres. provider "incompetech" (padrão): ~1.400 trilhas de Kevin MacLeod, CC BY 4.0; o resultado traz os ids de gênero e de clima (mood, ex.: "Uplifting", "Calming", "Epic") para filtrar. provider "openverse": músicas Creative Commons de vários artistas, busca em inglês funciona melhor; commercial=true exclui licenças NC. length: short (<1 min), medium (1–3 min), long (>3 min).',
      shape: {
        provider: z.enum(["incompetech", "openverse"]).default("incompetech"),
        q: z.string().optional(),
        genre: z.string().optional(),
        mood: z.string().optional(),
        length: z.enum(["short", "medium", "long"]).optional(),
        commercial: z.boolean().optional(),
        page: z.number().int().min(1).optional(),
      },
      run: async (i) => {
        const r = await h.searchMusic(i as unknown as CatalogQuery);
        return text({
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
        });
      },
    },
    use_music: {
      description:
        'Baixa uma música do catálogo (id de search_music) para Recursos/Músicas, se ainda não foi baixada, e a coloca como trilha de fundo: trilha "Música", do início ao fim do vídeo, volume 30% e fade de 2 s no fim. O crédito da licença fica no asset (campo credit).',
      shape: { id: z.string().min(1) },
      run: async (i) => {
        const p = await h.downloadMusic(i.id as string);
        const r = await h.useRecurso({ path: p, category: "musicas", playhead: h.playhead() });
        return text({ ok: true, recurso: p, clip: r.clipId, summary: h.describe() });
      },
    },
    transcribe_video: {
      description:
        "Transcreve um vídeo/áudio da biblioteca (asset) com a ElevenLabs, palavra por palavra e literal (com muletas, repetições e sons), e em seguida analisa a transcrição com o Claude, que sugere cortes (erros, repetições, hesitações, sons, falas fora do vídeo) e um texto limpo para legendas. Roda em segundo plano (a interface mostra o progresso); acompanhe com read_transcript. Se já existe transcrição válida, só refaz a análise que faltar; force=true transcreve de novo. language: código ISO (\"por\" para português) só se o usuário pedir; o padrão detecta sozinho.",
      shape: { asset: z.string().min(1), force: z.boolean().optional(), language: z.string().min(2).max(8).optional() },
      run: async (i) => {
        const job = await h.startTranscription(i.asset as string, { force: i.force as boolean | undefined, language: i.language as string | undefined });
        return text({ job: job.id, status: job.status, note: "Transcrevendo em segundo plano. Use read_transcript para ver o resultado quando terminar." });
      },
    },
    read_transcript: {
      description:
        "Lê a transcrição e a análise de um asset em forma compacta: as palavras numeradas (id, tempo no arquivo, texto literal; [som] para sons; ~~riscado~~ o que um corte sugerido tira), os cortes sugeridos (id, motivo, palavras, se vem ligado por padrão, nota), as pausas longas e o texto limpo resultante. Diz também se a transcrição ainda está rodando ou se a análise falhou.",
      shape: { asset: z.string().min(1), pauseMin: z.number().positive().optional() },
      run: async (i) => {
        const { bundle, job } = await h.transcript(i.asset as string);
        if (!bundle)
          return text(
            job
              ? `Ainda transcrevendo (${Math.round(job.progress * 100)}%${job.stage ? `, ${job.stage}` : ""}). Tente de novo daqui a pouco.`
              : `O asset "${i.asset}" ainda não foi transcrito: use transcribe_video.`,
          );
        return text(transcriptForModel(bundle, (i.pauseMin as number | undefined) ?? 5) + (job ? `\n\n(Uma nova análise está rodando: ${Math.round(job.progress * 100)}%.)` : ""));
      },
    },
    apply_transcript_cuts: {
      description:
        "Coloca o vídeo transcrito na timeline JÁ CORTADO (um clipe por trecho mantido, emendados, em uma trilha livre ou nova) e, com captions=true, cria as legendas com o texto limpo e os tempos de cada palavra (substitui as legendas que estiverem nesse trecho). Por padrão usa os cortes sugeridos que vêm ligados; enable/disable mudam cortes pelo id (\"c3\", ou \"p12\" para uma pausa). pauseMin: corta pausas maiores que isso (s; null desliga; padrão 5). pad: silêncio mantido em volta de cada corte (padrão 0.12 s). at: onde inserir na timeline (s; padrão: o cursor). SÓ use depois que o usuário aprovar os cortes.",
      shape: {
        asset: z.string().min(1),
        enable: z.array(z.string()).optional(),
        disable: z.array(z.string()).optional(),
        pauseMin: z.number().positive().nullable().optional(),
        pad: z.number().min(0).max(1).optional(),
        captions: z.boolean().default(true),
        at: z.number().min(0).optional(),
      },
      run: async (i) => {
        const { bundle } = await h.transcript(i.asset as string);
        if (!bundle) throw new Error(`O asset "${i.asset}" ainda não foi transcrito: use transcribe_video.`);
        const options = { pauseMin: i.pauseMin === undefined ? 5 : (i.pauseMin as number | null), pad: i.pad as number | undefined };
        const enable = new Set((i.enable as string[] | undefined) ?? []);
        const disable = new Set((i.disable as string[] | undefined) ?? []);
        // Every pause between words (any length) has an id "p<word>": those can be turned on or off too.
        const allPauses = pauseCuts(bundle.transcript, 0, options.pad);
        const known = new Set([...(bundle.analysis?.cuts ?? []).map((c) => c.id), ...allPauses.map((c) => c.id)]);
        const unknown = [...enable, ...disable].filter((id) => !known.has(id));
        if (unknown.length) throw new Error(`cortes desconhecidos: ${unknown.join(", ")} (veja os ids em read_transcript)`);
        const cuts: CutSuggestion[] = (bundle.analysis?.cuts ?? []).map((c) => ({ ...c, enabled: disable.has(c.id) ? false : enable.has(c.id) ? true : c.enabled }));
        for (const pc of allPauses) {
          if (disable.has(pc.id)) cuts.push({ ...pc, enabled: false });
          else if (enable.has(pc.id)) cuts.push(pc);
        }
        const at = (i.at as number | undefined) ?? h.playhead();
        const before = new Set(h.project().clips.map((c) => c.id));
        const next = insertTranscribed(h.project(), { assetId: i.asset as string, transcript: bundle.transcript, analysis: bundle.analysis, cuts, options, at, captions: i.captions !== false });
        await h.setProject(next);
        const added = next.clips.filter((c) => !before.has(c.id));
        const total = keptRanges(bundle.transcript, cuts, options).reduce((s, k) => s + k.end - k.start, 0);
        return text({
          ok: true,
          clips: added.map((c) => c.id),
          track: added[0]?.track,
          start: added[0]?.start,
          duration: Math.round(total * 100) / 100,
          removedSeconds: Math.round((bundle.transcript.duration - total) * 100) / 100,
          captions: i.captions !== false,
          summary: h.describe(),
        });
      },
    },
    use_recurso: {
      description:
        'Coloca um arquivo da pasta de recursos (path de list_recursos) na edição com o padrão da categoria: transição com chroma key verde centrada no corte mais perto do cursor; logo no canto superior direito durante o vídeo todo; vinheta no início (where="start") ou no fim (where="end"); música como trilha de fundo.',
      shape: {
        path: z.string().min(1),
        category: z.enum(["transicoes", "logos", "vinhetas", "musicas"]),
        where: z.enum(["start", "end"]).optional(),
      },
      run: async (i) => {
        const o = i as { path: string; category: RecursoCategory; where?: "start" | "end" };
        const r = await h.useRecurso({ ...o, playhead: h.playhead() });
        return text({ ok: true, clip: r.clipId, summary: h.describe() });
      },
    },
  };
}

/** Transcript + analysis as compact text for the model. */
export function transcriptForModel(b: TranscriptBundle, pauseMin = 5): string {
  const t = b.transcript;
  const a = b.analysis;
  const cuts = a?.cuts ?? [];
  const inCut = new Map<number, CutSuggestion>();
  for (const c of cuts) for (let i = c.from; i <= c.to; i++) inCut.set(i, c);
  const lines: string[] = [`asset "${t.assetId}": ${t.duration.toFixed(1)} s, idioma ${t.language || "?"}, ${t.words.length} palavras (ElevenLabs ${t.model}).`];
  lines.push("", "Palavras (id@início texto; ~~x~~ = tirada por um corte ligado, ~x~ = corte sugerido desligado):");
  const parts: string[] = [];
  for (const w of t.words) {
    const c = inCut.get(w.id);
    const label = w.type === "event" ? `[som] ${w.text}` : w.text;
    parts.push(`${w.id}@${w.start.toFixed(1)} ${c ? (c.enabled ? `~~${label}~~` : `~${label}~`) : label}`);
  }
  lines.push(parts.join(" | "));
  if (a) {
    lines.push("", `Cortes sugeridos (${cuts.length}):`);
    for (const c of cuts)
      lines.push(
        `- ${c.id} [${c.reason}] palavras ${c.from}–${c.to} (${c.start.toFixed(2)}–${c.end.toFixed(2)} s) ${c.enabled ? "ligado" : "desligado (duvidoso)"}: "${t.words
          .slice(c.from, c.to + 1)
          .map((w) => w.text)
          .join(" ")}"${c.note ? ` — ${c.note}` : ""}`,
      );
    if (a.summary) lines.push("", `Resumo da análise: ${a.summary}`);
  } else lines.push("", b.analysisError ? `A análise do Claude falhou: ${b.analysisError}` : "Ainda sem análise.");
  const pauses = pauseCuts(t, pauseMin);
  lines.push("", `Pausas maiores que ${pauseMin} s (${pauses.length}): ${pauses.map((p) => `${p.id} ${p.start.toFixed(1)}–${p.end.toFixed(1)} s`).join(", ") || "nenhuma"}.`);
  const enabled = cuts.filter((c) => c.enabled);
  const total = keptRanges(t, enabled, { pauseMin }).reduce((s, k) => s + k.end - k.start, 0);
  lines.push(`Com os cortes ligados e essas pausas: ${total.toFixed(1)} s de ${t.duration.toFixed(1)} s.`);
  lines.push("", `Texto limpo: ${cleanText(t, a, enabled)}`);
  return lines.join("\n");
}

// ------------------------------------------------------------------ prompt

const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "PROJECT-FORMAT.md");

/** How the prompt describes the open project file. */
function projectFileNote(file: string): string {
  return path.extname(file).toLowerCase() === ".chris"
    ? "um arquivo .chris é JSON puro em UTF-8, no formato do manual"
    : "projeto antigo, project.json: o mesmo formato JSON dos arquivos .chris";
}

function systemPrompt(h: ChatHost, memory: { global: string; project: string }): string {
  // Remotion is installed by the user: until then the assistant does not hear of it (prompt, manual, skills).
  const remotion = h.skills?.().remotion().installed ?? false;
  const manual = engineBlocks(existsSync(DOCS) ? readFileSync(DOCS, "utf8") : "", { remotion });
  const mf = h.memoryFiles();
  // The app's language: the user reads it in the interface, so the answers follow it.
  const lang = `\n## Idioma\n\nO aplicativo está em ${localeEnglishName()} (${getLocale()}). Responda ao usuário em ${localeEnglishName()}, a menos que ele escreva em outra língua; textos que você criar no vídeo (legendas, tarjas) seguem a língua do vídeo.\n`;
  return lang + `
# ChrisCut

Você é o Claude Code rodando dentro do ChrisCut, um editor de vídeo no computador do usuário (normalmente Windows). O usuário conversa com você pelo painel de chat do editor. Você tem autonomia: pode criar arquivos, rodar comandos, baixar coisas e usar a internet para cumprir o pedido. Apagar arquivos e mexer fora da pasta do projeto, da pasta de recursos e das suas memórias pedem a aprovação do usuário no painel (ele vê um pedido e clica em Permitir); se ele negar, siga sem aquilo.

## O projeto
- Pasta do projeto (diretório atual): ${h.dir()}
- Arquivo da edição: ${h.projectFile()} (${projectFileNote(h.projectFile())}; formato no manual abaixo).
- Edite a edição pelas ferramentas mcp__${EDITOR_SERVER}__* (patch_project, update_project…): elas validam, a mudança aparece na hora na timeline e no preview do usuário, e ele pode desfazer com Ctrl+Z. Não escreva ${path.basename(h.projectFile())} direto.
- O usuário também edita pela interface: releia (get_project) quando precisar do estado atual.
- Cada mensagem do usuário começa com um bloco <editor>: o tempo EXATO do cursor na timeline e o que está na tela nesse instante (clipes de cima para baixo, legenda, áudio), mais a seleção (clipe, legenda ou transição selecionada na timeline, com trilha e tempos), a trilha ativa (a camada em que o usuário está trabalhando) e o trecho marcado (I/O). "Aqui", "agora", "esse clipe", "nessa camada" e "este trecho" se referem a ele: o que você criar sem outra indicação vai para a trilha ativa, e "esse clipe" é o selecionado.
- Para validar algo visualmente, chame mcp__${EDITOR_SERVER}__screenshot quando achar necessário: por tempo (segundos), por número do quadro, por frase falada (legenda) ou na posição atual do cursor.
- Renders finais demoram: só chame render_video com draft=false quando o usuário pedir.
${enginesSection(h, remotion)}
## Animações HyperFrames
O comando \`hyperframes\` está disponível no terminal (CLI do HyperFrames: composições HTML + GSAP renderizadas em vídeo). Para criar ou baixar uma animação:
- crie em ${path.join(h.dir(), "animacoes", "<nome>")} (\`hyperframes init\`, ou escreva o index.html: elemento raiz com data-composition-id, data-width/data-height iguais ao tamanho do vídeo, data-duration; timeline GSAP pausada registrada em window.__timelines); para baixar blocos prontos: \`hyperframes catalog\` / \`hyperframes add <bloco>\`; \`hyperframes docs\` explica o formato;
- confira com \`hyperframes lint\` e, se quiser ver quadros, \`hyperframes snapshot\`;
- depois chame mcp__${EDITOR_SERVER}__add_hyperframes: a animação vira um bloco na timeline (vídeo com fundo transparente) e o editor cuida do render. Fundo transparente: não pinte o body.
- Som na animação: pode pôr efeitos sonoros e música dentro da composição com \`<audio src="sons/whoosh.mp3" data-start="0.5" data-duration="1.2" data-volume="0.8" data-fade-in="0.1" data-fade-out="0.3"></audio>\` (data-start em segundos da composição; data-duration opcional, sem ele toca até o fim do arquivo; data-playback-start pula o começo do arquivo; data-volume é ganho, 1 = original, até ~4; fades em segundos; \`loop\` repete). \`<video>\` com som também conta (\`muted\` silencia). O arquivo precisa estar dentro da pasta da animação (caminho relativo). O editor toca esses sons no preview e mistura na exportação junto com o volume, os fades e o mudo do clipe da animação, e a forma de onda aparece no bloco. Volume animado por GSAP e som gerado por script não entram.
- Textos editáveis por clipe (variáveis): quando um texto da animação deve mudar de um uso para outro (nome e cargo de uma tarja, título, número), declare a variável no elemento raiz e ligue o texto a ela: \`data-composition-variables='[{"id":"nome","type":"string","label":"Nome","default":"Ana Souza"}]'\` no elemento com data-composition-id e \`<h1 data-var-text="nome">Ana Souza</h1>\` (deixe o texto padrão dentro do elemento). Tipos: string, number, color, boolean, enum (options: [{value,label}]); \`var(--id)\` no CSS e \`data-var-src\` em img/vídeo também funcionam. Ids: letras, números, _ e -, começando com letra. Uma animação, vários clipes: cada clipe dá os seus valores em clips[].variables (ex.: patch_project com {"op":"add","path":"/clips/3/variables","value":{"nome":"João Lima","cargo":"Reitor"}}); id ausente usa o padrão. O usuário vê esses campos no inspetor (Textos / Variáveis) e cria variáveis digitando $nome num texto da sequência. O preview e o render usam os valores de cada clipe. Para trocar o texto de um clipe só, prefira variables a editar o HTML (o HTML vale para todos os clipes da animação).
- Legendas animadas: subtitles.style.animation
 escolhe a animação de todas as legendas que têm o tempo de cada palavra (subtitles.items[].words, vindas da transcrição): "palavra" (Destaque, o padrão: a palavra falada ganha a cor highlightColor), "subir" (Surgir), "maquina" (Máquina de escrever), "negrito" (Negrito na fala; dimOpacity apaga as outras), "karaoke" (Karaokê), "caixa" (Caixa na palavra; boxColor), "foco" (Palavra em foco; emphasisScale) ou "none". Legendas sem words ficam paradas. O preview, os rascunhos e o render mostram a mesma animação. Estilo padrão: Work Sans, destaque #FC831E, contorno #0D2428. Legendas com "clip" estão vinculadas a esse clipe (movem, cortam e somem junto); tirar o "clip" desvincula. Para tempos por palavra sem a ElevenLabs: \`hyperframes transcribe <vídeo>\` gera tempos por palavra; converta para o tempo da timeline e grave em subtitles.items[].words.
- Dissolve: transitionIn/transitionOut { type: "dissolve", duration, cross }. cross: true faz a fusão com o clipe encostado naquela ponta; cross: false aparece/some do transparente mesmo que outro clipe encoste depois. Para uma fusão entre dois clipes, ponha cross: true no transitionIn do clipe da direita.

${skillsSection(remotion)}
## Transcrição e cortes automáticos
Para vídeos falados (entrevistas, depoimentos, aulas), você pode transcrever e sugerir cortes:
1. mcp__${EDITOR_SERVER}__transcribe_video (asset da biblioteca): a ElevenLabs transcreve palavra por palavra (literal, com muletas e sons) e o Claude sugere cortes (erros, repetições — fica a última tentativa boa —, hesitações, sons, falas fora do vídeo) e o texto limpo. Roda em segundo plano; precisa de uma chave da ElevenLabs em ⚙ Configurações → Transcrição (se faltar, explique isso ao usuário).
2. mcp__${EDITOR_SERVER}__read_transcript: veja a transcrição, os cortes (ids c1, c2…; pausas p<id da palavra antes>) e o texto limpo. Apresente ao usuário um resumo claro dos cortes sugeridos (o que sai e por quê, quanto tempo sobra).
3. SEMPRE peça a aprovação do usuário antes de inserir. Ele também pode revisar tudo na tela Transcrição, ligando e desligando cada corte.
4. Com o OK, mcp__${EDITOR_SERVER}__apply_transcript_cuts insere o vídeo já cortado na timeline (com legendas palavra por palavra, se ele quiser), respeitando os cortes que ele ligou ou desligou.

## Memórias
Você tem duas memórias permanentes, arquivos Markdown que o usuário também vê e edita nas Configurações:
- Global (vale para todos os projetos): ${mf.global}
- Deste projeto: ${mf.project}
Quando perceber uma preferência duradoura do usuário (estilo, cores, jeito de editar, nomes), ou ele pedir "lembre que…", anote na memória certa editando o arquivo (crie se não existir). Decisões e fatos deste vídeo vão na do projeto. Mantenha curtas, em tópicos, sem repetir; corrija o que mudou. Não anote o que já está no arquivo do projeto.

<memoria-global>
${memoryForPrompt(memory.global)}
</memoria-global>

<memoria-do-projeto>
${memoryForPrompt(memory.project)}
</memoria-do-projeto>

## Como responder
Faça o que foi pedido e, ao terminar, diga em poucas frases o que mudou (tempos e ids ajudam o usuário a achar na timeline). Para música de fundo, transições, logos e vinhetas, use os recursos (list_recursos, use_recurso) e o catálogo de músicas livres (search_music, use_music); com música CC BY, lembre o usuário do crédito (botão "Créditos" na aba Mídia).

# Manual do arquivo do projeto (.chris)

${manual}`;
}

/**
 * Keeps the parts of a text written for an engine only while it is on:
 * `<!-- engine:remotion -->…<!-- /engine:remotion -->` blocks (the manual)
 * vanish when Remotion is not installed.
 */
export function engineBlocks(text: string, on: Record<string, boolean>): string {
  return text.replace(/<!-- engine:([\w-]+) -->([\s\S]*?)<!-- \/engine:\1 -->\n?/g, (_m, e: string, body: string) => (on[e] === false ? "" : body));
}

/** The animation engines the assistant can use, and which one fits each job (the user's choice always wins). */
function enginesSection(h: ChatHost, remotion: boolean): string {
  const anim = path.join(h.dir(), "animacoes", "<name>");
  const engines = [
    `- **HyperFrames** (always available): HTML + CSS + GSAP compositions in ${anim}/index.html, with the \`hyperframes\` CLI. Skills: \`chriscut-hyperframes\` first, then the official \`hyperframes\`, \`hyperframes-cli\` and \`media-use\`.`,
    ...(remotion
      ? [`- **Remotion** (installed by the user): React components in ${anim}/ with a remotion.chris.json. Skills: \`chriscut-remotion\` first, then the official \`remotion-best-practices\` and the files it links to.`]
      : []),
  ];
  const fit = [
    "- Plain editing (cuts, order, trims, speed, dissolves between clips, zoom/position/opacity keyframes on a video, chroma key, volume, music, resources, subtitles and their word-by-word animation, transcription cuts): the editor itself, through the mcp__" + EDITOR_SERVER + "__* tools. No animation engine needed.",
    "- Motion graphics over the video (lower thirds, titles, kinetic type, callouts, end cards, logo stings, transitions, charts and numbers, social overlays): HyperFrames by default — it is always there, the ~450 ready-made blocks of its registry (`hyperframes catalog`) cover most of them, and its HTML stays editable in the sequence editor.",
    "- Anything that starts from the web (a web page, a site, HTML/CSS you were given, a design written in HTML, a page to capture with `hyperframes capture <url>`): HyperFrames, which renders HTML as it is.",
    ...(remotion
      ? [
          "- Anything that starts from React (existing React or Remotion components or code, a design system in React), or an animation driven by data and typed props (many variants of the same graphic from a zod schema, generated from lists or JSON), or that needs @remotion/* packages (shapes, paths, transitions, noise, motion blur): Remotion.",
          "- When both fit, prefer HyperFrames for quick overlays edited by hand, and Remotion for component logic and data-driven variants. Say which one you chose and why in one line.",
        ]
      : []),
    "- If the user names a technology, use it, even when another would fit better (you may mention the trade-off in one line). If it is not available in this editor, say so and offer the closest one that is; animation engines that are not listed above are not enabled here.",
  ];
  return `
## Animation engines and which tool to use
${engines.join("\n")}

Choose by what the user wants:
${fit.join("\n")}
`;
}

/** How to read the Agent Skills (only the enabled engines' are named). */
function skillsSection(remotion: boolean): string {
  return `## Skills (Agent Skills)
You have skills in the open Agent Skills format (agentskills.io), the same for any assistant, in English as published: mcp__${EDITOR_SERVER}__list_skills lists them (name, description, source) and mcp__${EDITOR_SERVER}__read_skill reads a SKILL.md or a file it links to (the skill's relative links work as \`file\`). Read on demand, only what the request needs.
- HyperFrames animation (create, change, fix): read \`chriscut-hyperframes\` first (how HyperFrames works inside ChrisCut: folder, CLI commands that apply, what the sequence editor can edit; it wins where it disagrees with the others), then the official \`hyperframes\` and the references it points to for the task (\`hyperframes-cli\` for commands, \`media-use\` for media). Do not run the official skills' preview, render, Studio, cloud, account, telemetry or skills-install commands: here the preview and the render belong to the editor.${
    remotion
      ? `
- Remotion animation (create, change, fix): read \`chriscut-remotion\` first (folder, available packages, what the sequence editor can edit; it wins where it disagrees), then the official \`remotion-best-practices\` and the files it links to for the task. Do not run the Studio, render, install or upgrade commands the official skills mention.`
      : ""
  }
`;
}

/** What the user has selected in the timeline and which track is active, for "aqui" / "esse clipe" requests. */
export function selectionLines(p: Project, c: ChatContext | undefined): string[] {
  const out: string[] = [];
  const trackName = (id: string) => {
    const i = p.tracks.findIndex((t) => t.id === id);
    const t = p.tracks[i];
    return t ? `"${t.id}"${t.name ? ` (${t.name})` : ""}, camada ${p.tracks.length - i} de ${p.tracks.length} contando de baixo` : `"${id}"`;
  };
  const clipLine = (id: string) => {
    const cl = p.clips.find((x) => x.id === id);
    if (!cl) return `clipe "${id}"`;
    const asset = p.assets.find((a) => a.id === cl.asset);
    const end = cl.duration !== undefined ? cl.start + cl.duration : cl.out !== undefined ? cl.start + cl.out - cl.in : undefined;
    return `clipe "${cl.id}"${cl.name ? ` "${cl.name}"` : ""} (${({ video: "vídeo", image: "imagem", audio: "áudio", hyperframes: "animação HyperFrames", remotion: "animação Remotion" } as Record<string, string>)[asset?.type ?? ""] ?? "?"} "${asset?.name ?? asset?.path ?? cl.asset}", trilha ${trackName(cl.track)}, ${cl.start.toFixed(3)}${end !== undefined ? `–${end.toFixed(3)}` : ""} s)`;
  };
  const s = c?.selection as { kind?: string; id?: string; index?: number; clipId?: string; side?: string } | null | undefined;
  if (s?.kind === "clip" && s.id) out.push(`seleção: ${clipLine(s.id)}`);
  else if (s?.kind === "subtitle" && s.index !== undefined) {
    const it = p.subtitles.items[s.index];
    out.push(`seleção: legenda ${s.index} ("${it?.text ?? ""}", ${it?.start.toFixed(3)}–${it?.end.toFixed(3)} s${it?.clip ? `, vinculada ao clipe "${it.clip}"` : ""})`);
  } else if (s?.kind === "subtitles") out.push("seleção: a faixa de legendas (estilo de todas)");
  else if (s?.kind === "transition" && s.clipId) out.push(`seleção: transição ${s.side === "in" ? "de entrada" : "de saída"} do ${clipLine(s.clipId)}`);
  else out.push("seleção: nenhuma");
  out.push(c?.activeTrack ? `trilha ativa: ${trackName(c.activeTrack)}` : "trilha ativa: nenhuma");
  out.push(...sequenceLines(c?.sequence));
  return out;
}

/** The animation open in the sequence editor: "this element", "here" and "this frame" refer to it while it is open. */
export function sequenceLines(s: ChatContext["sequence"]): string[] {
  if (!s) return [];
  const name = s.engine === "remotion" ? "Remotion" : "HyperFrames";
  const out = [
    `open sequence: the ${name} animation of clip "${s.clipId ?? "?"}" (asset "${s.assetId}", file ${s.file}); the user is editing inside it, so "here", "this frame" and "this element" refer to it`,
    `sequence playhead: ${s.time.toFixed(3)} s of the composition (frame ${s.frame} at ${s.fps} fps)`,
  ];
  const e = s.element;
  if (e) {
    const what = [`"${e.label ?? e.id}"`, `<${e.tag}>`, e.id !== e.label ? `id "${e.id}"` : "", e.text ? `text "${e.text}"` : "", `${e.start.toFixed(3)}${e.duration !== null ? `–${(e.start + e.duration).toFixed(3)}` : ""} s`];
    if (e.keyframe !== undefined) what.push(`keyframe at ${e.keyframe.toFixed(3)} s selected`);
    if (e.code) what.push(`code ${e.code.file}:${e.code.line}`);
    if (e.readOnly) what.push(`locked in the sequence: ${e.readOnly}`);
    out.push(`element selected in the sequence: ${what.filter(Boolean).join(", ")}`);
  } else out.push("element selected in the sequence: none");
  return out;
}

function contextBlock(h: ChatHost, c: ChatContext | undefined): string {
  const p = h.project();
  const t = c?.time ?? h.playhead();
  const lines = h.moment(t);
  lines.push(...selectionLines(p, c));
  if (c?.marks && (c.marks.in !== undefined || c.marks.out !== undefined))
    lines.push(`trecho marcado: ${c.marks.in?.toFixed(3) ?? "início"} s → ${c.marks.out?.toFixed(3) ?? "fim"} s`);
  return `<editor>\n${lines.join("\n")}\n</editor>\n\n`;
}

// ------------------------------------------------------------------ permissions

const READ_ONLY_TOOLS = new Set(["Read", "Glob", "Grep", "LS", "WebFetch", "WebSearch", "TodoWrite", "NotebookRead", "Task", "Agent", "Skill", "ToolSearch", "AskUserQuestion", "BashOutput", "KillShell", "Monitor"]);
const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
/** Commands that delete files (bash, cmd and PowerShell spellings). */
const DELETES = /(^|[\s;&|(`])(rm|rmdir|del|erase|rd|unlink|shred|Remove-Item|ri)(\s|$)|git\s+clean|\bfind\b[^|]*-delete|Clear-Content|\bformat\s+[a-z]:/i;

function inside(file: string, dirs: string[]): boolean {
  const f = path.resolve(file).toLowerCase();
  return dirs.some((d) => {
    const r = path.relative(path.resolve(d).toLowerCase(), f);
    return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
  });
}

/** null: allowed; otherwise what to ask the user. */
export function needsApproval(toolName: string, input: Record<string, unknown>, allowed: string[], blockedPath?: string): string | null {
  if (toolName.startsWith(`mcp__${EDITOR_SERVER}__`) || READ_ONLY_TOOLS.has(toolName)) return null;
  if (WRITE_TOOLS.has(toolName)) {
    const file = String(input.file_path ?? input.notebook_path ?? blockedPath ?? "");
    return file && !inside(file, allowed) ? t("chatSrv.permFile", { file: file }) : null;
  }
  if (SHELL_TOOLS.has(toolName)) {
    const cmd = String(input.command ?? "");
    if (DELETES.test(cmd)) return t("chatSrv.permDelete", { cmd: cmd });
    if (blockedPath && !inside(blockedPath, allowed)) return t("chatSrv.permOutside", { blockedPath: blockedPath, cmd: cmd });
    return null;
  }
  if (blockedPath && !inside(blockedPath, allowed)) return t("chatSrv.permTool", { toolName: toolName, blockedPath: blockedPath });
  return null;
}

// ------------------------------------------------------------------ session

interface Saved {
  version: 2;
  /** Conversation id (file name in chats/). */
  id?: string;
  created?: number;
  updated?: number;
  model: string;
  effort: ChatEffort;
  items: ChatItem[];
  /** Claude Code session, resumed on the next message. */
  sessionId?: string;
  /** Assistant of the conversation (default claude). */
  agent?: AgentId;
  /** ACP sessions and chosen models, by agent. */
  acp?: Partial<Record<AgentId, { sessionId?: string; model?: string }>>;
  /** Index of the first item the current assistant has not seen (after a switch). */
  handoffFrom?: number;
}

/** Pointer to the open conversation: <project>/.chris-cache/chat.json. */
interface Pointer {
  version: 3;
  current: string;
}

/** A project that has conversations (global index, chat-projects.json). */
interface IndexedProject {
  dir: string;
  name: string;
  updated: number;
}

const CHATS_DIR = "chats";
const INDEX_FILE = "chat-projects.json";
const ID_RE = /^[a-z0-9-]{6,64}$/;

function newId(): string {
  return `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
}

/** Title for the history: the first message, shortened. */
function titleOf(items: ChatItem[]): string {
  const first = items.find((i) => i.kind === "user") as { text: string } | undefined;
  const s = items.find((i) => i.kind === "summary") as Extract<ChatItem, { kind: "summary" }> | undefined;
  const text = (first?.text ?? s?.goal ?? "").replace(/\s+/g, " ").trim();
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

/**
 * Summary of a conversation for another assistant to continue it: the person's
 * first request, what was done (the editor's tools that ran) and the last messages.
 */
export function conversationSummary(items: ChatItem[], from: string, project?: string): Extract<ChatItem, { kind: "summary" }> {
  const prior = items.find((i) => i.kind === "summary") as Extract<ChatItem, { kind: "summary" }> | undefined;
  const first = items.find((i) => i.kind === "user") as { text: string } | undefined;
  const done = [...(prior?.done ?? [])];
  for (const it of items) if (it.kind === "tool" && it.status === "ok" && !done.includes(it.summary)) done.push(it.summary);
  const recent: { who: "user" | "assistant"; text: string }[] = [];
  for (const it of items)
    if (it.kind === "user") recent.push({ who: "user", text: it.text.slice(0, 600) });
    else if (it.kind === "assistant" && it.text.trim()) recent.push({ who: "assistant", text: it.text.slice(0, 600) });
  return {
    kind: "summary",
    from,
    ...(project ? { project } : {}),
    goal: (prior?.goal ?? first?.text ?? "").slice(0, 800),
    done: done.slice(-25),
    recent: recent.slice(-6),
  };
}

/** The last messages of the conversation, for an assistant that joins it (switch of assistant). */
export function handoffText(items: ChatItem[], from: number, agentName: (id: string) => string): string {
  const lines: string[] = [];
  for (const it of items.slice(0, from).slice(-16)) {
    if (it.kind === "summary") {
      lines.push(`Resumo da conversa anterior (com ${agentName(it.from)}${it.project ? `, no projeto "${it.project}"` : ""}):`);
      if (it.goal) lines.push(`- Pedido inicial da pessoa: ${it.goal}`);
      if (it.done.length) lines.push(`- O que já foi feito no editor:\n${it.done.map((d) => `  • ${d}`).join("\n")}`);
      for (const r of it.recent) lines.push(`${r.who === "user" ? "Pessoa" : "Assistente"}: ${r.text}`);
      lines.push("(fim do resumo)");
    } else if (it.kind === "user") lines.push(`Pessoa: ${it.text.slice(0, 800)}`);
    else if (it.kind === "assistant" && it.text.trim()) lines.push(`Assistente: ${it.text.slice(0, 800)}`);
    else if (it.kind === "tool") lines.push(`(ferramenta: ${it.summary.slice(0, 120)})`);
  }
  return lines.length
    ? `[Esta conversa começou com outro assistente. Últimas mensagens, para você continuar de onde parou (o estado atual do projeto está no arquivo; releia se precisar):\n${lines.join("\n")}]\n\n`
    : "";
}

export class ChatSession {
  private items: ChatItem[] = [];
  private sessionId: string | undefined;
  private model = CHAT_MODELS[0].id;
  private effort: ChatEffort = "medium";
  private abort: AbortController | null = null;
  private loaded = false;
  private readonly tools: Record<string, ToolDef>;
  /** Permission requests waiting for the user. */
  private pending = new Map<string, (allow: boolean) => void>();
  private nextPermission = 1;
  private agent: AgentId = "claude";
  private acpSaved: Partial<Record<AgentId, { sessionId?: string; model?: string }>> = {};
  private acp: AcpSessionState | null = null;
  private handoffFrom: number | undefined;
  /** Open conversation (its file in chats/). */
  private id = newId();
  private created = Date.now();
  /** Token of the editor's MCP server over HTTP (ACP agents). */
  readonly mcpToken = randomBytes(24).toString("hex");

  constructor(
    private readonly host: ChatHost,
    private readonly runtime: AgentRuntime = {},
    /** Model and effort for conversations without a saved choice (user settings). */
    private readonly defaults: () => { model: string; effort: ChatEffort; agent?: AgentId } = () => ({ model: CHAT_MODELS[0].id, effort: "medium" }),
  ) {
    // "At the cursor": the time sent with the message, unless the saved playhead moved since
    // (project.editor.playhead is written by the page with a delay, so right after a seek it is stale).
    this.tools = editorTools({
      ...host,
      playhead: () => {
        const saved = host.playhead();
        return this.cursor && saved === this.cursor.savedAtSend ? this.cursor.time : saved;
      },
    });
  }

  /** Cursor time sent with the current message, and the saved playhead at that moment. */
  private cursor: { time: number; savedAtSend: number } | null = null;

  private get pointerFile(): string {
    return path.join(this.host.dir(), CACHE_DIR, "chat.json");
  }
  private chatsDir(dir = this.host.dir()): string {
    return path.join(dir, CACHE_DIR, CHATS_DIR);
  }
  private chatFile(id: string, dir = this.host.dir()): string {
    if (!ID_RE.test(id)) throw new Error(t("chatSrv.noSession"));
    return path.join(this.chatsDir(dir), `${id}.json`);
  }
  private get indexFile(): string {
    return path.join(path.dirname(this.host.memoryFiles().global), INDEX_FILE);
  }
  private projectName(): string {
    const f = this.host.projectFile();
    return path.basename(f, path.extname(f)) === "project" ? path.basename(path.dirname(f)) : path.basename(f, path.extname(f));
  }

  /** Clears the in-memory conversation (defaults for a new one). */
  private blank(): void {
    this.items = [];
    this.sessionId = undefined;
    this.closeAcp();
    this.acpSaved = {};
    this.handoffFrom = undefined;
    this.id = newId();
    this.created = Date.now();
    const d = this.defaults();
    this.agent = d.agent && AGENT_IDS.includes(d.agent) ? d.agent : "claude";
    if (CHAT_MODELS.some((m) => m.id === d.model)) this.model = d.model;
    if (CHAT_EFFORTS.some((e) => e.id === d.effort)) this.effort = d.effort;
  }

  /** Puts a saved conversation in memory. */
  private apply(s: Saved | { version: 1; items: ChatItem[]; model: string; effort: ChatEffort }): void {
    this.items = s.items ?? [];
    if (s.version === 2) {
      this.sessionId = s.sessionId;
      if (s.agent && AGENT_IDS.includes(s.agent)) this.agent = s.agent;
      this.acpSaved = s.acp ?? {};
      this.handoffFrom = s.handoffFrom;
      if (s.id && ID_RE.test(s.id)) this.id = s.id;
      if (s.created) this.created = s.created;
    }
    if (CHAT_MODELS.some((m) => m.id === s.model)) this.model = s.model;
    if (CHAT_EFFORTS.some((e) => e.id === s.effort)) this.effort = s.effort;
    // A request left open when the editor closed cannot be answered anymore.
    this.items = this.items.map((it) => (it.kind === "permission" && it.status === "pending" ? { ...it, status: "denied" } : it));
  }

  async load(): Promise<void> {
    this.loaded = true;
    this.blank();
    try {
      const p = JSON.parse(await readFile(this.pointerFile, "utf8")) as Pointer | Saved | { version: 1; items: ChatItem[]; model: string; effort: ChatEffort };
      if (p.version === 3) this.apply(JSON.parse(await readFile(this.chatFile(p.current), "utf8")) as Saved);
      else {
        // Before the history: chat.json held the one conversation. It becomes the first one in chats/.
        this.apply(p);
        if (this.items.length) await this.save();
      }
    } catch {
      /* no saved chat */
    }
  }

  private async save(): Promise<void> {
    if (this.acp) this.acpSaved[this.acp.agent] = { ...this.acpSaved[this.acp.agent], sessionId: this.acp.sessionId };
    const updated = Date.now();
    const s: Saved = {
      version: 2,
      id: this.id,
      created: this.created,
      updated,
      model: this.model,
      effort: this.effort,
      items: this.items,
      sessionId: this.sessionId,
      agent: this.agent,
      acp: this.acpSaved,
      handoffFrom: this.handoffFrom,
    };
    await mkdir(this.chatsDir(), { recursive: true });
    await writeFile(this.chatFile(this.id), JSON.stringify(s), "utf8");
    await writeFile(this.pointerFile, JSON.stringify({ version: 3, current: this.id } satisfies Pointer), "utf8");
    if (this.items.length) await this.index(updated).catch(() => {});
  }

  /** Records this project in the global index of projects with conversations. */
  private async index(updated: number): Promise<void> {
    const list = await this.readIndex();
    const dir = this.host.dir();
    const next = [{ dir, name: this.projectName(), updated }, ...list.filter((p) => p.dir !== dir)].slice(0, 200);
    await mkdir(path.dirname(this.indexFile), { recursive: true });
    // Written beside and renamed: other editors (and their windows) read this file at any time.
    const tmp = `${this.indexFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(tmp, JSON.stringify(next), "utf8");
    await rename(tmp, this.indexFile);
  }
  private async readIndex(): Promise<IndexedProject[]> {
    try {
      const v = JSON.parse(await readFile(this.indexFile, "utf8")) as IndexedProject[];
      if (!Array.isArray(v)) return [];
      const seen = new Set<string>();
      return v.filter((p) => typeof p?.dir === "string" && !seen.has(path.resolve(p.dir)) && !!seen.add(path.resolve(p.dir)));
    } catch {
      return [];
    }
  }

  /** Saved conversations of a project folder, newest first (empty ones left out). */
  private async sessionsIn(dir: string, name: string, here: boolean): Promise<ChatSessionInfo[]> {
    let files: string[];
    try {
      files = (await readdir(this.chatsDir(dir))).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    const out: ChatSessionInfo[] = [];
    for (const f of files) {
      try {
        const s = JSON.parse(await readFile(path.join(this.chatsDir(dir), f), "utf8")) as Saved;
        const id = s.id ?? f.slice(0, -5);
        const current = here && id === this.id;
        const items = current ? this.items : s.items ?? [];
        if (!items.length) continue;
        const agent = current ? this.agent : s.agent && AGENT_IDS.includes(s.agent) ? s.agent : "claude";
        const agents = new Set<AgentId>([agent, ...(Object.keys(s.acp ?? {}) as AgentId[]).filter((a) => AGENT_IDS.includes(a))]);
        if (s.sessionId) agents.add("claude");
        out.push({
          id,
          title: titleOf(items),
          agent,
          agents: AGENT_IDS.filter((a) => agents.has(a)),
          updated: s.updated ?? 0,
          messages: items.filter((i) => i.kind === "user").length,
          current,
          project: { dir, name, here },
        });
      } catch {
        /* unreadable file: skipped */
      }
    }
    return out.sort((a, b) => Number(b.current) - Number(a.current) || b.updated - a.updated);
  }

  /** The history: this project's conversations, or every project's (global index). */
  async sessions(scope: "project" | "all" = "project"): Promise<ChatSessionInfo[]> {
    if (!this.loaded) await this.load();
    const here = this.host.dir();
    const mine = await this.sessionsIn(here, this.projectName(), true);
    if (scope === "project") return mine;
    const others: ChatSessionInfo[] = [];
    for (const p of await this.readIndex()) {
      if (path.resolve(p.dir) === path.resolve(here) || !existsSync(p.dir)) continue;
      others.push(...(await this.sessionsIn(p.dir, p.name, false)));
    }
    return [...mine, ...others.sort((a, b) => b.updated - a.updated)];
  }

  /** Reads a conversation of this project or of another indexed project. */
  private async readSession(id: string, dir?: string): Promise<Saved> {
    const from = dir ?? this.host.dir();
    if (dir && path.resolve(dir) !== path.resolve(this.host.dir()) && !(await this.readIndex()).some((p) => path.resolve(p.dir) === path.resolve(dir)))
      throw new Error(t("chatSrv.noSession"));
    try {
      return JSON.parse(await readFile(this.chatFile(id, from), "utf8")) as Saved;
    } catch {
      throw new Error(t("chatSrv.noSession"));
    }
  }

  private async switched(): Promise<ChatState> {
    await this.save();
    const st = await this.state();
    this.host.emit({ op: "state", state: st });
    return st;
  }

  /**
   * Opens a conversation from the history. One of this project is resumed as it was;
   * one of another project is copied here and the assistant gets its last messages
   * (its own session belongs to the other folder).
   */
  async open(id: string, dir?: string): Promise<ChatState> {
    if (!this.loaded) await this.load();
    if (this.abort) throw new Error(t("chatSrv.waitSwitch"));
    const s = await this.readSession(id, dir);
    const other = !!dir && path.resolve(dir) !== path.resolve(this.host.dir());
    if (!other && id === this.id) return this.state();
    if (this.items.length) await this.save();
    this.blank();
    this.apply(s);
    if (other) {
      this.id = newId();
      this.created = Date.now();
      this.sessionId = undefined;
      for (const v of Object.values(this.acpSaved)) if (v) delete v.sessionId;
      this.handoffFrom = this.items.length;
    }
    return this.switched();
  }

  /** A new conversation with another assistant (or the same), seeded with a summary of this one. */
  async continueWith(id: string, agent: string, dir?: string): Promise<ChatState> {
    if (!this.loaded) await this.load();
    if (this.abort) throw new Error(t("chatSrv.waitSwitch"));
    if (!AGENT_IDS.includes(agent as AgentId)) throw new Error(`assistente desconhecido: ${agent}`);
    const s = id === this.id && !dir ? null : await this.readSession(id, dir);
    const items = s ? s.items ?? [] : this.items;
    const from = (s ? s.agent : this.agent) ?? "claude";
    const other = !!dir && path.resolve(dir) !== path.resolve(this.host.dir());
    const project = other ? (await this.readIndex()).find((p) => path.resolve(p.dir) === path.resolve(dir!))?.name : undefined;
    if (!items.length) throw new Error(t("chatSrv.noSession"));
    if (this.items.length) await this.save();
    this.blank();
    this.agent = agent as AgentId;
    this.items = [conversationSummary(items, from, project)];
    this.handoffFrom = 1;
    return this.switched();
  }

  /** Deletes a conversation of this project (the open one: a new one starts). */
  async remove(id: string): Promise<ChatState> {
    if (!this.loaded) await this.load();
    if (id === this.id) {
      if (this.abort) throw new Error(t("chatSrv.waitSwitch"));
      this.blank();
    }
    await rm(this.chatFile(id), { force: true });
    return this.switched();
  }

  async state(): Promise<ChatState> {
    if (!this.loaded) await this.load();
    const agents = this.runtime.agents
      ? (await this.runtime.agents.list()).map((a) => ({ id: a.id, name: a.name, vendor: a.vendor, ready: a.ready }))
      : [{ id: "claude" as const, name: "Claude", vendor: "Anthropic", ready: true }];
    if (this.agent === "claude")
      return { items: this.items, busy: !!this.abort, model: this.model, effort: this.effort, models: CHAT_MODELS, efforts: CHAT_EFFORTS, agent: this.agent, agents };
    const acp = this.acp?.agent === this.agent ? this.acp : null;
    const model = this.acpSaved[this.agent]?.model ?? acp?.currentModel ?? "";
    const models = acp?.models.length ? acp.models : model ? [{ id: model, label: model, note: "" }] : [];
    return { items: this.items, busy: !!this.abort, model, effort: this.effort, models, efforts: [], agent: this.agent, agents };
  }

  /** Starts the ACP agent ahead of the first message (to learn its models). */
  async prepare(): Promise<ChatState> {
    if (!this.loaded) await this.load();
    if (this.agent !== "claude" && !this.abort) {
      try {
        await this.ensureAcp();
      } catch {
        /* reported on send */
      }
    }
    return this.state();
  }

  private closeAcp(): void {
    this.acp?.conn.close();
    this.acp = null;
  }

  private async ensureAcp(): Promise<AcpSessionState> {
    if (this.acp && this.acp.agent === this.agent && this.acp.conn.alive) return this.acp;
    this.closeAcp();
    const agents = this.runtime.agents;
    if (!agents) throw new Error(t("chatSrv.noAgents"));
    const st = await openAcpSession(this.acpHost(), this.acpSaved[this.agent] ?? {});
    this.acp = st;
    this.acpSaved[this.agent] = { ...this.acpSaved[this.agent], sessionId: st.sessionId };
    await this.save().catch(() => {});
    return st;
  }

  private acpHost() {
    const base = this.runtime.serverUrl?.();
    return {
      agents: this.runtime.agents!,
      agent: this.agent,
      cwd: this.host.dir(),
      env: this.runtime.env?.() ?? {},
      mcp: base ? { url: `${base}/mcp/editor`, token: this.mcpToken } : undefined,
      push: (it: ChatItem) => this.push(it),
      update: (i: number, it: ChatItem) => this.update(i, it),
      append: (i: number, d: string) => this.append(i, d),
      item: (i: number) => this.items[i],
      ask: (summary: string) => this.askUser(summary),
      needsApproval: (toolName: string, input: Record<string, unknown>) => needsApproval(toolName, input, this.allowedDirs()),
      allowedDirs: () => this.allowedDirs(),
    };
  }

  private allowedDirs(): string[] {
    const mf = this.host.memoryFiles();
    return [this.host.dir(), ...this.host.extraDirs(), mf.global, mf.project];
  }

  /** A permission item in the panel; resolves with the user's answer. */
  private async askUser(summary: string, signal?: AbortSignal): Promise<boolean> {
    const id = String(this.nextPermission++);
    const idx = this.push({ kind: "permission", id, summary, status: "pending" });
    const allow = await new Promise<boolean>((resolve) => {
      this.pending.set(id, resolve);
      const s = signal ?? this.abort?.signal;
      s?.addEventListener("abort", () => resolve(false), { once: true });
    });
    this.pending.delete(id);
    this.update(idx, { kind: "permission", id, summary, status: allow ? "allowed" : "denied" });
    void this.save().catch(() => {});
    return allow;
  }

  async configure(o: { model?: string; effort?: string; agent?: string }): Promise<ChatState> {
    if (!this.loaded) await this.load();
    if (o.agent !== undefined && o.agent !== this.agent) {
      if (this.abort) throw new Error(t("chatSrv.waitSwitch"));
      if (!AGENT_IDS.includes(o.agent as AgentId)) throw new Error(`assistente desconhecido: ${o.agent}`);
      this.closeAcp();
      this.agent = o.agent as AgentId;
      // The new assistant has not seen the conversation so far.
      if (this.items.length) this.handoffFrom = this.items.length;
      // Claude's own session would resume without the other assistant's part: start a new one.
      if (this.agent === "claude") this.sessionId = undefined;
      else delete this.acpSaved[this.agent]?.sessionId;
    }
    if (o.model !== undefined) {
      if (this.agent === "claude") {
        if (!CHAT_MODELS.some((m) => m.id === o.model)) throw new Error(`modelo desconhecido: ${o.model}`);
        this.model = o.model;
      } else {
        this.acpSaved[this.agent] = { ...this.acpSaved[this.agent], model: o.model };
        if (this.acp?.agent === this.agent && !this.abort) await setAcpModel(this.acp, o.model).catch(() => {});
      }
    }
    if (o.effort !== undefined) {
      if (!CHAT_EFFORTS.some((e) => e.id === o.effort)) throw new Error(t("chatSrv.badEffort", { effort: o.effort }));
      this.effort = o.effort as ChatEffort;
    }
    await this.save();
    const st = await this.state();
    this.host.emit({ op: "state", state: st });
    return st;
  }

  /** "New conversation": the open one stays in the history. */
  async reset(): Promise<void> {
    this.stop();
    if (!this.loaded) await this.load();
    const keep = { agent: this.agent, model: this.model, effort: this.effort, acp: this.acpSaved };
    if (this.items.length) await this.save();
    this.blank();
    // Same assistant and model as the conversation just closed.
    this.agent = keep.agent;
    this.model = keep.model;
    this.effort = keep.effort;
    for (const [a, v] of Object.entries(keep.acp)) if (v?.model) this.acpSaved[a as AgentId] = { model: v.model };
    await this.save();
    this.host.emit({ op: "state", state: await this.state() });
  }

  /** The server closes: stops the turn and the agent process. */
  dispose(): void {
    this.stop();
    this.closeAcp();
  }

  stop(): void {
    for (const [, resolve] of this.pending) resolve(false);
    this.abort?.abort();
  }

  /** Another project was opened: its own conversation. */
  async reopen(): Promise<void> {
    this.stop();
    this.closeAcp();
    await this.load();
    this.host.emit({ op: "state", state: await this.state() });
  }

  /** The user's answer to a permission request shown in the panel. */
  answer(id: string, allow: boolean): void {
    const r = this.pending.get(id);
    if (!r) throw new Error(t("chatSrv.answered"));
    r(allow);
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
  private append(index: number, delta: string): void {
    const it = this.items[index] as { text: string };
    it.text += delta;
    this.host.emit({ op: "append", index, text: delta });
  }

  private async callTool(name: string, input: unknown): Promise<ToolResult> {
    const def = this.tools[name];
    if (!def) return { isError: true, content: [{ type: "text", text: `ferramenta desconhecida: ${name}` }] };
    const parsed = z.object(def.shape).safeParse(input ?? {});
    if (!parsed.success) return { isError: true, content: [{ type: "text", text: t("chatSrv.badInput", { input: JSON.stringify(parsed.error.issues) }) }] };
    try {
      return await def.run(parsed.data as Record<string, unknown>);
    } catch (e) {
      return { isError: true, content: [{ type: "text", text: validationMessage(e) }] };
    }
  }

  /**
   * The editor's tools over MCP (Streamable HTTP, stateless) for ACP agents:
   * POST /mcp/editor with the session's token.
   */
  async handleMcp(req: IncomingMessage & { body?: unknown }, res: ServerResponse): Promise<void> {
    if (req.headers.authorization !== `Bearer ${this.mcpToken}`) {
      res.statusCode = 401;
      res.end();
      return;
    }
    const server = new McpServer({ name: EDITOR_SERVER, version: "1.0.0" });
    for (const [name, def] of Object.entries(this.tools))
      server.registerTool(name, { description: def.description, inputSchema: def.shape }, async (args: Record<string, unknown>) => (await this.callTool(name, args)) as never);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  private mcpServer() {
    return createSdkMcpServer({
      name: EDITOR_SERVER,
      version: "1.0.0",
      alwaysLoad: true,
      tools: Object.entries(this.tools).map(([name, def]) =>
        tool(name, def.description, def.shape, async (args) => (await this.callTool(name, args)) as never),
      ),
    });
  }

  private canUseTool(signal: AbortSignal): CanUseTool {
    return async (toolName, input, opts): Promise<PermissionResult> => {
      const mf = this.host.memoryFiles();
      const allowed = [this.host.dir(), ...this.host.extraDirs(), mf.global, mf.project];
      const ask = needsApproval(toolName, input, allowed, opts.blockedPath);
      if (!ask) return { behavior: "allow", updatedInput: input, decisionClassification: "config" } as PermissionResult;
      const id = String(this.nextPermission++);
      const idx = this.push({ kind: "permission", id, summary: ask, status: "pending" });
      const allow = await new Promise<boolean>((resolve) => {
        this.pending.set(id, resolve);
        const onAbort = () => resolve(false);
        signal.addEventListener("abort", onAbort, { once: true });
        opts.signal?.addEventListener("abort", onAbort, { once: true });
      });
      this.pending.delete(id);
      this.update(idx, { kind: "permission", id, summary: ask, status: allow ? "allowed" : "denied" });
      void this.save().catch(() => {});
      return allow
        ? ({ behavior: "allow", updatedInput: input, decisionClassification: "user_temporary" } as PermissionResult)
        : ({ behavior: "deny", message: "O usuário não permitiu esta ação. Siga sem ela ou pergunte o que ele prefere.", decisionClassification: "user_reject" } as PermissionResult);
    };
  }

  /** Sends a message and runs the agent to the end of its turn. */
  async send(userText: string, context?: ChatContext, files: string[] = []): Promise<void> {
    if (!this.loaded) await this.load();
    if (this.abort) throw new Error(t("chatSrv.busy"));
    const abort = (this.abort = new AbortController());
    this.host.emit({ op: "busy", busy: true });
    this.push({ kind: "user", text: userText, at: Date.now(), ...(files.length ? { files } : {}) });
    this.cursor = typeof context?.time === "number" ? { time: context.time, savedAtSend: this.host.playhead() } : null;
    try {
      const memory = await this.host.readMemory();
      const attachedNote = files.length
        ? `[Arquivos que a pessoa anexou a esta mensagem, na pasta do projeto (leia com a ferramenta de leitura de arquivos; imagens e PDFs também):\n${files.map((f) => `- ${f}`).join("\n")}]\n\n`
        : "";
      const handoff = this.handoffFrom !== undefined ? handoffText(this.items, this.handoffFrom, (id) => AGENTS[id as AgentId]?.name ?? id) : "";
      if (this.agent !== "claude") {
        const st = await this.ensureAcp();
        const intro = st.fresh ? `[Instruções do editor ChrisCut, valem para toda a conversa]\n${systemPrompt(this.host, memory)}\n\n` : "";
        const stop = await runAcpTurn(this.acpHost(), st, intro + handoff + contextBlock(this.host, context) + attachedNote + userText, abort.signal);
        this.handoffFrom = undefined;
        if (stop === "max_tokens" || stop === "max_turn_requests") this.push({ kind: "error", text: t("chatSrv.maxTurns") });
        else if (stop === "refusal") this.push({ kind: "error", text: t("chatSrv.refused") });
        else if (stop === "cancelled" || abort.signal.aborted) this.push({ kind: "error", text: t("chatSrv.interrupted") });
        return;
      }
      const options: Options = {
        cwd: this.host.dir(),
        additionalDirectories: this.host.extraDirs(),
        model: this.model,
        effort: this.effort,
        resume: this.sessionId,
        abortController: abort,
        permissionMode: "default",
        canUseTool: this.canUseTool(abort.signal),
        mcpServers: { [EDITOR_SERVER]: this.mcpServer() },
        systemPrompt: { type: "preset", preset: "claude_code", append: systemPrompt(this.host, memory), snapshot: false },
        includePartialMessages: true,
        // The user's own Claude Code settings and skills (e.g. their video skills) are available; its auto-memory is not (ours is above).
        settingSources: ["user"],
        settings: { autoMemoryEnabled: false },
        pathToClaudeCodeExecutable: this.runtime.executable?.(),
        env: this.runtime.env?.(),
        stderr: (d) => (this.stderr = (this.stderr + d).slice(-4000)),
      };
      this.stderr = "";
      const run = this.runtime.query ?? ((p) => sdkQuery(p));
      const attached = files.length
        ? `[Arquivos que a pessoa anexou a esta mensagem, na pasta do projeto (leia com a ferramenta Read; imagens e PDFs também):\n${files.map((f) => `- ${f}`).join("\n")}]\n\n`
        : "";
      await this.consume(run({ prompt: handoff + contextBlock(this.host, context) + attached + userText, options }, { callTool: (n, i) => this.callTool(n, i) }), abort.signal);
      this.handoffFrom = undefined;
    } catch (e) {
      if (abort.signal.aborted) this.push({ kind: "error", text: t("chatSrv.interrupted") });
      else this.push({ kind: "error", text: friendlyError(e, this.stderr) });
    } finally {
      this.abort = null;
      for (const it of this.items) if (it.kind === "tool" && it.status === "running") it.status = abort.signal.aborted ? "error" : "ok";
      await this.save().catch(() => {});
      this.host.emit({ op: "state", state: await this.state() });
      this.host.emit({ op: "busy", busy: false });
    }
  }

  private stderr = "";

  /** Turns the CLI's messages into chat items. */
  private async consume(stream: AsyncIterable<SDKMessage>, signal: AbortSignal): Promise<void> {
    const toolItems = new Map<string, number>();
    let block: { kind: "assistant" | "thinking"; index: number } | null = null;
    /** Messages whose text already arrived as stream events. */
    const streamed = new Set<string>();
    let currentMsg = "";
    for await (const m of stream) {
      if (signal.aborted) break;
      if (m.type === "system" && m.subtype === "init") {
        this.sessionId = m.session_id;
        continue;
      }
      if (m.type === "stream_event") {
        if (m.parent_tool_use_id) continue;
        const ev = m.event;
        if (ev.type === "message_start") currentMsg = ev.message.id;
        else if (ev.type === "content_block_start") {
          const t = ev.content_block.type;
          block = t === "text" ? { kind: "assistant", index: this.push({ kind: "assistant", text: "" }) } : t === "thinking" ? { kind: "thinking", index: this.push({ kind: "thinking", text: "" }) } : null;
          if (block) streamed.add(currentMsg);
        } else if (ev.type === "content_block_delta" && block) {
          if (ev.delta.type === "text_delta") this.append(block.index, ev.delta.text);
          else if (ev.delta.type === "thinking_delta") this.append(block.index, ev.delta.thinking);
        } else if (ev.type === "content_block_stop") block = null;
        continue;
      }
      if (m.type === "assistant") {
        if (m.parent_tool_use_id) continue;
        if (m.error === "authentication_failed" || m.error === "oauth_org_not_allowed") throw new Error("auth: " + m.error);
        for (const b of m.message.content) {
          if (b.type === "text" && !streamed.has(m.message.id) && b.text) this.push({ kind: "assistant", text: b.text });
          else if (b.type === "tool_use") toolItems.set(b.id, this.push({ kind: "tool", name: b.name, summary: describeCall(b.name, b.input), status: "running" }));
        }
        continue;
      }
      if (m.type === "user") {
        if (m.parent_tool_use_id) continue;
        const content = m.message.content;
        if (!Array.isArray(content)) continue;
        for (const b of content) {
          if (typeof b !== "object" || b.type !== "tool_result") continue;
          const idx = toolItems.get(b.tool_use_id);
          if (idx === undefined) continue;
          const prev = this.items[idx] as Extract<ChatItem, { kind: "tool" }>;
          const parts = Array.isArray(b.content) ? b.content : [{ type: "text" as const, text: String(b.content ?? "") }];
          const img = parts.find((p) => p.type === "image");
          const txt = parts
            .filter((p): p is { type: "text"; text: string } => p.type === "text")
            .map((p) => p.text)
            .join("\n");
          this.update(idx, {
            ...prev,
            status: b.is_error ? "error" : "ok",
            detail: b.is_error ? txt.slice(0, 600) : undefined,
            image: img && img.type === "image" && img.source.type === "base64" ? `data:${img.source.media_type};base64,${img.source.data}` : undefined,
          });
        }
        continue;
      }
      if (m.type === "result") {
        this.sessionId = m.session_id || this.sessionId;
        if (m.subtype !== "success") {
          const errs = "errors" in m && Array.isArray(m.errors) ? m.errors.join("\n") : "";
          if (m.subtype === "error_max_turns") this.push({ kind: "error", text: t("chatSrv.maxTurns2") });
          else if (!signal.aborted) this.push({ kind: "error", text: friendlyError(new Error(errs || m.subtype), this.stderr) });
        } else if (m.is_error && m.result) this.push({ kind: "error", text: friendlyError(new Error(m.result), this.stderr) });
      }
    }
  }
}

function short(s: unknown, n = 70): string {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}
const base = (p: unknown) => String(p ?? "").split(/[\\/]/).pop();

export function describeCall(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const n = name.startsWith(`mcp__${EDITOR_SERVER}__`) ? name.slice(`mcp__${EDITOR_SERVER}__`.length) : name;
  switch (n) {
    case "get_project":
      return t("chatSrv.toolGet");
    case "patch_project": {
      const k = Array.isArray(i.ops) ? i.ops.length : 0;
      return t("chatSrv.toolPatch", { changes: tn("chatSrv.changes", k) });
    }
    case "update_project":
      return t("chatSrv.toolUpdate");
    case "screenshot":
      return typeof i.time === "number" ? t("chatSrv.toolShotTime", { time: i.time.toFixed(2) }) : i.phrase ? t("chatSrv.toolShotPhrase", { short: short(i.phrase, 40) }) : t("chatSrv.toolShotCursor");
    case "import_media":
      return t("chatSrv.toolImport", { files: tn("common.files", Array.isArray(i.paths) ? i.paths.length : 0) });
    case "add_hyperframes":
      return t("chatSrv.toolHf", { base: base(i.path) });
    case "hyperframes_status":
      return t("chatSrv.toolHfStatus");
    case "list_skills":
      return t("chatSrv.toolSkills");
    case "read_skill":
      return t("chatSrv.toolReadSkill", { name: short(i.file ? `${i.name} › ${i.file}` : i.name, 60) });
    case "list_recursos":
      return t("chatSrv.toolRecursos");
    case "search_music":
      return t("chatSrv.toolMusic", { q: i.q ? `: “${i.q}”` : "", mood: i.mood ? ` (${i.mood})` : "" });
    case "use_music":
      return t("chatSrv.toolUseMusic");
    case "use_recurso":
      return t("chatSrv.toolUseRecurso", { base: base(i.path) });
    case "transcribe_video":
      return t("chatSrv.toolTranscribe", { short: short(i.asset, 40) });
    case "read_transcript":
      return t("chatSrv.toolReadTranscript", { short: short(i.asset, 40) });
    case "apply_transcript_cuts":
      return t("chatSrv.toolInsert", { short: short(i.asset, 40) });
    case "render_video":
      return i.draft === false ? t("chatSrv.toolRenderFinal") : t("chatSrv.toolRenderDraft");
    case "Bash":
    case "PowerShell":
      return t("chatSrv.toolBash", { short: short(i.command) });
    case "Write":
      return t("chatSrv.toolWrite", { base: base(i.file_path) });
    case "Edit":
    case "MultiEdit":
      return t("chatSrv.toolEdit", { base: base(i.file_path) });
    case "Read":
      return t("chatSrv.toolRead", { base: base(i.file_path) });
    case "Glob":
    case "Grep":
      return t("chatSrv.toolSearch", { short: short(i.pattern, 40) });
    case "WebFetch":
      return t("chatSrv.toolFetch", { short: short(i.url, 60) });
    case "WebSearch":
      return t("chatSrv.toolWebSearch", { short: short(i.query, 50) });
    case "Skill":
      return t("chatSrv.toolSkill", { short: short(i.skill ?? i.command, 40) });
    case "Task":
    case "Agent":
      return t("chatSrv.toolTask", { short: short(i.description, 50) });
    case "TodoWrite":
      return t("chatSrv.toolTodo");
    default:
      return n;
  }
}

const LOGIN_HELP =
  t("chatSrv.notConnected");

export function friendlyError(e: unknown, stderr = ""): string {
  const m = `${(e as Error)?.message ?? String(e)}\n${stderr}`;
  if (/auth|login|logged in|401|invalid api key|oauth/i.test(m)) return LOGIN_HELP;
  if (/rate.?limit|usage limit|429/i.test(m)) return t("chatSrv.rateLimit");
  if (/ENOENT|not found.*claude|spawn/i.test(m)) return t("chatSrv.startError", { message: (e as Error)?.message ?? m });
  return ((e as Error)?.message ?? String(e)).slice(0, 1000);
}
