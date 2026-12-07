/**
 * Preview proxies: light copies of the video sources used only by the preview.
 *
 * - shortest side 480 px (never upscaled)
 * - a keyframe every 10 frames, so seeking/jumping between clips is instant
 * - same timestamps as the original (`-fps_mode passthrough`), so every time in
 *   project.json is valid for both proxy and original
 * - cached in <project>/.chris-cache/proxies/<hash>.mp4, keyed by path+size+mtime
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { runFfmpeg } from "./ffmpeg.js";
import type { MediaInfo } from "./probe.js";

export const PROXY_SHORT_SIDE = 480;
export const CACHE_DIR = ".chris-cache";

export function proxyPath(projectDir: string, info: Pick<MediaInfo, "path" | "size" | "mtimeMs">): string {
  const hash = createHash("sha1")
    .update(`${info.path}|${info.size}|${Math.round(info.mtimeMs)}|v1`)
    .digest("hex")
    .slice(0, 16);
  return path.join(projectDir, CACHE_DIR, "proxies", `${path.basename(info.path, path.extname(info.path)).slice(0, 40)}-${hash}.mp4`);
}

export function hasProxy(projectDir: string, info: MediaInfo): boolean {
  return info.kind !== "video" || existsSync(proxyPath(projectDir, info));
}

export function proxyArgs(input: string, output: string, info: MediaInfo): string[] {
  const s = PROXY_SHORT_SIDE;
  const scale = `scale=w='if(gte(iw,ih),-2,min(${s},iw))':h='if(gte(iw,ih),min(${s},ih),-2)':flags=bilinear`;
  return [
    "-i", input,
    "-map", "0:v:0",
    ...(info.hasAudio ? ["-map", "0:a:0"] : []),
    "-vf", `${scale},format=yuv420p`,
    "-fps_mode", "passthrough",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "26",
    "-g", "10", "-keyint_min", "10", "-sc_threshold", "0", "-bf", "0",
    ...(info.hasAudio ? ["-c:a", "aac", "-b:a", "128k", "-ac", "2"] : []),
    "-movflags", "+faststart",
    "-map_metadata", "-1",
    output,
  ];
}

/** Creates the proxy if missing. Returns its path (or null for non-video media). */
export async function ensureProxy(
  projectDir: string,
  info: MediaInfo,
  onProgress?: (f: number) => void,
  signal?: AbortSignal,
): Promise<string | null> {
  if (info.kind !== "video") return null;
  const out = proxyPath(projectDir, info);
  if (existsSync(out)) {
    onProgress?.(1);
    return out;
  }
  await mkdir(path.dirname(out), { recursive: true });
  const tmp = out.replace(/\.mp4$/, `.part-${process.pid}.mp4`);
  try {
    await runFfmpeg(proxyArgs(info.path, tmp, info), { onProgress, totalSeconds: info.duration, signal });
    await rename(tmp, out);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
  return out;
}
