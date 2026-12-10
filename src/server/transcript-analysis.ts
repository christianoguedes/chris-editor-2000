/**
 * Claude's reading of a verbatim transcript: a readable ("bonito") text per
 * word and suggested cuts (slips, repeated takes, hesitations, odd sounds,
 * off-topic talk).
 *
 * Runs Claude Code through the Agent SDK like the chat (same runtime, sign-in,
 * model and effort; tests pass the fake agent), as a one-shot query with no
 * tools and a JSON Schema structured output. The answer is validated with zod;
 * an invalid answer is sent back once with the error. Long transcripts are
 * split in overlapping chunks and merged.
 */
import { query as sdkQuery, type Options, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { CutReason, CutSuggestion, Transcript, TranscriptAnalysis } from "../core/transcript.js";
import { friendlyError, type AgentQuery } from "./chat.js";
import type { ChatEffort } from "./types.js";
import { localeEnglishName, t } from "../i18n/index.js";

/** Words per request, and words shared by consecutive chunks. */
export const CHUNK_WORDS = 1500;
export const CHUNK_OVERLAP = 120;

const REASONS = ["erro", "repeticao", "hesitacao", "som", "fora", "outro"] as const satisfies readonly CutReason[];

export interface AnalysisRuntime {
  query?: AgentQuery;
  executable?: () => string | undefined;
  env?: () => Record<string, string>;
  model: string;
  effort: ChatEffort;
  /** Working folder of the CLI process (the project folder). */
  cwd: string;
}

/** JSON Schema of Claude's answer (structured output). */
export const ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["display", "cuts", "summary"],
  properties: {
    display: {
      type: "array",
      description: "Texto legível das palavras que mudam (pontuação, maiúscula, correção) ou somem do texto (\"\").",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "text"],
        properties: { id: { type: "integer" }, text: { type: "string" } },
      },
    },
    cuts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["from", "to", "reason", "note", "confident"],
        properties: {
          from: { type: "integer" },
          to: { type: "integer" },
          reason: { type: "string", enum: [...REASONS] },
          note: { type: "string" },
          confident: { type: "boolean" },
        },
      },
    },
    summary: { type: "string" },
  },
} as const;

/** The answer for words `lo..hi` (inclusive ids). */
function answerSchema(lo: number, hi: number) {
  const wid = z.number().int().min(lo, `id fora do trecho (${lo}–${hi})`).max(hi, `id fora do trecho (${lo}–${hi})`);
  return z.object({
    display: z.array(z.object({ id: wid, text: z.string() })),
    cuts: z.array(
      z
        .object({ from: wid, to: wid, reason: z.enum(REASONS), note: z.string().default(""), confident: z.boolean().default(true) })
        .refine((c) => c.from <= c.to, "from deve ser menor ou igual a to"),
    ),
    summary: z.string().default(""),
  });
}
type Answer = z.output<ReturnType<typeof answerSchema>>;

