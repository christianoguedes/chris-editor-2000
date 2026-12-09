/** Runs a render: resolves the project, builds the plan, calls ffmpeg. */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { filterScriptArgs, runFfmpeg, ffmpegPath, shellQuote } from "../core/ffmpeg.js";
import { assetPath, resolveLoaded, type LoadedProject } from "../core/project-io.js";
import type { ProbeCache } from "../core/probe.js";
import { CACHE_DIR, ensureProxy } from "../core/proxy.js";

/** Short side of draft renders (px). */
const DRAFT_SHORT_SIDE = 480;
import { buildRenderPlan, shiftSubtitles, type RenderPlan } from "./plan.js";
import { animatedCaptions, tarjaSpans } from "../core/captions.js";
import { ensureCaptionsVideo } from "./captions.js";
import { customValues } from "../core/hf-variables.js";


export interface RenderOptions {
  /** Output file. Default: project.render.output (or out/draft.mp4 for drafts). */
  output?: string;
  /**
   * Draft: renders from the proxies at preview resolution (~480p), fast x264.
   * Useful for an agent to check an edit quickly.
   */
  draft?: boolean;
  onProgress?: (fraction: number, stage: string) => void;
  signal?: AbortSignal;
  probeCache?: ProbeCache;
  /** Keep the temp folder with graph.txt / subs.ass (debugging). */
  keepTemp?: boolean;
  /** Render only this part of the timeline (seconds). */
  range?: { start: number; end: number };
  /** Single image of the frame at range.start (output: .png or .jpg). */
  still?: boolean;
}

export interface RenderResult {
  output: string;
  duration: number;
  width: number;
  height: number;
  warnings: string[];
  /** Copy-pasteable command (run from `workDir`). */
  command: string;
  workDir: string;
}

export async function prepareRender(lp: LoadedProject, opts: RenderOptions = {}) {
  const { timeline, media } = await resolveLoaded(lp, opts.probeCache);
  if (timeline.duration <= 0) throw new Error("nothing to render: the project has no clips or subtitles");

  const output = path.resolve(
    lp.dir,
    opts.output ?? (opts.still ? "out/frame.png" : opts.draft ? "out/draft.mp4" : lp.project.render.output),
  );
  const inputs = new Map<string, string>();
  // Animation clips with their own variable values render separately (below);
  // an animation whose clips all have their own values needs no shared render.
  const clipVars = new Map(timeline.clips.map((c) => [c.clip.id, media.get(c.asset.id)?.hyperframes ? customValues(c.clip.variables, media.get(c.asset.id)!.hyperframes!.variables) : undefined]));
  const videoAssets = [...new Set(timeline.clips.filter((c) => !clipVars.get(c.clip.id)).map((c) => c.asset.id))];

  for (const [i, id] of videoAssets.entries()) {
    const info = media.get(id)!;
    let file = info.path;
    // Animations always play from their render (WebM with alpha); videos use proxies in drafts.
    if ((opts.draft && info.kind === "video") || info.hyperframes) {
      file =
        (await ensureProxy(
          lp.dir,
          info,
          (p) => opts.onProgress?.((i + p) / videoAssets.length, "proxies"),
          opts.signal,
        )) ?? file;
    }
    inputs.set(id, file);
  }

  // Animation clips with their own variable values: one render per set of values (cached by them).
  const clipInputs = new Map<string, string>();
  for (const c of timeline.clips) {
    const info = media.get(c.asset.id);
    const vars = clipVars.get(c.clip.id);
    if (!info || !vars) continue;

    opts.onProgress?.(0, "animações");
    const file = await ensureProxy(lp.dir, info, undefined, opts.signal, vars);
    if (file) clipInputs.set(c.clip.id, file);
  }

  // Animated subtitles: rendered by HyperFrames for exactly the rendered part.
  let captionsVideo: string | undefined;
  if (animatedCaptions(lp.project)) {
    const scale = opts.draft ? DRAFT_SHORT_SIDE / Math.min(timeline.width, timeline.height) : 1;
    const R0 = Math.max(0, opts.range?.start ?? 0);
    const R1 = Math.min(timeline.duration, opts.range?.end ?? timeline.duration);
    const D = opts.still ? 2 / timeline.fps : R1 - R0;
    if (shiftSubtitles(lp.project, R0, D).subtitles.items.length) {
      opts.onProgress?.(0, "legendas");
      const whole = R0 === 0 && D >= timeline.duration - 1e-6;
      captionsVideo = await ensureCaptionsVideo(lp.project, {
        dir: lp.dir,
        duration: timeline.duration,
        range: whole ? undefined : { start: R0, end: R0 + D },
        scale,
        // The editor shows the same animation: drafts and still frames animate too.
        animate: true,
        tarjas: tarjaSpans(timeline.clips),
        signal: opts.signal,
      });
    }
  }

  const fontsDir = path.join(lp.dir, "fonts");
  // Unique per render: two renders of the same project can start in the same millisecond.
  const workDir = path.join(lp.dir, CACHE_DIR, `render-${Date.now()}-${process.pid}-${randomUUID().slice(0, 8)}`);
  const plan = buildRenderPlan(lp.project, timeline, {
    inputFor: (id, clipId) => (clipId && clipInputs.get(clipId)) || inputs.get(id) || assetPath(lp.dir, lp.project.assets.find((a) => a.id === id)!.path),
    output,
    outputScale: opts.draft ? DRAFT_SHORT_SIDE / Math.min(timeline.width, timeline.height) : 1,
    proxyInputs: opts.draft,
    quality: opts.draft ? { videoCodec: "h264", crf: 28, preset: "veryfast", audioBitrate: "128k" } : undefined,
    fontsDir: existsSync(fontsDir) ? path.relative(workDir, fontsDir) : undefined,
    filterScriptArgs: await filterScriptArgs("graph.txt"),
    range: opts.range,
    still: opts.still,
    captionsVideo,
    soundInput: (id, i) => {
      const s = media.get(id)?.sounds?.[i];
      return s && existsSync(s.file) ? s.file : undefined;
    },
  });
  return { plan, workDir, output };
}

export async function render(lp: LoadedProject, opts: RenderOptions = {}): Promise<RenderResult> {
  const { plan, workDir, output } = await prepareRender(lp, opts);
  await mkdir(workDir, { recursive: true });
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(path.join(workDir, "graph.txt"), plan.filterGraph, "utf8");
  if (plan.ass) await writeFile(path.join(workDir, "subs.ass"), plan.ass, "utf8");
  for (const [name, text] of Object.entries(plan.files)) await writeFile(path.join(workDir, name), text, "utf8");

  const command = commandLine(plan);
  try {
    await runFfmpeg(plan.args, {
      cwd: workDir,
      totalSeconds: plan.duration,
      onProgress: (p) => opts.onProgress?.(p, "render"),
      signal: opts.signal,
    });
  } finally {
    if (!opts.keepTemp) await rm(workDir, { recursive: true, force: true });
  }
  return { output, duration: plan.duration, width: plan.width, height: plan.height, warnings: plan.warnings, command, workDir };
}

export function commandLine(plan: RenderPlan): string {
  return [ffmpegPath(), "-y", ...plan.args].map(shellQuote).join(" ");
}
