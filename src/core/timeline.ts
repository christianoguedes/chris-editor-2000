/**
 * Turns a validated project + media info into a flat, resolved list of clips
 * (absolute timing, stacking order, source sizes). Shared by render and preview.
 * No Node imports.
 */
import { clipDuration, frameSize, type Asset, type Clip, type Project } from "../schema/project.js";
import { hasKeyframes, valueAt } from "./animation.js";
import type { CompositionSound } from "./composition-audio.js";

/** The subset of MediaInfo the timeline needs (keeps this module browser-safe). */
export interface SourceInfo {
  kind: "video" | "image" | "audio";
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  /** HDR source: the browser cannot show the original; the proxy is tone mapped. */
  hdr?: boolean;
  /** Transfer characteristic (render: picks the tone mapping). */
  transfer?: string;
  /** Rendered with transparency (HyperFrames animation): decoded with libvpx-vp9. */
  alpha?: boolean;
  /** YUV matrix of a video source (render: untagged video is treated as BT.709, like the browser). */
  colorSpace?: string;
  /** HyperFrames animation: the sounds inside the composition, played by the editor's mixer (composition time). */
  sounds?: CompositionSound[];
}

/** A linear 0→1 (in) or 1→0 (out) ramp, in timeline seconds. */
export interface Ramp {
  start: number;
  duration: number;
}

/** A cross dissolve between two touching clips, for drawing it on the timeline. */
export interface Dissolve {
  /** Time of the cut (where the clips touch). */
  cut: number;
  /** Seconds before / after the cut (they differ when a clip lacks footage). */
  before: number;
  after: number;
  /** Clip ids: outgoing (A) and incoming (B). */
  from: string;
  to: string;
}

export interface ResolvedClip {
  clip: Clip;
  asset: Asset;
  source: SourceInfo;
  /** Index of the clip's track: higher = drawn on top. */
  layer: number;
  /**
   * Timeline span actually drawn/played. Equals the clip's own span except
   * around a cross dissolve, where the clips get extra footage ("handles").
   */
  start: number;
  end: number;
  duration: number;
  /** Source time shown at `start` (= clip.in, minus the handle before a dissolve). */
  srcIn: number;
  /** Opacity ramps from transitions (multiply the clip's opacity). */
  fadeIn?: Ramp;
  fadeOut?: Ramp;
  /** Volume ramps (fades and cross dissolves). */
  audioIn?: Ramp;
  audioOut?: Ramp;
  /** The clip's own audio fades (`audio.fadeIn/fadeOut`), multiplied with the ramps above. */
  soundIn?: Ramp;
  soundOut?: Ramp;
  /** Cross dissolve that brings this clip in. */
  dissolve?: Dissolve;
  /** Track/clip-level visibility and audibility. */
  visible: boolean;
  audible: boolean;
}

export interface ResolvedTimeline {
  width: number;
  height: number;
  fps: number;
  duration: number;
  /** Sorted bottom layer first, then by start time. */
  clips: ResolvedClip[];
  /** Every cross dissolve, for the timeline view. */
  dissolves: Dissolve[];
  warnings: string[];
}

/**
 * `skipMissing`: clips whose file has no media info (missing file, still being
 * read) are left out with a warning instead of failing. The editor uses it so
 * one bad path does not blank the whole preview; the render does not.
 */
export function resolveTimeline(project: Project, sources: Map<string, SourceInfo>, opts: { skipMissing?: boolean } = {}): ResolvedTimeline {
  const { width, height } = frameSize(project);
  const warnings: string[] = [];
  const trackIndex = new Map(project.tracks.map((t, i) => [t.id, i]));
  const tracks = new Map(project.tracks.map((t) => [t.id, t]));
  const assets = new Map(project.assets.map((a) => [a.id, a]));

  const clips: ResolvedClip[] = [];
  for (const clip of project.clips) {
    const asset = assets.get(clip.asset)!;
    const source = sources.get(asset.id);
    if (!source) {
      if (!opts.skipMissing) throw new Error(`no media info for asset "${asset.id}"`);
      warnings.push(`clip "${clip.id}": file of "${asset.id}" not available — left out`);
      continue;
    }
    const track = tracks.get(clip.track)!;

    let duration = clipDuration(clip, source.kind === "image" ? undefined : source.duration);
    if (source.kind !== "image" && source.duration > 0 && clip.in + duration > source.duration + 0.05) {
      warnings.push(
        `clip "${clip.id}": asks for ${(clip.in + duration).toFixed(2)}s but "${asset.id}" is only ${source.duration.toFixed(2)}s long — trimmed`,
      );
      duration = Math.max(0, source.duration - clip.in);
    }
    if (duration <= 0) {
      warnings.push(`clip "${clip.id}": empty after trimming — skipped`);
      continue;
    }
    const opacityKf = clip.keyframes?.opacity;
    clips.push({
      clip,
      asset,
      source,
      layer: trackIndex.get(clip.track)!,
      start: clip.start,
      end: clip.start + duration,
      duration,
      srcIn: clip.in,
      visible:
        !track.hidden && source.kind !== "audio" && (opacityKf?.length ? opacityKf.some((k) => k.v > 0) : clip.transform.opacity > 0),
      audible:
        !track.muted &&
        !clip.audio.muted &&
        (clip.keyframes?.volume?.length ? clip.keyframes.volume.some((k) => k.v > 0) : clip.audio.volume > 0) &&
        source.hasAudio &&
        source.kind !== "image",
      soundIn: clip.audio.fadeIn ? { start: clip.start, duration: Math.min(clip.audio.fadeIn, duration) } : undefined,
      soundOut: clip.audio.fadeOut ? { start: clip.start + duration - Math.min(clip.audio.fadeOut, duration), duration: Math.min(clip.audio.fadeOut, duration) } : undefined,
    });
  }
  const dissolves = applyTransitions(clips, project.format.fps, warnings);
  clips.sort((a, b) => a.layer - b.layer || a.start - b.start);

  const lastClip = clips.reduce((m, c) => Math.max(m, c.end), 0);
  const lastSub = project.subtitles.hidden ? 0 : project.subtitles.items.reduce((m, s) => Math.max(m, s.end), 0);
  const duration = project.duration ?? Math.max(lastClip, lastSub);
  if (duration <= 0) warnings.push("the project is empty (duration 0)");

  return { width, height, fps: project.format.fps, duration, clips, dissolves, warnings };
}

