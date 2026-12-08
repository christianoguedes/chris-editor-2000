/**
 * Audio waveforms for the timeline: the loudest sample of each 1/50 s, 0..255,
 * cached in <project>/.chris-cache/waveforms/.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { runFfmpeg } from "./ffmpeg.js";
import type { MediaInfo } from "./probe.js";
import { CACHE_DIR } from "./proxy.js";

export const WAVEFORM_RATE = 50;
const SAMPLE_RATE = 2000;

export interface Waveform {
  /** Peaks per second. */
  rate: number;
  /** Base64 of one byte per peak (0..255). */
  peaks: string;
}

function cachePath(projectDir: string, info: Pick<MediaInfo, "path" | "size" | "mtimeMs">): string {
  const hash = createHash("sha1").update(`${info.path}|${info.size}|${Math.round(info.mtimeMs)}|w1`).digest("hex").slice(0, 16);
  return path.join(projectDir, CACHE_DIR, "waveforms", `${hash}.json`);
}

const running = new Map<string, Promise<Waveform>>();

/** The waveform of a file's first audio stream (null if it has none). */
export async function ensureWaveform(projectDir: string, info: MediaInfo): Promise<Waveform | null> {
  if (!info.hasAudio) return null;
  const file = cachePath(projectDir, info);
  if (existsSync(file)) return JSON.parse(await readFile(file, "utf8")) as Waveform;
  let job = running.get(file);
  if (!job) {
    job = compute(info, file).finally(() => running.delete(file));
    running.set(file, job);
  }
  return job;
}

async function compute(info: MediaInfo, file: string): Promise<Waveform> {
  await mkdir(path.dirname(file), { recursive: true });
  const raw = `${file}.${process.pid}.raw`;
  try {
    await runFfmpeg(["-y", "-i", info.path, "-map", "0:a:0", "-ac", "1", "-ar", String(SAMPLE_RATE), "-f", "s16le", "-c:a", "pcm_s16le", raw]);
    const pcm = await readFile(raw);
    const per = SAMPLE_RATE / WAVEFORM_RATE;
    const n = Math.ceil(pcm.length / 2 / per);
    const peaks = Buffer.alloc(n);
    for (let i = 0; i < n; i++) {
      let max = 0;
      const end = Math.min(pcm.length / 2, (i + 1) * per);
      for (let j = i * per; j < end; j++) max = Math.max(max, Math.abs(pcm.readInt16LE(j * 2)));
      // Square root: quiet speech stays visible next to loud music.
      peaks[i] = Math.round(Math.sqrt(max / 32768) * 255);
    }
    const w: Waveform = { rate: WAVEFORM_RATE, peaks: peaks.toString("base64") };
    await writeFile(file, JSON.stringify(w));
    return w;
  } finally {
    await rm(raw, { force: true });
  }
}
