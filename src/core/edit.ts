/**
 * Pure editing operations on a project, used by the timeline/inspector UI
 * (and usable by agents). Every function returns a NEW project and never
 * mutates its input. No Node imports.
 *
 * Times are snapped to whole frames so that edits made in the UI land on the
 * same frame in preview and render.
 */
import { clipDuration, type Animatable, type Asset, type Clip, type Ease, type Keyframe, type Project, type SubtitleItem, type Track } from "../schema/project.js";
import { valueAt } from "./animation.js";
import type { SourceInfo } from "./timeline.js";

export type Sources = Map<string, SourceInfo> | Record<string, SourceInfo>;

const MIN_FRAMES = 1;
/** Default length of a still image dropped on the timeline (s). */
export const DEFAULT_IMAGE_DURATION = 5;

function src(sources: Sources, id: string): SourceInfo | undefined {
  return sources instanceof Map ? sources.get(id) : sources[id];
}

function clone(p: Project): Project {
  return structuredClone(p);
}

/** Rounds a time to the nearest frame (and drops float noise). */
export function snapFrame(t: number, fps: number): number {
  return Math.round(t * fps) / fps;
}

function round(t: number): number {
  return Math.round(t * 1e6) / 1e6;
}

function findClip(p: Project, id: string): Clip {
  const c = p.clips.find((c) => c.id === id);
  if (!c) throw new Error(`clip "${id}" não existe`);
  return c;
}

/** Unique id with a prefix: c1, c2, ... */
export function nextId(prefix: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  for (let i = 1; ; i++) if (!set.has(`${prefix}${i}`)) return `${prefix}${i}`;
}

/** Timeline duration of a clip (source length needed when it has no out/duration). */
export function lengthOf(c: Clip, sources: Sources, assets: Asset[]): number {
  const a = assets.find((a) => a.id === c.asset);
  const s = a ? src(sources, a.id) : undefined;
  return clipDuration(c, s && s.kind !== "image" ? s.duration : undefined);
}

/** Sets a clip's timeline length, keeping whichever field (out or duration) it uses. */
function setLength(c: Clip, len: number, kind: SourceInfo["kind"] | undefined): void {
  if (kind === "image" || c.duration !== undefined) {
    c.duration = round(len);
    delete c.out;
  } else {
    c.out = round(c.in + len);
  }
}

// ---------------------------------------------------------------- clips

export interface AddClipOptions {
  assetId: string;
  trackId: string;
  start: number;
  /** Image/explicit length (s). Videos default to their full length. */
  duration?: number;
}

export function addClip(p: Project, sources: Sources, o: AddClipOptions): { project: Project; clipId: string } {
  const next = clone(p);
  const asset = next.assets.find((a) => a.id === o.assetId);
  if (!asset) throw new Error(`asset "${o.assetId}" não existe`);
  if (!next.tracks.some((t) => t.id === o.trackId)) throw new Error(`trilha "${o.trackId}" não existe`);
  const info = src(sources, asset.id);
  const fps = next.format.fps;
  const id = nextId("c", next.clips.map((c) => c.id));
  const clip: Clip = {
    id,
    asset: asset.id,
    track: o.trackId,
    start: snapFrame(Math.max(0, o.start), fps),
    in: 0,
    transform: { fit: asset.type === "image" ? "none" : "contain", scale: 1, rotation: 0, opacity: 1 },
    audio: { volume: 1, muted: false },
  };
  if (asset.type === "image" || info?.kind === "image") {
    clip.duration = o.duration ?? DEFAULT_IMAGE_DURATION;
  } else if (o.duration !== undefined) {
    clip.out = round(Math.min(o.duration, info?.duration ?? o.duration));
  } else if (info) {
    clip.out = round(info.duration);
  }
  next.clips.push(clip);
  return { project: next, clipId: id };
}

