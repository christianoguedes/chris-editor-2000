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
      description: "Readable text of the words that change (punctuation, capitals, fixes) or disappear from the text (\"\").",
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
  const wid = z.number().int().min(lo, `id outside the chunk (${lo}–${hi})`).max(hi, `id outside the chunk (${lo}–${hi})`);
  return z.object({
    display: z.array(z.object({ id: wid, text: z.string() })),
    cuts: z.array(
      z
        .object({ from: wid, to: wid, reason: z.enum(REASONS), note: z.string().default(""), confident: z.boolean().default(true) })
        .refine((c) => c.from <= c.to, "from must be less than or equal to to"),
    ),
    summary: z.string().default(""),
  });
}
type Answer = z.output<ReturnType<typeof answerSchema>>;

export const SYSTEM_PROMPT = `You are an experienced video editor and copy editor. You receive the VERBATIM transcript of a spoken video, made by speech recognition: one word per line, with id, start and end in seconds in the original file. Lines marked [sound] are sounds that are not speech (laughter, coughing, noise, breathing…). The video can be in any language: work in the video's language.

Your task has two parts.

1. SUGGESTED CUTS — ranges a good editor would remove from the video:
- "erro" (mistake): a wrong word, a stumble or a sentence started wrong that the person corrects right after. Cut the wrong part, keep the correction.
- "repeticao" (repetition): the person repeats a sentence or a passage (a new take, "let me say that again"). Keep the LAST complete, good take; cut the earlier ones whole, including remarks such as "hold on", "again", "I'll repeat".
- "hesitacao" (hesitation): "uh", "um", "er", "like", "you know", "so…" used as fillers, drawn-out sounds and stutters ("t-t-tomorrow"), when cutting harms neither the meaning nor the rhythm.
- "som" (sound): coughing, throat clearing, laughter out of context, noise, loud breathing.
- "fora" (off-topic): speech not meant for the audience: "cut that part", talking to whoever is filming, "is it recording?", a countdown "3, 2, 1".
- "outro" (other): something that clearly should go but does not fit above (explain in the note).
Rules for cuts:
- from and to are the ids of the first and last word cut (inclusive). Always cut whole words and sentences that make sense on their own: what remains must sound natural when joined.
- Do not suggest cuts for pauses/silence: that is done separately.
- Never cut content that changes the meaning of what the person meant. When in doubt, suggest it with confident=false (the user decides); use confident=true only when you are sure the cut improves the video.
- note: a short sentence, in the interface language (given in the request), explaining the cut to the user (e.g. "repeated the sentence; kept the 2nd take", "cough", "filler 'like'").
- Cuts do not overlap; list them in order.

2. "CLEAN" TEXT (display) — the readable text of what remains, for subtitles:
- For each word that remains, the text as it should appear: punctuation (commas, periods, question marks), capitals at the start of sentences and in proper names, accents, and fixes of OBVIOUS recognition errors (e.g. a homophone that is clearly the other word; brand and institution names spelled right; numbers in words or digits, whichever reads better).
- NEVER invent words or change the meaning. Keep the person's way of speaking (informal contractions stay as they are).
- A short filler in the middle of a sentence that is not worth a cut can go from the text only: display with empty text "".
- List in display ONLY the words whose text changes or disappears; those equal to the transcript can be left out. Punctuation sticks to the word (e.g. {"id": 12, "text": "science."}).
- [sound] items that remain: leave them out (they do not go in the text), unless they make sense in the subtitle.

3. summary: a short paragraph, in the interface language, saying what you suggested cutting and why.

Answer only with the requested JSON.`;

/** Numbered verbatim words of `lo..hi`, one per line. */
export function wordLines(tt: Transcript, lo: number, hi: number): string {
  const lines: string[] = [];
  for (let i = lo; i <= hi; i++) {
    const w = tt.words[i];
    lines.push(`${w.id} ${w.start.toFixed(2)}-${w.end.toFixed(2)} ${w.type === "event" ? `[sound] ${w.text}` : w.text}${w.speaker ? ` (${w.speaker})` : ""}`);
  }
  return lines.join("\n");
}

function userPrompt(tt: Transcript, chunk: { lo: number; hi: number; index: number; count: number }, instructions?: string): string {
  const part =
    chunk.count > 1
      ? `This is chunk ${chunk.index + 1} of ${chunk.count} of the transcript (words ${chunk.lo} to ${chunk.hi}). The first and last ~${CHUNK_OVERLAP / 2} words repeat in the neighbouring chunks, as context; use only ids from this chunk.\n\n`
      : "";
  const extra = instructions?.trim() ? `\nThe user's instructions for this analysis: ${instructions.trim()}\n` : "";
  return `${part}Detected language: ${tt.language || "unknown"}. Duration: ${tt.duration.toFixed(1)} s. Interface language (for note and summary): ${localeEnglishName()}.${extra}\n<transcript>\n${wordLines(tt, chunk.lo, chunk.hi)}\n</transcript>`;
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
  if (a < 0 || b <= a) throw new Error("the answer has no JSON");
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
    canUseTool: async () => ({ behavior: "deny", message: "No tools in this task: answer only with the JSON." }),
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
    if ((e as Error).message === "the answer has no JSON") throw e;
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
    const p = attempt === 0 ? prompt : `${prompt}\n\nYour previous answer was invalid:\n${problem}\nAnswer again, only with the JSON in the requested format and only with ids from this chunk.`;
    let raw: unknown;
    try {
      raw = await ask(rt, p, signal);
    } catch (e) {
      if (!(e instanceof SyntaxError) && (e as Error).message !== "the answer has no JSON") throw e;
      problem = `it was not valid JSON (${(e as Error).message})`;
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
