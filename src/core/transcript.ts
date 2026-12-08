/**
 * Transcripts and automatic cuts. Browser-safe (no Node imports): the server
 * stores and analyses transcripts, the UI shows the diff and applies the cuts
 * through these pure functions (so the result is undoable with Ctrl+Z).
 *
 * Flow:
 *   1. ElevenLabs Scribe transcribes a library video VERBATIM (fillers, false
 *      starts, repetitions, audio events such as "(risos)"), one entry per word
 *      with source-media times → `Transcript`.
 *   2. Claude (Claude Code via the Agent SDK) reads it and returns a
 *      `TranscriptAnalysis`: a readable ("bonito") display text for each kept
 *      word and suggested cuts (errors, repeated takes, hesitations, odd sounds…).
 *   3. The UI shows verbatim text (struck-through cuts) beside the clean text.
 *      The user toggles cuts and the long-pause rule, then inserts the video on
 *      the timeline already cut (`insertTranscribed`), optionally with captions
 *      carrying per-word timings.
 *
 * All times here are seconds in the SOURCE media unless the name says otherwise.
 */
import type { Project } from "../schema/project.js";

/** One token of the verbatim transcript. */
export interface TranscriptWord {
  /** Index in `Transcript.words` (stable id used by analyses and cuts). */
  id: number;
  /** As spoken ("é", "tipo", "né", "a-a-amanhã"); for events, e.g. "(risos)". */
  text: string;
  start: number;
  end: number;
  /** "event": a non-speech sound tagged by ElevenLabs (laughter, cough, noise…). */
  type: "word" | "event";
  speaker?: string;
}

export interface Transcript {
  assetId: string;
  /** ISO 639 code reported by ElevenLabs (e.g. "pt", "por"). */
  language: string;
  /** Media duration, seconds. */
  duration: number;
  words: TranscriptWord[];
  /** ElevenLabs model id used (e.g. "scribe_v1"). */
  model: string;
  createdAt: string;
  /** Content key of the media file (re-transcribe when the file changes). */
  contentKey?: string;
}

export type CutReason =
  /** Wrong word / slip the speaker then corrects. */
  | "erro"
  /** A sentence said again (keep the last good take). */
  | "repeticao"
  /** "é…", "hã", "tipo", "né" used as filler. */
  | "hesitacao"
  /** Cough, laugh, noise, breath, odd sound. */
  | "som"
  /** Long pause between phrases (computed, not from Claude). */
  | "pausa"
  /** Off-topic talk, "corta essa parte", talking to the camera operator… */
  | "fora"
  | "outro";

/** A suggested cut: removes words `from..to` (inclusive ids) or, for pauses, a time range. */
export interface CutSuggestion {
  /** Stable within an analysis ("c1", "c2"…; pause cuts: "p<fromWordId>"). */
  id: string;
  reason: CutReason;
  /** First and last word id removed (inclusive). Pause cuts: the words around the gap (from = word before, to = word after), nothing removed. */
  from: number;
  to: number;
  /** Source-time range removed. For word cuts: words[from].start .. words[to].end (padding is applied later). */
  start: number;
  end: number;
  /** Short explanation in Portuguese for the user ("repetiu a frase; ficou a 2ª tentativa"). */
  note?: string;
  /** Default state in the UI. */
  enabled: boolean;
}

/** Claude's reading of a transcript. */
export interface TranscriptAnalysis {
  /**
   * Readable text per word id, for words that are NOT inside a suggested cut:
   * punctuation, capitalization and obvious transcription fixes
   * ("pra" stays "pra"; "nos" → "nós" when meant). Empty string drops the word
   * from the clean text and captions without cutting it from the video
   * (e.g. a quick "né" in the middle of a sentence).
   * Words missing here fall back to their verbatim `text`.
   */
  display: Record<number, string>;
  cuts: CutSuggestion[];
  /** One-paragraph summary in Portuguese of what was suggested and why. */
  summary?: string;
  /** Model used for the analysis. */
  model?: string;
  createdAt: string;
  /** Extra instructions the user gave for this analysis ("seja mais agressivo"). */
  instructions?: string;
}

/** Options of the cut screen. */
export interface CutOptions {
  /** Cut pauses between words longer than this (seconds); null = rule off. */
  pauseMin: number | null;
  /** Silence kept on each side of a cut, seconds (default 0.12). */
  pad?: number;
}

/** What GET /api/transcripts/:assetId returns. */
export interface TranscriptBundle {
  transcript: Transcript;
  analysis: TranscriptAnalysis | null;
  /** Analysis failed (Claude not signed in, bad output…): show it, cuts can still be made by hand / pauses. */
  analysisError?: string;
}

/** A kept piece of the source media. */
export interface KeptRange {
  start: number;
  end: number;
}

/**
 * Cuts for pauses longer than `pauseMin` between consecutive words (also before
 * the first and after the last word). Ids are "p<fromWordId>"; enabled: true.
 * The removed range leaves `pad` of silence next to each word.
 */
export function pauseCuts(t: Transcript, pauseMin: number, pad = 0.12): CutSuggestion[] {
  void t, pauseMin, pad;
  throw new Error("not implemented");
}

/**
 * Source ranges to keep, in order: the whole media minus the enabled cuts
 * (word cuts expanded to the silence around them, keeping `pad`), merged,
 * dropping pieces shorter than 2 frames at 30 fps.
 */
export function keptRanges(t: Transcript, cuts: CutSuggestion[], opts: CutOptions): KeptRange[] {
  void t, cuts, opts;
  throw new Error("not implemented");
}

/** Clean ("bonito") text of what stays, sentences joined with spaces. */
export function cleanText(t: Transcript, a: TranscriptAnalysis | null, cuts: CutSuggestion[]): string {
  void t, a, cuts;
  throw new Error("not implemented");
}

/**
 * Inserts the asset on the timeline at `at` (timeline seconds), one clip per
 * kept range, back to back (same track as other video, or a new one), and,
 * when `captions` is true, subtitle items built from the clean text with
 * per-word timings mapped to timeline time (grouped like the subtitles
 * inspector does; existing subtitles overlapping the inserted span are
 * replaced). Returns a new project (does not mutate `p`).
 */
export function insertTranscribed(
  p: Project,
  args: { assetId: string; transcript: Transcript; analysis: TranscriptAnalysis | null; cuts: CutSuggestion[]; options: CutOptions; at: number; captions: boolean },
): Project {
  void p, args;
  throw new Error("not implemented");
}