/** Moves a clip in time (and optionally to another track). */
export function moveClip(p: Project, id: string, start: number, trackId?: string): Project {
  const next = clone(p);
  const c = findClip(next, id);
  c.start = snapFrame(Math.max(0, start), next.format.fps);
  if (trackId !== undefined) {
    if (!next.tracks.some((t) => t.id === trackId)) throw new Error(`trilha "${trackId}" não existe`);
    c.track = trackId;
  }
  return next;
}

/**
 * Drags the LEFT edge of a clip to timeline time `t`: start and `in` move
 * together so the content under the right edge stays put.
 */
export function trimStart(p: Project, sources: Sources, id: string, t: number): Project {
  const next = clone(p);
  const fps = next.format.fps;
  const c = findClip(next, id);
  const kind = src(sources, c.asset)?.kind;
  const end = c.start + lengthOf(c, sources, next.assets);
  let start = snapFrame(t, fps);
  // Videos cannot start before the beginning of the file.
  if (kind !== "image") start = Math.max(start, c.start - c.in);
  start = Math.max(0, Math.min(start, end - MIN_FRAMES / fps));
  const delta = start - c.start;
  if (kind !== "image") c.in = round(Math.max(0, c.in + delta));
  c.start = round(start);
  // Keyframes stay on the same content (their times count from the clip start).
  shiftKeyframes(c, -delta);
  setLength(c, end - start, kind);
  return next;
}

/** Drags the RIGHT edge of a clip to timeline time `t`. */
export function trimEnd(p: Project, sources: Sources, id: string, t: number): Project {
  const next = clone(p);
  const fps = next.format.fps;
  const c = findClip(next, id);
  const info = src(sources, c.asset);
  let end = snapFrame(t, fps);
  end = Math.max(end, c.start + MIN_FRAMES / fps);
  // Videos cannot run past the end of the file.
  if (info && info.kind !== "image" && info.duration > 0) end = Math.min(end, c.start + (info.duration - c.in));
  setLength(c, end - c.start, info?.kind);
  return next;
}

/** Cuts a clip in two at timeline time t. Returns the id of the new (right) piece. */
export function splitClip(p: Project, sources: Sources, id: string, t: number): { project: Project; newId: string | null } {
  const fps = p.format.fps;
  const c0 = findClip(p, id);
  const len = lengthOf(c0, sources, p.assets);
  const at = snapFrame(t, fps);
  if (at <= c0.start + 1e-6 || at >= c0.start + len - 1e-6) return { project: p, newId: null };
  const next = clone(p);
  const left = findClip(next, id);
  const kind = src(sources, left.asset)?.kind;
  const right: Clip = structuredClone(left);
  right.id = nextId(`${left.id}_`, next.clips.map((c) => c.id));
  const leftLen = round(at - left.start);
  setLength(left, leftLen, kind);
  right.start = round(at);
  if (kind !== "image") right.in = round(left.in + leftLen);
  setLength(right, len - leftLen, kind);
  shiftKeyframes(right, -leftLen);
  // The left piece keeps the transition at the start, the right piece the one at the end.
  delete left.transitionOut;
  delete right.transitionIn;
  next.clips.splice(next.clips.indexOf(left) + 1, 0, right);
  return { project: next, newId: right.id };
}

export function deleteClip(p: Project, id: string): Project {
  const next = clone(p);
  next.clips = next.clips.filter((c) => c.id !== id);
  return next;
}

export function duplicateClip(p: Project, sources: Sources, id: string): { project: Project; newId: string } {
  const next = clone(p);
  const c = findClip(next, id);
  const copy = structuredClone(c);
  copy.id = nextId(`${c.id}_`, next.clips.map((x) => x.id));
  copy.start = round(c.start + lengthOf(c, sources, next.assets));
  next.clips.push(copy);
  return { project: next, newId: copy.id };
}

function shiftKeyframes(c: Clip, dt: number): void {
  if (!c.keyframes || Math.abs(dt) < 1e-9) return;
  for (const list of Object.values(c.keyframes)) for (const k of list ?? []) k.t = round(k.t + dt);
}

