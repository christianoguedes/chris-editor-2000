/**
 * Compiles a resolved timeline into an ffmpeg command (inputs + filter graph).
 *
 * Graph shape:
 *
 *   color (background, full duration) ─┐
 *   clip on layer 0 ──── chroma/crop/scale ─ overlay ─┐
 *   clip on layer 1 ──────────────────────── overlay ─┤ ... ─ ass (subtitles) ─ [vout]
 *
 *   silence (full duration) ─┐
 *   audio of each audible clip ─ volume/delay ─ amix ─ [aout]
 *
 * Every clip is its own input, seeked with `-ss in -t duration`, then shifted
 * to its timeline start with setpts. Geometry comes from core/layout so the
 * preview places things identically.
 */
import { even, placeClip, rotatedBounds, visibleRegion } from "../core/layout.js";
import type { ResolvedClip, ResolvedTimeline } from "../core/timeline.js";
import { resolveKeyColor, type Project } from "../schema/project.js";
import { buildAss } from "./ass.js";

export interface PlanOptions {
  /** Absolute path of the media file to read for each asset id (original or proxy). */
  inputFor: (assetId: string) => string;
  /** Multiplies the output size (draft renders use < 1). Default 1. */
  outputScale?: number;
  output: string;
  /** Overrides project.render. */
  quality?: { videoCodec: "h264" | "prores"; crf: number; preset: string; audioBitrate: string };
  /** Directory (relative to ffmpeg's cwd) with extra fonts for subtitles, if any. */
  fontsDir?: string;
  /** How to pass graph.txt to ffmpeg (depends on its version). Default: ffmpeg 7+ syntax. */
  filterScriptArgs?: string[];
}

export interface RenderPlan {
  /** ffmpeg arguments (without the binary). Expects cwd to contain the files below. */
  args: string[];
  /** Contents of graph.txt (passed with -/filter_complex or -filter_complex_script). */
  filterGraph: string;
  /** Contents of subs.ass, or null when there are no subtitles. */
  ass: string | null;
  width: number;
  height: number;
  duration: number;
  warnings: string[];
}

const f = (n: number, d = 6) => Number(n.toFixed(d)).toString();

/** "#RRGGBB" → "0xRRGGBB" (ffmpeg color syntax). */
const ffColor = (hex: string) => "0x" + hex.slice(1).toUpperCase();

