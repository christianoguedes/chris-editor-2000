/**
 * When animations are rendered to WebM, and which source the preview uses.
 *
 * Rule decided by the user (docs/PLANO-SEQUENCIAS.md, 7.4):
 * - render only while the editor is idle (no playback, no edits, no clicks
 *   for a few seconds), one render at a time, cancelled at the first
 *   interaction and started again when idle;
 * - the WebM of the CURRENT fingerprint has preference in the preview;
 *   without it the preview shows the animation live (HTML-in-Canvas);
 * - any change in the animation's folder changes the fingerprint: the old
 *   video stops being used at once and a new render waits for idle;
 * - the export renders whatever is missing before it starts (render.ts).
 *
 * Pure functions (no Node, no DOM): the server and the browser use them and
 * the tests check them directly.
 */

/** Default quiet time before rendering (ms). */
export const IDLE_RENDER_MS = 3000;

export interface IdleRenderItem {
  /** Unique key of one render (asset path + fingerprint). */
  key: string;
  /** The WebM of this key exists. */
  ready: boolean;
  /** This key already failed (not retried until it changes). */
  failed?: boolean;
}

export interface IdleRenderState {
  now: number;
  /** Last user activity (ms, same clock as now). */
  lastActivity: number;
  idleMs: number;
  /** Key being rendered by the idle worker, if any. */
  running: string | null;
  /** Another heavy job (export, render) is running: do not compete with it. */
  busy: boolean;
  items: IdleRenderItem[];
}

export type IdleRenderAction =
  | { kind: "start"; key: string }
  | { kind: "cancel"; key: string; reason: "activity" | "stale" | "busy" }
  | { kind: "wait"; ms: number }
  | { kind: "none" };

/** Renders still missing, in order. */
export function missingRenders(items: IdleRenderItem[]): IdleRenderItem[] {
  return items.filter((i) => !i.ready && !i.failed);
}

/** What the idle worker should do now. */
export function idleRenderDecision(s: IdleRenderState): IdleRenderAction {
  const quiet = s.now - s.lastActivity;
  const missing = missingRenders(s.items);
  if (s.running) {
    if (!missing.some((i) => i.key === s.running)) return { kind: "cancel", key: s.running, reason: "stale" };
    if (quiet < s.idleMs) return { kind: "cancel", key: s.running, reason: "activity" };
    if (s.busy) return { kind: "cancel", key: s.running, reason: "busy" };
    return { kind: "none" };
  }
  if (!missing.length || s.busy) return { kind: "none" };
  if (quiet < s.idleMs) return { kind: "wait", ms: s.idleMs - quiet };
  return { kind: "start", key: missing[0].key };
}

export type PreviewSource = "video" | "live" | "none";

/**
 * Which source the preview draws for an animation clip: the WebM of the
 * current fingerprint when it exists (lightest to play), else live when the
 * browser can draw HTML into the canvas, else nothing until the render ends
 * (browsers without HTML-in-Canvas, as before the live engine).
 */
export function previewSource(o: { videoReady: boolean; liveSupported: boolean; liveFailed?: boolean; preferLive?: boolean }): PreviewSource {
  const live = o.liveSupported && !o.liveFailed;
  if (o.preferLive && live) return "live";
  if (o.videoReady) return "video";
  return live ? "live" : "none";
}