/** Moves a clip by whole frames (Alt+←/→). */
export function nudgeClip(p: Project, id: string, frames: number): Project {
  const c = findClip(p, id);
  return moveClip(p, id, c.start + frames / p.format.fps);
}

/** Clips on the same track that touch `c` on the left / right (within half a frame). */
export function neighbors(p: Project, sources: Sources, id: string): { prev?: Clip; next?: Clip } {
  const c = findClip(p, id);
  const half = 0.5 / p.format.fps;
  const end = c.start + lengthOf(c, sources, p.assets);
  const same = p.clips.filter((x) => x.track === c.track && x.id !== c.id);
  return {
    prev: same.find((x) => Math.abs(x.start + lengthOf(x, sources, p.assets) - c.start) <= half),
    next: same.find((x) => Math.abs(x.start - end) <= half),
  };
}

/** Deletes a clip and pulls the later clips of its track left to close the gap (Shift+Delete). */
/**
 * Opens a gap: every clip and subtitle starting at or after `at` moves `d`
 * seconds later (used to put an opening vinheta in front of the edit).
 */
export function insertGap(p: Project, at: number, d: number): Project {
  const next = clone(p);
  const eps = 1e-6;
  for (const c of next.clips) if (c.start >= at - eps) c.start = round(c.start + d);
  for (const s of next.subtitles.items) {
    if (s.start >= at - eps) {
      s.start = round(s.start + d);
      s.end = round(s.end + d);
    }
  }
  if (next.duration !== undefined) next.duration = round(next.duration + d);
  return next;
}

export function rippleDelete(p: Project, sources: Sources, id: string): Project {
  const c = findClip(p, id);
  const len = lengthOf(c, sources, p.assets);
  const end = c.start + len - 1e-6;
  const next = deleteClip(p, id);
  for (const x of next.clips) if (x.track === c.track && x.start >= end) x.start = round(x.start - len);
  return next;
}

/**
 * Ripple trim to the playhead (Q / W): cuts the part of the clip before (Q)
 * or after (W) time t and pulls everything after it on the track left.
 */
export function rippleTrim(p: Project, sources: Sources, id: string, t: number, side: "start" | "end"): Project {
  const c = findClip(p, id);
  const len = lengthOf(c, sources, p.assets);
  const at = snapFrame(t, p.format.fps);
  if (at <= c.start + 1e-6 || at >= c.start + len - 1e-6) return p;
  const removed = side === "start" ? at - c.start : c.start + len - at;
  const oldEnd = c.start + len - 1e-6;
  let next = side === "start" ? trimStart(p, sources, id, at) : trimEnd(p, sources, id, at);
  if (side === "start") next = moveClip(next, id, c.start);
  for (const x of next.clips) if (x.track === c.track && x.id !== id && x.start >= oldEnd) x.start = round(x.start - removed);
  return next;
}

/** Inserts a copy of a clip (from the clipboard) at time `start`, on its track or `trackId`. */
export function pasteClip(p: Project, clip: Clip, start: number, trackId?: string): { project: Project; clipId: string } {
  const next = clone(p);
  const copy = structuredClone(clip);
  copy.id = nextId(`${clip.id.replace(/_\d+$/, "")}_`, next.clips.map((x) => x.id));
  copy.start = snapFrame(Math.max(0, start), next.format.fps);
  const track = trackId ?? copy.track;
  copy.track = next.tracks.some((t) => t.id === track) ? track : (next.tracks[0]?.id ?? track);
  next.clips.push(copy);
  return { project: next, clipId: copy.id };
}

// ---------------------------------------------------------------- transitions

export type Side = "in" | "out";
export const DEFAULT_TRANSITION_SECONDS = 1;

/**
 * Applies a dissolve to one edge of a clip (Ctrl+D). If another clip touches
 * that edge on the same track, it becomes a cross dissolve, stored as the
 * `transitionIn` of the clip on the right (whatever edge was clicked).
 * Returns the clip/side where it was stored.
 */