export function buildRenderPlan(project: Project, tl: ResolvedTimeline, opts: PlanOptions): RenderPlan {
  const k = opts.outputScale ?? 1;
  const W = even(tl.width * k);
  const H = even(tl.height * k);
  const fps = tl.fps;
  const D = tl.duration;
  const warnings = [...tl.warnings];
  const q = opts.quality ?? project.render;

  const inputs: string[] = [];
  const graph: string[] = [];
  const audioLabels: string[] = [];

  graph.push(`color=c=${ffColor(project.format.background)}:s=${W}x${H}:r=${f(fps)}:d=${f(D)},format=yuv420p,setsar=1[base]`);
  let last = "base";

  const addInput = (c: ResolvedClip): number => {
    const file = opts.inputFor(c.asset.id);
    if (c.source.kind === "image") {
      inputs.push("-loop", "1", "-framerate", f(fps), "-t", f(c.duration), "-i", file);
    } else {
      inputs.push("-ss", f(c.clip.in), "-t", f(c.duration), "-i", file);
    }
    return inputs.filter((a) => a === "-i").length - 1;
  };

  let vi = 0;
  for (const c of tl.clips) {
    if (!c.visible && !c.audible) continue;
    if (c.start >= D) continue;
    const n = addInput(c);

    if (c.visible) {
      const chain = buildVideoChain(c, n, tl, k, fps);
      if (chain) {
        const out = `v${vi}`;
        graph.push(`${chain.filters}[c${vi}]`);
        graph.push(`[${last}][c${vi}]overlay=x=${chain.x}:y=${chain.y}:eof_action=pass[${out}]`);
        last = out;
        vi++;
      } else {
        warnings.push(`clip "${c.clip.id}" is completely outside the frame — not drawn`);
      }
    }

    if (c.audible) {
      const label = `a${audioLabels.length}`;
      const delayMs = Math.round(c.start * 1000);
      graph.push(
        `[${n}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
          `volume=${f(c.clip.audio.volume, 4)}` +
          (delayMs > 0 ? `,adelay=delays=${delayMs}:all=1` : "") +
          `[${label}]`,
      );
      audioLabels.push(label);
    }
  }

  // Subtitles on top of everything.
  const ass = project.subtitles.hidden || project.subtitles.items.length === 0 ? null : buildAss(project, W, H, k);
  const fonts = opts.fontsDir ? `:fontsdir=${escapeFilterValue(opts.fontsDir)}` : "";
  graph.push(`[${last}]${ass ? `ass=subs.ass${fonts},` : ""}format=yuv420p[vout]`);

  // Audio: silence of the full duration mixed with every clip's audio.
  graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${f(D)},aformat=sample_fmts=fltp[asil]`);
  if (audioLabels.length) {
    graph.push(
      `[asil]${audioLabels.map((l) => `[${l}]`).join("")}amix=inputs=${audioLabels.length + 1}:duration=first:dropout_transition=0:normalize=0,` +
        `atrim=duration=${f(D)}[aout]`,
    );
  } else {
    graph.push(`[asil]anull[aout]`);
  }

  const codec =
    q.videoCodec === "prores"
      ? ["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"]
      : ["-c:v", "libx264", "-preset", q.preset, "-crf", String(q.crf), "-pix_fmt", "yuv420p", "-profile:v", "high"];
  const audioCodec = q.videoCodec === "prores" ? ["-c:a", "pcm_s16le"] : ["-c:a", "aac", "-b:a", q.audioBitrate];

  // Tag the output as BT.709 so players decode it the same way the preview does.
  const colorTags = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"];

  const args = [
    ...inputs,
    ...(opts.filterScriptArgs ?? ["-/filter_complex", "graph.txt"]),
    "-map", "[vout]",
    "-map", "[aout]",
    ...codec,
    ...colorTags,
    "-r", f(fps),
    ...audioCodec,
    "-t", f(D),
    ...(q.videoCodec === "h264" ? ["-movflags", "+faststart"] : []),
    opts.output,
  ];

  return { args, filterGraph: graph.join(";\n") + "\n", ass, width: W, height: H, duration: D, warnings };
}

interface VideoChain {
  filters: string;
  x: number;
  y: number;
}

function buildVideoChain(c: ResolvedClip, n: number, tl: ResolvedTimeline, k: number, fps: number): VideoChain | null {
  const frame = { width: tl.width, height: tl.height };
  const p = placeClip({ width: c.source.width, height: c.source.height }, frame, c.clip.transform);
  const parts: string[] = [`[${n}:v]setpts=PTS-STARTPTS`];
  if (c.source.kind === "video") parts.push(`fps=${f(fps)}`);

  const key = c.clip.chromaKey?.enabled ? c.clip.chromaKey : undefined;
  const keyFilter = key
    ? `chromakey=color=${ffColor(resolveKeyColor(key.color))}:similarity=${f(key.similarity, 4)}:blend=${f(key.blend, 4)}`
    : null;
  const opacity = c.clip.transform.opacity;
  // RGB sources (PNG/JPG) are converted to YUV with BT.709, matching the
  // output tag below and how the browser shows them in the preview. Video
  // sources keep their YUV values untouched.
  const matrix = c.source.kind === "image" ? ":out_color_matrix=bt709:out_range=tv" : "";

  let x: number;
  let y: number;

  if (p.rotation % 360 === 0) {
    const vr = visibleRegion(p, frame);
    if (!vr) return null;
    const { src, dst } = vr;
    const cropped = src.x > 1e-6 || src.y > 1e-6 || src.width < 1 - 1e-6 || src.height < 1 - 1e-6;
    if (cropped) {
      parts.push(
        `crop=w='iw*${f(src.width)}':h='ih*${f(src.height)}':x='iw*${f(src.x)}':y='ih*${f(src.y)}'`,
      );
    }
    if (keyFilter) parts.push(keyFilter);
    const w = even(dst.width * k);
    const h = even(dst.height * k);
    parts.push(`scale=${w}:${h}:flags=lanczos${matrix}`, "setsar=1", "format=yuva420p");
    x = Math.round(dst.x * k);
    y = Math.round(dst.y * k);
  } else {
    if (keyFilter) parts.push(keyFilter);
    const w = even(p.width * k);
    const h = even(p.height * k);
    const rad = (p.rotation * Math.PI) / 180;
    const b = rotatedBounds(w, h, p.rotation);
    parts.push(
      `scale=${w}:${h}:flags=lanczos${matrix}`,
      "setsar=1",
      "format=yuva420p",
      `rotate=a=${f(rad)}:ow=${even(b.width)}:oh=${even(b.height)}:c=none`,
    );
    x = Math.round(p.cx * k - even(b.width) / 2);
    y = Math.round(p.cy * k - even(b.height) / 2);
  }

  if (opacity < 1) parts.push(`lut=a='val*${f(opacity, 4)}'`);
  if (c.start > 0) parts.push(`setpts=PTS+${f(c.start)}/TB`);
  return { filters: parts.join(","), x, y };
}

/** Escapes a value for use inside a filter option (colons, backslashes, quotes). */
function escapeFilterValue(v: string): string {
  return "'" + v.replace(/\\/g, "/").replace(/'/g, "'\\''").replace(/:/g, "\\:") + "'";
}
