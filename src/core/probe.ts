/** Media inspection with ffprobe. */
import { stat } from "node:fs/promises";
import path from "node:path";
import { runFfprobe } from "./ffmpeg.js";
import { compositionEntry, compositionFingerprint, isHyperframesPath, readComposition } from "./hyperframes.js";

export interface MediaInfo {
  path: string;
  kind: "video" | "image" | "audio";
  /** Seconds. Infinity-free: images report 0. */
  duration: number;
  /** Display size (rotation already applied). 0 for audio. */
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  videoCodec?: string;
  audioCodec?: string;
  /** Rotation from container metadata (degrees). */
  rotation: number;
  /** True for HDR (PQ / HLG) sources: tone mapped to SDR in the proxy and the render. */
  hdr: boolean;
  /** Video transfer characteristic (e.g. "smpte2084", "arib-std-b67", "bt709"). */
  transfer?: string;
  /** YUV matrix ("bt709", "bt470bg", "bt2020nc"...); undefined when the file does not say. */
  colorSpace?: string;
  /** Variable frame rate (phones): the proxy is made constant. */
  vfr: boolean;
  size: number;
  mtimeMs: number;
  /** HyperFrames composition: rendered to a WebM with alpha (its "proxy"), used by preview and render. */
  hyperframes?: { entry: string; key: string };
  /** The playable file has transparency (VP9 alpha): decode with libvpx-vp9. */
  alpha?: boolean;
}

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"]);
const IMAGE_CODECS = new Set(["png", "mjpeg", "webp", "bmp", "gif", "tiff"]);

interface FfStream {
  codec_type: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  color_transfer?: string;
  color_space?: string;
  tags?: Record<string, string>;
  side_data_list?: { rotation?: number }[];
  disposition?: { attached_pic?: number };
}

function parseRate(r?: string): number {
  if (!r) return 0;
  const [n, d] = r.split("/").map(Number);
  return d ? n / d : n || 0;
}

/** avg_frame_rate far from r_frame_rate means the frame rate varies (typical of phones). */
function isVfr(v: FfStream | undefined): boolean {
  const avg = parseRate(v?.avg_frame_rate);
  const r = parseRate(v?.r_frame_rate);
  return avg > 0 && r > 0 && Math.abs(avg - r) / r > 0.01;
}

/** A HyperFrames composition, described from its HTML (no ffprobe). */
async function probeComposition(file: string): Promise<MediaInfo> {
  const entry = compositionEntry(file);
  const c = await readComposition(entry);
  const fp = await compositionFingerprint(entry);
  return {
    path: entry,
    kind: "video",
    duration: c.duration,
    width: c.width,
    height: c.height,
    fps: c.fps,
    hasAudio: false,
    rotation: 0,
    hdr: false,
    colorSpace: "bt709",
    vfr: false,
    size: fp.size,
    mtimeMs: fp.mtimeMs,
    hyperframes: { entry, key: fp.key },
    alpha: true,
  };
}

export async function probe(file: string): Promise<MediaInfo> {
  if (isHyperframesPath(file)) return probeComposition(file);
  const abs = path.resolve(file);
  const st = await stat(abs);
  const out = await runFfprobe(["-print_format", "json", "-show_format", "-show_streams", abs]);
  const data = JSON.parse(out) as { streams: FfStream[]; format: { duration?: string } };

  const v = data.streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const a = data.streams.find((s) => s.codec_type === "audio");
  const ext = path.extname(abs).toLowerCase();
  const isImage = !!v && (IMAGE_EXT.has(ext) || IMAGE_CODECS.has(v.codec_name ?? "")) && ext !== ".gif";

  let rotation = 0;
  if (v) {
    const sd = v.side_data_list?.find((s) => typeof s.rotation === "number");
    rotation = sd?.rotation ?? Number(v.tags?.rotate ?? 0);
  }
  let width = v?.width ?? 0;
  let height = v?.height ?? 0;
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];

  const duration = isImage ? 0 : Number(data.format.duration ?? v?.duration ?? 0) || 0;

  return {
    path: abs,
    kind: isImage ? "image" : v ? "video" : "audio",
    duration,
    width,
    height,
    fps: parseRate(v?.avg_frame_rate) || parseRate(v?.r_frame_rate),
    hasAudio: !!a,
    videoCodec: v?.codec_name,
    audioCodec: a?.codec_name,
    rotation,
    hdr: v?.color_transfer === "smpte2084" || v?.color_transfer === "arib-std-b67",
    transfer: v?.color_transfer,
    colorSpace: v?.color_space && v.color_space !== "unknown" ? v.color_space : undefined,
    vfr: isVfr(v),
    size: st.size,
    mtimeMs: st.mtimeMs,
  };
}

/** Probes many files with a small cache keyed by path+size+mtime. */
export class ProbeCache {
  private cache = new Map<string, Promise<MediaInfo>>();

  async get(file: string): Promise<MediaInfo> {
    const abs = path.resolve(file);
    // A composition depends on every file in its folder.
    const key = isHyperframesPath(abs) ? `${abs}|${(await compositionFingerprint(compositionEntry(abs))).key}` : await (async () => {
      const st = await stat(abs);
      return `${abs}|${st.size}|${st.mtimeMs}`;
    })();
    let p = this.cache.get(key);
    if (!p) {
      p = probe(abs);
      this.cache.set(key, p);
      p.catch(() => this.cache.delete(key));
    }
    return p;
  }
}