export function applyDissolve(p: Project, sources: Sources, id: string, side: Side, duration = DEFAULT_TRANSITION_SECONDS): { project: Project; clipId: string; side: Side } {
  const { prev, next: nxt } = neighbors(p, sources, id);
  // Cross dissolve: owner is the clip on the right of the cut, `left` the one before it.
  let owner = id;
  let ownerSide: Side = side;
  let left: string | undefined = side === "in" ? prev?.id : undefined;
  if (side === "out" && nxt) {
    owner = nxt.id;
    ownerSide = "in";
    left = id;
  }
  const next = clone(p);
  const c = findClip(next, owner);
  const t = { type: "dissolve" as const, duration: round(duration) };
  if (ownerSide === "in") c.transitionIn = t;
  else c.transitionOut = t;
  if (left) delete findClip(next, left).transitionOut;
  return { project: next, clipId: owner, side: ownerSide };
}

/** Changes (or with `duration` undefined, removes) a clip's transition. */
export function setTransition(p: Project, id: string, side: Side, duration: number | undefined): Project {
  const next = clone(p);
  const c = findClip(next, id);
  const key = side === "in" ? "transitionIn" : "transitionOut";
  if (duration === undefined) delete c[key];
  else c[key] = { type: "dissolve", duration: round(Math.max(1 / next.format.fps, duration)) };
  return next;
}

/** Clip edges within `tolerance` seconds of time t (for Ctrl+D without a selection). */
export function edgesNear(p: Project, sources: Sources, t: number, tolerance: number): { clipId: string; side: Side; distance: number }[] {
  const out: { clipId: string; side: Side; distance: number }[] = [];
  for (const c of p.clips) {
    let len: number;
    try {
      len = lengthOf(c, sources, p.assets);
    } catch {
      continue;
    }
    const ds = Math.abs(c.start - t);
    const de = Math.abs(c.start + len - t);
    if (ds <= tolerance) out.push({ clipId: c.id, side: "in", distance: ds });
    if (de <= tolerance) out.push({ clipId: c.id, side: "out", distance: de });
  }
  return out.sort((a, b) => a.distance - b.distance);
}

// ---------------------------------------------------------------- keyframes

const fallbackValue = (c: Clip, prop: Animatable, frameW: number, frameH: number): number =>
  c.transform[prop] ?? (prop === "x" ? frameW / 2 : prop === "y" ? frameH / 2 : 0);

/** Current value of a property at local time t (keyframes or static). */
export function propValue(c: Clip, prop: Animatable, t: number, frame: { width: number; height: number }): number {
  const k = c.keyframes?.[prop];
  return k?.length ? valueAt(k, t) : fallbackValue(c, prop, frame.width, frame.height);
}

/**
 * Sets a property at local time t: with keyframes, adds/updates the keyframe
 * at t (Premiere's behaviour once the stopwatch is on); without, changes the
 * static value.
 */
export function setPropAt(p: Project, id: string, prop: Animatable, t: number, value: number): Project {
  const next = clone(p);
  const c = findClip(next, id);
  const list = c.keyframes?.[prop];
  if (!list?.length) {
    c.transform[prop] = value;
    return next;
  }
  const tt = snapFrame(t, next.format.fps);
  const half = 0.5 / next.format.fps;
  const hit = list.find((k) => Math.abs(k.t - tt) <= half);
  if (hit) hit.v = value;
  else {
    const prev = [...list].reverse().find((k) => k.t < tt);
    list.push({ t: tt, v: value, ease: prev?.ease ?? "linear" });
    list.sort((a, b) => a.t - b.t);
  }
  return next;
}

