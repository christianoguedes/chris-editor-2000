/**
 * "Improve voice": a cleaned copy of a clip's sound (noise and room taken
 * away), made in `.chris-cache/voice/` and played instead of the file's own
 * sound by the preview and the render. The source file is never changed.
 *
 * Engines:
 * - "local": DeepFilterNet's command-line tool (`deep-filter`, shipped with the
 *   installers: scripts/get-deepfilter.mjs), offline. `strength` sets how much
 *   noise it takes away (its attenuation limit).
 * - "elevenlabs": the ElevenLabs Voice Isolator, online, through a function the
 *   server gives (src/server/voice.ts: the user's keys, with failover).
 *
 * Each cleaned file covers a part of the source (whole seconds around the
 * clip, with a second to spare on each side, so a small trim does not make a
 * new one) and is named `<tag>_<startMs>_<endMs>.flac`: `tag` hashes the
 * file's content key and the settings, so a changed file or setting makes a
 * new one, and any cached file that covers what a clip plays is reused.
 * 48 kHz FLAC with the source's channels (mono stays mono; otherwise the
 * cleaned mono sound on both sides), so the render's mix and the browser
 * spread it at the same level as the original.
 *
 * Node only (ffmpeg, child processes).
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Clip } from "../schema/project.js";
import { contentKey, hashString } from "./content-key.js";
import { FfmpegError, run, runFfmpeg, runFfprobe } from "./ffmpeg.js";
import { CACHE_DIR } from "./proxy.js";
import { t } from "../i18n/index.js";

export type VoiceSettings = NonNullable<Clip["audio"]["voice"]>;
export type VoiceStrength = NonNullable<VoiceSettings["strength"]>;

/** deep-filter's attenuation limit (dB) for each strength: 100 takes away all the noise it finds. */
export const LOCAL_ATTENUATION: Record<VoiceStrength, number> = { light: 12, medium: 24, strong: 100 };

/** A part of the source file, in seconds. */
export interface VoiceRange {
  start: number;
  end: number;
}

/** A cleaned file and the part of the source it covers. */
export interface VoiceFile extends VoiceRange {
  file: string;
}

/** Sends sound to an online isolator and returns the cleaned sound (any format ffmpeg reads). */
export type IsolateFn = (audio: { name: string; type: string; data: Uint8Array }, signal?: AbortSignal) => Promise<Uint8Array>;

const exe = process.platform === "win32" ? ".exe" : "";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * The `deep-filter` binary: CHRIS_DEEPFILTER (the app sets it to the one it
 * ships), then `vendor/deep-filter` (npm run deepfilter), then the PATH.
 */
export function deepFilterPath(): string {
  const env = process.env.CHRIS_DEEPFILTER;
  if (env) return env;
  const vendored = path.join(repoRoot, "vendor", "deep-filter", "deep-filter" + exe);
  if (existsSync(vendored)) return vendored;
  return "deep-filter" + exe;
}

export function voiceFolder(projectDir: string): string {
  return path.join(projectDir, CACHE_DIR, "voice");
}

/** Hash of the source file (content key) and the settings that change the result. */
export function voiceTag(fileKey: string, v: VoiceSettings): string {
  return hashString(contentKey({ fileKey, engine: v.engine, ...(v.engine === "local" ? { strength: v.strength ?? "medium" } : {}) }));
}

/** voiceTag of a media file as it is now (path, size, modification time: the same content key as transcripts). */
export function voiceTagFor(info: { path: string; size: number; mtimeMs: number }, v: VoiceSettings): string {
  return voiceTag(contentKey({ path: path.resolve(info.path), size: info.size, mtime: Math.round(info.mtimeMs) }), v);
}

/** Same settings, same cleaned sound. */
export function sameVoice(a: VoiceSettings | undefined, b: VoiceSettings | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.engine === b.engine && (a.engine !== "local" || (a.strength ?? "medium") === (b.strength ?? "medium"));
}

/** What to make for a clip playing [srcIn, srcIn + duration] of a source `sourceDuration` long (0: unknown). */
export function voiceRange(srcIn: number, duration: number, sourceDuration: number): VoiceRange {
  const start = Math.max(0, Math.floor(srcIn - 1));
  let end = Math.ceil(srcIn + duration + 1);
  if (sourceDuration > 0) end = Math.min(end, Math.ceil(sourceDuration * 1000) / 1000);
  return { start, end: Math.max(end, start + 0.001) };
}

const NAME = /^([0-9a-f]+)_(\d+)_(\d+)\.flac$/;

