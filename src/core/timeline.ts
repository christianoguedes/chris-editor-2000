/**
 * Turns a validated project + media info into a flat, resolved list of clips
 * (absolute timing, stacking order, source sizes). Shared by render and preview.
 * No Node imports.
 */
import { clipDuration, frameSize, type Asset, type Clip, type Project } from "../schema/project.js";

/** The subset of MediaInfo the timeline needs (keeps this module browser-safe). */
export interface SourceInfo {
  kind: "video" | "image" | "audio";
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export interface ResolvedClip {
  clip: Clip;
  asset: Asset;
  source: SourceInfo;
  /** Index of the clip's track: higher = drawn on top. */
  layer: number;
  start: number;
  end: number;
  duration: number;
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
  warnings: string[];
}

export function resolveTimeline(project: Project, sources: Map<string, SourceInfo>): ResolvedTimeline {
  const { width, height } = frameSize(project);
  const warnings: string[] = [];
  const trackIndex = new Map(project.tracks.map((t, i) => [t.id, i]));
  const tracks = new Map(project.tracks.map((t) => [t.id, t]));
  const assets = new Map(project.assets.map((a) => [a.id, a]));

  const clips: ResolvedClip[] = [];
  for (const clip of project.clips) {
    const asset = assets.get(clip.asset)!;
    const source = sources.get(asset.id);
    if (!source) throw new Error(`no media info for asset "${asset.id}"`);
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
    clips.push({
      clip,
      asset,
      source,
      layer: trackIndex.get(clip.track)!,
      start: clip.start,
      end: clip.start + duration,
      duration,
      visible: !track.hidden && source.kind !== "audio" && clip.transform.opacity > 0,
      audible: !track.muted && !clip.audio.muted && clip.audio.volume > 0 && source.hasAudio && source.kind !== "image",
    });
  }
  clips.sort((a, b) => a.layer - b.layer || a.start - b.start);

  const lastClip = clips.reduce((m, c) => Math.max(m, c.end), 0);
  const lastSub = project.subtitles.hidden ? 0 : project.subtitles.items.reduce((m, s) => Math.max(m, s.end), 0);
  const duration = project.duration ?? Math.max(lastClip, lastSub);
  if (duration <= 0) warnings.push("the project is empty (duration 0)");

  return { width, height, fps: project.format.fps, duration, clips, warnings };
}

/** Clips visible at time t, bottom layer first (what the preview draws). */
export function activeClipsAt(tl: ResolvedTimeline, t: number): ResolvedClip[] {
  return tl.clips.filter((c) => t >= c.start && t < c.end);
}

/** Source time (s) to show for a clip at timeline time t. */
export function sourceTimeAt(c: ResolvedClip, t: number): number {
  return c.clip.in + (t - c.start);
}
