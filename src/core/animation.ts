/**
 * Keyframe animation, shared by the preview (evaluated per frame in JS) and
 * the render (compiled to ffmpeg expressions). No Node imports.
 *
 * Keyframe times are seconds from the clip's `start` on the timeline.
 * Interpolation from keyframe i to i+1 uses keyframe i's `ease`.
 */
import { ANIMATABLE, type Animatable, type KeyProp, type Clip, type Ease, type Keyframe, type Transform } from "../schema/project.js";

/** Eased progress for u in 0..1. Must match easeExpr(). */
export function ease(e: Ease, u: number): number {
  switch (e) {
    case "hold":
      return 0;
    case "ease":
      return u * u * (3 - 2 * u);
    case "easeIn":
      return u * u;
    case "easeOut":
      return u * (2 - u);
    case "linear":
    default:
      return u;
  }
}

/** Value of a keyframed property at local time t. */
export function valueAt(kfs: readonly Keyframe[], t: number): number {
  if (t <= kfs[0].t) return kfs[0].v;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (t < b.t) return a.v + (b.v - a.v) * ease(a.ease, (t - a.t) / (b.t - a.t));
  }
  return kfs[kfs.length - 1].v;
}

const keyed = (c: Pick<Clip, "keyframes">, prop: KeyProp) => {
  const k = c.keyframes?.[prop];
  return k && k.length ? k : undefined;
};

/** True when the property has keyframes. */
export function hasKeyframes(c: Pick<Clip, "keyframes">, prop: KeyProp): boolean {
  return keyed(c, prop) !== undefined;
}

/** True when a property changes over time (2+ keyframes with different values). */
export function isAnimatedProp(c: Pick<Clip, "keyframes">, prop: KeyProp): boolean {
  const k = keyed(c, prop);
  return !!k && k.some((x) => x.v !== k[0].v);
}

/** Position, size or rotation change over time (opacity alone does not count). */
export function hasAnimatedGeometry(c: Pick<Clip, "keyframes">): boolean {
  return (["x", "y", "scale", "rotation"] as const).some((p) => isAnimatedProp(c, p));
}

/** The clip's transform at local time t (keyframes applied). */
export function transformAt(c: Pick<Clip, "transform" | "keyframes">, t: number): Transform {
  if (!c.keyframes) return c.transform;
  const out = { ...c.transform };
  for (const prop of ANIMATABLE) {
    const k = keyed(c, prop);
    if (k) out[prop] = valueAt(k, t);
  }
  return out;
}

/** Smallest/largest value a property takes (keyframes or static). */
export function valueRange(c: Pick<Clip, "transform" | "keyframes">, prop: Animatable, fallback: number): [number, number] {
  const k = keyed(c, prop);
  if (!k) {
    const v = c.transform[prop] ?? fallback;
    return [v, v];
  }
  // Every ease used stays within the two keyframe values (no overshoot).
  return [Math.min(...k.map((x) => x.v)), Math.max(...k.map((x) => x.v))];
}

// ------------------------------------------------------------------ ffmpeg

const n = (v: number) => Number(v.toFixed(6)).toString();

function easeExpr(e: Ease, u: string): string {
  switch (e) {
    case "hold":
      return "0";
    case "ease":
      return `(${u})*(${u})*(3-2*(${u}))`;
    case "easeIn":
      return `(${u})*(${u})`;
    case "easeOut":
      return `(${u})*(2-(${u}))`;
    default:
      return u;
  }
}

/**
 * ffmpeg expression for a keyframed value, with `T` the expression of the
 * local time (e.g. "(in/30+0.5)"). Use inside single quotes in a filter graph.
 */
export function keyframeExpr(kfs: readonly Keyframe[], T: string): string {
  let expr = n(kfs[kfs.length - 1].v);
  for (let i = kfs.length - 2; i >= 0; i--) {
    const a = kfs[i];
    const b = kfs[i + 1];
    const u = `(${T}-${n(a.t)})/${n(b.t - a.t)}`;
    const seg = a.v === b.v ? n(a.v) : `${n(a.v)}+${n(b.v - a.v)}*${easeExpr(a.ease, u)}`;
    expr = `if(lt(${T},${n(b.t)}),${seg},${expr})`;
  }
  return `if(lt(${T},${n(kfs[0].t)}),${n(kfs[0].v)},${expr})`;
}

/** ffmpeg expression for a property: keyframes or the static value. */
export function propExpr(c: Pick<Clip, "transform" | "keyframes">, prop: Animatable, T: string, fallback: number): string {
  const k = keyed(c, prop);
  return k ? keyframeExpr(k, T) : n(c.transform[prop] ?? fallback);
}

/** Audio volume of a clip at local time t (keyframes or the static value). */
export function volumeAt(c: Pick<Clip, "audio" | "keyframes">, t: number): number {
  const k = keyed(c, "volume");
  return k ? valueAt(k, t) : c.audio.volume;
}

/** ffmpeg expression of the clip's volume at local time T (keyframes or the static value). */
export function volumeExpr(c: Pick<Clip, "audio" | "keyframes">, T: string): string {
  const k = keyed(c, "volume");
  return k ? keyframeExpr(k, T) : n(c.audio.volume);
}