/** Stopwatch: turns animation of a property on (first keyframe at t) or off (keeps the value at t). */
export function setAnimated(p: Project, id: string, prop: Animatable, t: number, on: boolean, frame: { width: number; height: number }): Project {
  const next = clone(p);
  const c = findClip(next, id);
  const value = propValue(c, prop, t, frame);
  if (on) {
    c.keyframes = { ...c.keyframes, [prop]: [{ t: snapFrame(t, next.format.fps), v: value, ease: "linear" }] };
  } else {
    c.transform[prop] = value;
    if (c.keyframes) {
      delete c.keyframes[prop];
      if (!Object.keys(c.keyframes).length) delete c.keyframes;
    }
  }
  return next;
}

/** Adds a keyframe at t with the current value, or removes the one there (the ◆ button / Alt+K). */
export function toggleKeyframe(p: Project, id: string, prop: Animatable, t: number, frame: { width: number; height: number }): Project {
  const c = findClip(p, id);
  const list = c.keyframes?.[prop];
  if (!list?.length) return setAnimated(p, id, prop, t, true, frame);
  const half = 0.5 / p.format.fps;
  const i = list.findIndex((k) => Math.abs(k.t - t) <= half);
  if (i < 0) return setPropAt(p, id, prop, t, propValue(c, prop, t, frame));
  const next = clone(p);
  const nc = findClip(next, id);
  const nl = nc.keyframes![prop]!;
  if (nl.length === 1) return setAnimated(p, id, prop, t, false, frame);
  nl.splice(i, 1);
  return next;
}

/** Keyframe times (local) of a clip, all properties together, sorted and unique. */
export function keyframeTimes(c: Clip, prop?: Animatable): number[] {
  const lists = prop ? [c.keyframes?.[prop] ?? []] : Object.values(c.keyframes ?? {});
  return [...new Set(lists.flatMap((l) => (l ?? []).map((k: Keyframe) => k.t)))].sort((a, b) => a - b);
}

/** Changes the interpolation from the keyframe at t to the next. */
export function setKeyframeEase(p: Project, id: string, prop: Animatable, t: number, ease: Ease): Project {
  const next = clone(p);
  const k = findClip(next, id).keyframes?.[prop]?.find((k) => Math.abs(k.t - t) <= 0.5 / next.format.fps);
  if (k) k.ease = ease;
  return next;
}

/** Moves a keyframe in time (local seconds), keeping the list sorted. */
export function moveKeyframe(p: Project, id: string, prop: Animatable, from: number, to: number): Project {
  const next = clone(p);
  const list = findClip(next, id).keyframes?.[prop];
  const half = 0.5 / next.format.fps;
  const k = list?.find((k) => Math.abs(k.t - from) <= half);
  if (!list || !k) return p;
  const tt = snapFrame(to, next.format.fps);
  if (list.some((o) => o !== k && Math.abs(o.t - tt) <= half)) return p;
  k.t = tt;
  list.sort((a, b) => a.t - b.t);
  return next;
}

/** Shallow-merges fields into a clip (transform/chromaKey/audio are merged one level deep). */
export function updateClip(p: Project, id: string, patch: Partial<Clip>): Project {
  const next = clone(p);
  const c = findClip(next, id);
  for (const [k, v] of Object.entries(patch) as [keyof Clip, unknown][]) {
    if (v === undefined) delete (c as Record<string, unknown>)[k];
    else if ((k === "transform" || k === "chromaKey" || k === "audio") && v && typeof v === "object") {
      (c as Record<string, unknown>)[k] = { ...((c as Record<string, unknown>)[k] as object), ...(v as object) };
    } else (c as Record<string, unknown>)[k] = v;
  }
  return next;
}

// ---------------------------------------------------------------- tracks

export function addTrack(p: Project, name?: string): { project: Project; trackId: string } {
  const next = clone(p);
  const id = nextId("v", next.tracks.map((t) => t.id));
  next.tracks.push({ id, name: name ?? `Trilha ${next.tracks.length + 1}`, hidden: false, muted: false, locked: false });
  return { project: next, trackId: id };
}