/** A cached cleaned file with this tag that covers `need` (the shortest one), or null. */
export async function findVoiceFile(projectDir: string, tag: string, need: VoiceRange): Promise<VoiceFile | null> {
  const dir = voiceFolder(projectDir);
  const names = await readdir(dir).catch(() => [] as string[]);
  let best: VoiceFile | null = null;
  for (const n of names) {
    const m = NAME.exec(n);
    if (!m || m[1] !== tag) continue;
    const start = Number(m[2]) / 1000;
    const end = Number(m[3]) / 1000;
    if (start > need.start + 1e-3 || end < need.end - 1e-3) continue;
    if (!best || end - start < best.end - best.start) best = { file: path.join(dir, n), start, end };
  }
  return best;
}

export interface MakeVoiceOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** The online engine (required for "elevenlabs"). */
  isolate?: IsolateFn;
}

/**
 * Makes the cleaned file of `range` of `source` (its first audio stream) and
 * returns it. Throws a clear message when the engine is missing or fails.
 */
export async function makeVoiceFile(projectDir: string, source: string, tag: string, v: VoiceSettings, range: VoiceRange, opts: MakeVoiceOptions = {}): Promise<VoiceFile> {
  const dir = voiceFolder(projectDir);
  const work = path.join(dir, `work-${process.pid}-${randomUUID().slice(0, 8)}`);
  await mkdir(work, { recursive: true });
  const len = range.end - range.start;
  const p = (f: number) => opts.onProgress?.(Math.max(0, Math.min(1, f)));
  try {
    // 48 kHz mono: what DeepFilterNet works at (and plenty for the isolator).
    const input = path.join(work, "in.wav");
    await runFfmpeg(["-ss", String(range.start), "-t", String(len), "-i", source, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", input], {
      signal: opts.signal,
      totalSeconds: len,
      onProgress: (f) => p(f * 0.1),
    });
    let cleaned: string;
    if (v.engine === "local") {
      const outDir = path.join(work, "out");
      await mkdir(outDir, { recursive: true });
      const bin = deepFilterPath();
      p(0.15);
      try {
        // -D: compensate the model's delay, so the cleaned sound lines up with the picture.
        await run(bin, ["-D", "-a", String(LOCAL_ATTENUATION[v.strength ?? "medium"]), "-o", outDir, input], { signal: opts.signal });
      } catch (e) {
        if (opts.signal?.aborted) throw e;
        if (e instanceof FfmpegError && !e.stderr && /not found/.test(e.message)) throw new Error(t("voice.noEngine"));
        throw new Error(t("voice.engineFailed", { message: String((e as Error).message).slice(-300) }));
      }
      cleaned = path.join(outDir, "in.wav");
      if (!existsSync(cleaned)) throw new Error(t("voice.engineFailed", { message: "no output" }));
    } else {
      if (!opts.isolate) throw new Error(t("voice.needsApp"));
      // FLAC: half the upload of WAV, nothing lost.
      const flac = path.join(work, "in.flac");
      await runFfmpeg(["-i", input, "-c:a", "flac", flac], { signal: opts.signal });
      p(0.2);
      const data = await opts.isolate({ name: "audio.flac", type: "audio/flac", data: await readFile(flac) }, opts.signal);
      cleaned = path.join(work, "isolated");
      await writeFile(cleaned, data);
    }
    p(0.85);
    // Exactly `len` long (padded with silence or cut), 48 kHz, with the source's
    // channels: a mono source stays mono (the render and the browser spread it the
    // same way as the original), anything else becomes the same sound on both sides.
    const mono = (await sourceChannels(source)) === 1;
    const name = `${tag}_${Math.round(range.start * 1000)}_${Math.round(range.end * 1000)}.flac`;
    const tmp = path.join(work, "final.flac");
    await runFfmpeg(["-i", cleaned, "-af", `aresample=48000,${mono ? "pan=mono|c0=c0" : "pan=stereo|c0=c0|c1=c0"},apad=whole_dur=${len}`, "-t", String(len), "-c:a", "flac", tmp], { signal: opts.signal });
    const file = path.join(dir, name);
    await rename(tmp, file);
    p(1);
    return { file, start: range.start, end: range.end };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Channels of the first audio stream (0: unknown). */
async function sourceChannels(file: string): Promise<number> {
  const out = await runFfprobe(["-select_streams", "a:0", "-show_entries", "stream=channels", "-of", "csv=p=0", file]).catch(() => "");
  return Number(out.trim().split(/\s+/)[0]) || 0;
}

/** Cleaned files not in `keep` (paths), e.g. of settings no clip uses anymore. */
export async function pruneVoiceFiles(projectDir: string, keep: Set<string>): Promise<void> {
  const dir = voiceFolder(projectDir);
  for (const n of await readdir(dir).catch(() => [] as string[])) {
    const f = path.join(dir, n);
    if (NAME.test(n) && !keep.has(f)) await rm(f, { force: true });
  }
}