/**
 * Turns transitionIn/transitionOut into ramps. Two clips that touch on the
 * same track get a cross dissolve centered on the cut, like Premiere: the
 * incoming clip starts earlier (using footage before its `in`) and fades in
 * over the outgoing clip, which plays on (using footage after its end).
 * When a clip lacks footage on one side, the dissolve shifts to the other
 * side; with no footage at all it is skipped with a warning.
 */
function applyTransitions(clips: ResolvedClip[], fps: number, warnings: string[]): Dissolve[] {
  const dissolves: Dissolve[] = [];
  const frame = 1 / fps;
  const byTrack = new Map<number, ResolvedClip[]>();
  for (const c of clips) {
    if (!byTrack.has(c.layer)) byTrack.set(c.layer, []);
    byTrack.get(c.layer)!.push(c);
  }
  const usedOut = new Set<ResolvedClip>();
  const usedIn = new Set<ResolvedClip>();
  for (const list of byTrack.values()) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 0; i + 1 < list.length; i++) {
      const a = list[i];
      const b = list[i + 1];
      if (Math.abs(a.end - b.start) > frame / 2) continue;
      // A dissolve made as a fade (cross: false) stays a fade when a clip is placed against it.
      const tr = [b.clip.transitionIn, a.clip.transitionOut].find((t) => t && t.cross !== false);
      if (!tr) continue;
      usedOut.add(a);
      usedIn.add(b);
      const want = Math.min(tr.duration, a.duration, b.duration);
      const handleB = b.source.kind === "image" ? Infinity : b.srcIn;
      const handleA = a.source.kind === "image" ? Infinity : Math.max(0, a.source.duration - (a.srcIn + a.duration));
      let before = Math.min(want / 2, handleB);
      const after = Math.min(want - before, handleA);
      before = Math.min(want - after, handleB);
      const total = before + after;
      if (total < frame) {
        warnings.push(`dissolve between "${a.clip.id}" and "${b.clip.id}": no extra footage around the cut — skipped`);
        continue;
      }
      if (total < want - frame / 2) {
        warnings.push(`dissolve between "${a.clip.id}" and "${b.clip.id}": only ${total.toFixed(2)}s of extra footage — shortened`);
      }
      const cut = b.start;
      b.start -= before;
      b.srcIn -= before;
      b.duration += before;
      a.end += after;
      a.duration += after;
      const ramp = { start: cut - before, duration: total };
      b.fadeIn = ramp;
      b.audioIn = ramp;
      a.audioOut = ramp;
      const d: Dissolve = { cut, before, after, from: a.clip.id, to: b.clip.id };
      b.dissolve = d;
      dissolves.push(d);
    }
  }
  // Transitions without a touching neighbor: fade from/to transparent (and silence).
  for (const c of clips) {
    const tin = c.clip.transitionIn;
    if (tin && !usedIn.has(c)) {
      const ramp = { start: c.start, duration: Math.min(tin.duration, c.duration) };
      c.fadeIn = ramp;
      c.audioIn = ramp;
    }
    const tout = c.clip.transitionOut;
    if (tout && !usedOut.has(c)) {
      const d = Math.min(tout.duration, c.duration);
      const ramp = { start: c.end - d, duration: d };
      c.fadeOut = ramp;
      c.audioOut = ramp;
    }
  }
  return dissolves;
}

const rampIn = (r: Ramp | undefined, t: number) => (r ? Math.min(1, Math.max(0, (t - r.start) / r.duration)) : 1);
const rampOut = (r: Ramp | undefined, t: number) => (r ? Math.min(1, Math.max(0, (r.start + r.duration - t) / r.duration)) : 1);

/** Opacity of a clip at timeline time t: keyframes/static × transition ramps. */
export function opacityAt(c: ResolvedClip, t: number): number {
  const base = hasKeyframes(c.clip, "opacity") ? valueAt(c.clip.keyframes!.opacity!, t - c.clip.start) : c.clip.transform.opacity;
  return base * rampIn(c.fadeIn, t) * rampOut(c.fadeOut, t);
}

/** Volume multiplier from fades/dissolves at timeline time t (0..1). */
export function audioGainAt(c: ResolvedClip, t: number): number {
  return rampIn(c.audioIn, t) * rampOut(c.audioOut, t) * rampIn(c.soundIn, t) * rampOut(c.soundOut, t);
}

/** True when the clip's opacity changes over time. */
export function hasAnimatedOpacity(c: ResolvedClip): boolean {
  const k = c.clip.keyframes?.opacity;
  return !!(c.fadeIn || c.fadeOut || (k && k.some((x) => x.v !== k[0].v)));
}

/** Clips visible at time t, bottom layer first (what the preview draws). */
export function activeClipsAt(tl: ResolvedTimeline, t: number): ResolvedClip[] {
  return tl.clips.filter((c) => t >= c.start && t < c.end);
}

/** Source time (s) to show for a clip at timeline time t. */
export function sourceTimeAt(c: ResolvedClip, t: number): number {
  return c.srcIn + (t - c.start);
}