export const SYSTEM_PROMPT = `Você é um editor de vídeo experiente e revisor de texto em português do Brasil. Você recebe a transcrição LITERAL (verbatim) de um vídeo falado, feita por reconhecimento de fala: uma palavra por linha, com id, início e fim em segundos no arquivo original. Linhas marcadas [som] são sons que não são fala (risos, tosse, ruído, respiração…).

Sua tarefa tem duas partes.

1. CORTES SUGERIDOS — trechos que um bom editor tiraria do vídeo:
- "erro": palavra trocada, tropeço ou frase começada errada que a pessoa corrige logo depois. Corte a parte errada, mantenha a correção.
- "repeticao": a pessoa repete uma frase ou um trecho (nova tentativa, "deixa eu falar de novo"). Mantenha a ÚLTIMA tentativa completa e boa; corte as anteriores, inteiras, incluindo comentários como "peraí", "de novo", "vou repetir".
- "hesitacao": "é…", "hã", "ãh", "hum", "tipo", "né", "então…" usados como muleta, alongamentos e gaguejos ("a-a-amanhã"), quando cortar não prejudica o sentido nem o ritmo.
- "som": tosse, pigarro, risada fora de contexto, barulho, respiração alta.
- "fora": fala que não é para o público: "corta essa parte", conversa com quem está filmando, "já está gravando?", contagem "3, 2, 1".
- "outro": algo que claramente deve sair mas não se encaixa acima (explique na nota).
Regras dos cortes:
- from e to são os ids da primeira e da última palavra cortada (inclusive). Corte sempre palavras inteiras e frases que façam sentido sozinhas: o que sobra precisa soar natural quando emendado.
- Não sugira cortes de pausas/silêncio: isso é feito à parte.
- Nunca corte conteúdo que muda o sentido do que a pessoa quis dizer. Na dúvida, sugira com confident=false (o usuário decide); use confident=true só quando tiver certeza de que o corte melhora o vídeo.
- note: uma frase curta, na língua da interface (indicada no pedido), explicando o corte para o usuário (ex.: "repetiu a frase; ficou a 2ª tentativa", "tosse", "muleta 'tipo'").
- Cortes não se sobrepõem; liste em ordem.

2. TEXTO "BONITO" (display) — o texto legível do que fica, para legendas:
- Para cada palavra que fica, o texto como deve aparecer: pontuação (vírgulas, pontos, interrogação), maiúscula no início de frase e em nomes próprios, acentos, e correção de erros ÓBVIOS de reconhecimento (ex.: "nos" → "nós" quando é o pronome; "UFCAT" escrito certo; números por extenso ou em algarismos como for mais legível).
- NUNCA invente palavras nem mude o sentido. Mantenha o jeito de falar da pessoa ("pra", "tá", "a gente" ficam como estão).
- Uma muleta curta no meio da frase que não vale um corte (ex.: um "né" rápido) pode sair só do texto: display com texto vazio "".
- Liste em display SOMENTE as palavras cujo texto muda ou some; as que ficam iguais à transcrição podem ser omitidas. A pontuação vai grudada na palavra (ex.: {"id": 12, "text": "ciência."}).
- Sons [som] que ficam: omita (não entram no texto), a menos que façam sentido na legenda.

3. summary: um parágrafo curto, na língua da interface, dizendo o que você sugeriu cortar e por quê.

Responda apenas com o JSON pedido.`;

/** Numbered verbatim words of `lo..hi`, one per line. */
export function wordLines(tt: Transcript, lo: number, hi: number): string {
  const lines: string[] = [];
  for (let i = lo; i <= hi; i++) {
    const w = tt.words[i];
    lines.push(`${w.id} ${w.start.toFixed(2)}-${w.end.toFixed(2)} ${w.type === "event" ? `[som] ${w.text}` : w.text}${w.speaker ? ` (${w.speaker})` : ""}`);
  }
  return lines.join("\n");
}

function userPrompt(tt: Transcript, chunk: { lo: number; hi: number; index: number; count: number }, instructions?: string): string {
  const part =
    chunk.count > 1
      ? `Este é o trecho ${chunk.index + 1} de ${chunk.count} da transcrição (palavras ${chunk.lo} a ${chunk.hi}). As primeiras e as últimas ~${CHUNK_OVERLAP / 2} palavras se repetem nos trechos vizinhos, como contexto; use só ids deste trecho.\n\n`
      : "";
  const extra = instructions?.trim() ? `\nInstruções do usuário para esta análise: ${instructions.trim()}\n` : "";
  return `${part}Idioma detectado: ${tt.language || "desconhecido"}. Duração: ${tt.duration.toFixed(1)} s. Língua da interface (para note e summary): ${localeEnglishName()}.${extra}\n<transcricao>\n${wordLines(tt, chunk.lo, chunk.hi)}\n</transcricao>`;
}