/** Removes a track and every clip on it. */
export function removeTrack(p: Project, id: string): Project {
  const next = clone(p);
  next.tracks = next.tracks.filter((t) => t.id !== id);
  next.clips = next.clips.filter((c) => c.track !== id);
  return next;
}

/** Moves a track up (+1 = drawn more on top) or down (-1). */
export function moveTrack(p: Project, id: string, dir: 1 | -1): Project {
  const next = clone(p);
  const i = next.tracks.findIndex((t) => t.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= next.tracks.length) return p;
  [next.tracks[i], next.tracks[j]] = [next.tracks[j], next.tracks[i]];
  return next;
}

export function updateTrack(p: Project, id: string, patch: Partial<Track>): Project {
  const next = clone(p);
  const t = next.tracks.find((t) => t.id === id);
  if (!t) throw new Error(`trilha "${id}" não existe`);
  Object.assign(t, patch);
  return next;
}

// ---------------------------------------------------------------- subtitles

export function updateSubtitle(p: Project, index: number, patch: Partial<SubtitleItem>): Project {
  const next = clone(p);
  const it = next.subtitles.items[index];
  if (!it) throw new Error(`legenda ${index} não existe`);
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete (it as Record<string, unknown>)[k];
    else (it as Record<string, unknown>)[k] = typeof v === "number" && (k === "start" || k === "end") ? snapFrame(v, next.format.fps) : v;
  }
  if (it.end <= it.start) it.end = round(it.start + 1 / next.format.fps);
  return next;
}

/** Moves a subtitle keeping its length. */
export function moveSubtitle(p: Project, index: number, start: number): Project {
  const it = p.subtitles.items[index];
  const len = it.end - it.start;
  const s = snapFrame(Math.max(0, start), p.format.fps);
  return updateSubtitle(p, index, { start: s, end: s + len });
}

export function addSubtitle(p: Project, start: number, text = "Nova legenda", duration = 2): { project: Project; index: number } {
  const next = clone(p);
  const fps = next.format.fps;
  const s = snapFrame(Math.max(0, start), fps);
  const item: SubtitleItem = { id: nextId("s", next.subtitles.items.map((i) => i.id ?? "")), start: s, end: snapFrame(s + duration, fps), text };
  next.subtitles.items.push(item);
  next.subtitles.items.sort((a, b) => a.start - b.start);
  return { project: next, index: next.subtitles.items.indexOf(item) };
}

export function deleteSubtitle(p: Project, index: number): Project {
  const next = clone(p);
  next.subtitles.items.splice(index, 1);
  return next;
}

// ---------------------------------------------------------------- snapping

/** Times worth snapping to: 0, the playhead, every clip/subtitle edge (except `ignoreClip`'s own). */
export function snapPoints(p: Project, sources: Sources, opts: { playhead?: number; ignoreClip?: string; ignoreSubtitle?: number } = {}): number[] {
  const pts = new Set<number>([0]);
  if (opts.playhead !== undefined) pts.add(opts.playhead);
  for (const c of p.clips) {
    if (c.id === opts.ignoreClip) continue;
    const s = c.start;
    pts.add(s);
    try {
      pts.add(round(s + lengthOf(c, sources, p.assets)));
    } catch {
      /* unknown length */
    }
  }
  p.subtitles.items.forEach((it, i) => {
    if (i === opts.ignoreSubtitle) return;
    pts.add(it.start);
    pts.add(it.end);
  });
  return [...pts].sort((a, b) => a - b);
}

/** Snaps t to the closest point within `tolerance` seconds; returns the point used (or null). */
export function snapTo(t: number, points: number[], tolerance: number): { t: number; snapped: number | null } {
  let best: number | null = null;
  for (const p of points) if (Math.abs(p - t) <= tolerance && (best === null || Math.abs(p - t) < Math.abs(best - t))) best = p;
  return best === null ? { t, snapped: null } : { t: best, snapped: best };
}