/** Overlapping chunks of word ids [lo, hi] with the "core" [coreLo, coreHi] whose results are kept. */
export function chunksOf(n: number, size = CHUNK_WORDS, overlap = CHUNK_OVERLAP): { lo: number; hi: number; coreLo: number; coreHi: number }[] {
  if (n <= 0) return [];
  const out: { lo: number; hi: number; coreLo: number; coreHi: number }[] = [];
  for (let lo = 0; ; lo += size - overlap) {
    const hi = Math.min(n - 1, lo + size - 1);
    out.push({ lo, hi, coreLo: lo, coreHi: hi });
    if (hi >= n - 1) break;
  }
  const half = Math.floor(overlap / 2);
  for (let i = 0; i < out.length; i++) {
    if (i > 0) out[i].coreLo = out[i].lo + half;
    if (i + 1 < out.length) out[i].coreHi = out[i + 1].lo + half - 1;
  }
  return out;
}

/** JSON in a text answer (with or without a ```json fence). */
function jsonFromText(s: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(s);
  const body = fenced ? fenced[1] : s;
  const a = body.indexOf("{");
  const b = body.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("a resposta não tem JSON");
  return JSON.parse(body.slice(a, b + 1));
}

/** One request to Claude; returns the raw answer (structured output, or JSON found in the text). */
async function ask(rt: AnalysisRuntime, prompt: string, signal?: AbortSignal): Promise<unknown> {
  const abortController = new AbortController();
  const onAbort = () => abortController.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  let stderr = "";
  const options: Options = {
    cwd: rt.cwd,
    model: rt.model,
    effort: rt.effort,
    abortController,
    tools: [],
    allowedTools: [],
    permissionMode: "default",
    canUseTool: async () => ({ behavior: "deny", message: "Nenhuma ferramenta nesta tarefa: responda só com o JSON." }),
    systemPrompt: SYSTEM_PROMPT,
    outputFormat: { type: "json_schema", schema: ANSWER_SCHEMA as unknown as Record<string, unknown> },
    maxTurns: 6,
    persistSession: false,
    settingSources: [],
    pathToClaudeCodeExecutable: rt.executable?.(),
    env: rt.env?.(),
    stderr: (d) => (stderr = (stderr + d).slice(-4000)),
  };
  const run = rt.query ?? ((p) => sdkQuery(p));
  const helpers = { callTool: async () => ({ isError: true, content: [{ type: "text" as const, text: "sem ferramentas" }] }) };
  try {
    let text = "";
    for await (const m of run({ prompt, options }, helpers) as AsyncIterable<SDKMessage>) {
      if (signal?.aborted) throw new Error("cancelado");
      if (m.type === "assistant") {
        if (m.error === "authentication_failed" || m.error === "oauth_org_not_allowed") throw new Error("auth: " + m.error);
        for (const b of m.message.content) if (b.type === "text") text += b.text;
      }
      if (m.type === "result") {
        if (m.subtype !== "success") {
          const errs = "errors" in m && Array.isArray(m.errors) ? m.errors.join("\n") : "";
          throw new Error(errs || m.subtype);
        }
        if (m.is_error) throw new Error(m.result || t("analysis.claudeError"));
        if (m.structured_output !== undefined && m.structured_output !== null) return m.structured_output;
        return jsonFromText(m.result || text);
      }
    }
    return jsonFromText(text);
  } catch (e) {
    if (signal?.aborted) throw new Error("cancelado");
    if (e instanceof SyntaxError) throw e;
    if ((e as Error).message === "a resposta não tem JSON") throw e;
    throw new Error(friendlyError(e, stderr));
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

function issuesText(e: z.ZodError): string {
  return e.issues
    .slice(0, 12)
    .map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`)
    .join("\n");
}

class InvalidAnswer extends Error {}

/** Analysis of one chunk, with one retry when the answer is invalid. */
async function analyzeChunk(tt: Transcript, rt: AnalysisRuntime, chunk: { lo: number; hi: number; index: number; count: number }, instructions?: string, signal?: AbortSignal): Promise<Answer> {
  const schema = answerSchema(chunk.lo, chunk.hi);
  const prompt = userPrompt(tt, chunk, instructions);
  let problem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const p = attempt === 0 ? prompt : `${prompt}\n\nSua resposta anterior era inválida:\n${problem}\nResponda de novo, só com o JSON no formato pedido e só com ids deste trecho.`;
    let raw: unknown;
    try {
      raw = await ask(rt, p, signal);
    } catch (e) {
      if (!(e instanceof SyntaxError) && (e as Error).message !== "a resposta não tem JSON") throw e;
      problem = `não era um JSON válido (${(e as Error).message})`;
      continue;
    }
    const r = schema.safeParse(raw);
    if (r.success) return r.data;
    problem = issuesText(r.error);
  }
  throw new InvalidAnswer(t("analysis.badFormat", { detail: problem.split("\n")[0] }));
}

/** Merges the chunks' answers: each word and cut comes from the chunk whose core holds it; overlapping cuts are joined. */
export function mergeAnswers(tt: Transcript, parts: { answer: Answer; coreLo: number; coreHi: number }[]): Pick<TranscriptAnalysis, "display" | "cuts" | "summary"> {
  const display: Record<number, string> = {};
  const raw: { from: number; to: number; reason: CutReason; note: string; confident: boolean }[] = [];
  const summaries: string[] = [];
  for (const { answer, coreLo, coreHi } of parts) {
    for (const d of answer.display) if (d.id >= coreLo && d.id <= coreHi) display[d.id] = d.text;
    for (const c of answer.cuts) if (c.from >= coreLo && c.from <= coreHi) raw.push(c);
    if (answer.summary.trim()) summaries.push(answer.summary.trim());
  }
  raw.sort((a, b) => a.from - b.from || b.to - a.to);
  const merged: typeof raw = [];
  for (const c of raw) {
    const last = merged[merged.length - 1];
    if (last && c.from <= last.to) {
      if (c.to > last.to) {
        last.to = c.to;
        if (c.note && !last.note.includes(c.note)) last.note = last.note ? `${last.note}; ${c.note}` : c.note;
        last.confident &&= c.confident;
      }
      continue;
    }
    merged.push({ ...c });
  }
  const cuts: CutSuggestion[] = merged.map((c, i) => ({
    id: `c${i + 1}`,
    reason: c.reason,
    from: c.from,
    to: c.to,
    start: tt.words[c.from].start,
    end: tt.words[c.to].end,
    note: c.note || undefined,
    enabled: c.confident,
  }));
  return { display, cuts, summary: summaries.join(" ") || undefined };
}

/** Reads the transcript with Claude. Throws a Portuguese message when it cannot (not signed in, invalid answers…). */
export async function analyzeTranscript(
  tt: Transcript,
  rt: AnalysisRuntime,
  o: { instructions?: string; signal?: AbortSignal; onProgress?: (f: number) => void } = {},
): Promise<TranscriptAnalysis> {
  const createdAt = new Date().toISOString();
  const instructions = o.instructions?.trim() || undefined;
  if (!tt.words.length) return { display: {}, cuts: [], summary: t("analysis.noSpeech"), model: rt.model, createdAt, instructions };
  const chunks = chunksOf(tt.words.length);
  const parts: { answer: Answer; coreLo: number; coreHi: number }[] = [];
  for (const [index, c] of chunks.entries()) {
    o.onProgress?.(index / chunks.length);
    const answer = await analyzeChunk(tt, rt, { lo: c.lo, hi: c.hi, index, count: chunks.length }, instructions, o.signal);
    parts.push({ answer, coreLo: c.coreLo, coreHi: c.coreHi });
  }
  o.onProgress?.(1);
  return { ...mergeAnswers(tt, parts), model: rt.model, createdAt, instructions };
}
