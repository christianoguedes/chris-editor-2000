/**
 * One hidden <video> per clip that is on screen now or starts soon.
 *
 * - Active clips follow the master clock: while playing, small drift is
 *   corrected by nudging playbackRate, big drift by seeking; while paused, the
 *   element is seeked to the exact source time.
 * - Upcoming clips (start within LOOKAHEAD seconds) are pre-seeked to their
 *   `in` point and paused, so the cut is seamless when they become active.
 * - "HQ when paused": after the playhead rests for a moment, a second element
 *   loads the ORIGINAL file at the same instant so you can check detail/focus.
 */
import { audioGainAt, sourceTimeAt, type ResolvedClip } from "../../../src/core/timeline.js";
import { volumeAt } from "../../../src/core/animation.js";
import type { VoiceStatus } from "../../../src/server/types.js";
import { duckGainAt, type ClipDuck } from "../../../src/core/ducking.js";

export const LOOKAHEAD = 2.0;
const HARD_DRIFT = 0.15;
const HQ_DELAY_MS = 350;

interface Slot {
  clipId: string;
  el: HTMLVideoElement;
  url: string;
  seekingTo: number | null;
  hq?: { el: HTMLVideoElement; target: number; ready: boolean };
}

export interface PoolOptions {
  container: HTMLElement;
  urlFor: (clip: ResolvedClip, variant: "proxy" | "original") => string;
}

export class VideoPool {
  private slots = new Map<string, Slot>();
  private restingSince = 0;
  private lastTime = -1;
  private hqBroken = new Set<string>(); // asset ids whose originals the browser cannot decode
  hqEnabled = true;

  constructor(private readonly opts: PoolOptions) {}

  /** Keeps the elements in step with the clock. Call once per animation frame. */
  sync(clips: ResolvedClip[], t: number, playing: boolean, fps: number, voice?: Record<string, VoiceStatus>, duck?: Map<string, ClipDuck>): void {
    const wanted = new Set<string>();
    const now = performance.now();
    if (playing || Math.abs(t - this.lastTime) > 1e-6) this.restingSince = now;
    this.lastTime = t;

    for (const c of clips) {
      if (c.source.kind === "image") continue;
      if (!c.visible && !c.audible) continue;
      const active = t >= c.start && t < c.end;
      const upcoming = !active && c.start > t && c.start - t <= LOOKAHEAD;
      if (!active && !upcoming) continue;
      wanted.add(c.clip.id);
      const slot = this.slotFor(c);
      const el = slot.el;
      // An animation's sound plays from its own files (SoundPool), never from its render.
      // "Improve voice": the cleaned sound plays from its own file (SoundPool) once it is ready.
      el.muted = !c.audible || !!c.source.sounds || voice?.[c.clip.id]?.state === "ready";
      const d = duck?.get(c.clip.id);
      el.volume = Math.max(0, Math.min(1, volumeAt(c.clip, t - c.clip.start) * audioGainAt(c, t) * (d ? duckGainAt(d.spans, t, d.settings) : 1)));

      if (!active) {
        if (!el.paused) el.pause();
        this.seek(slot, c.srcIn, 1 / fps);
        this.dropHq(slot);
        continue;
      }

      const target = sourceTimeAt(c, t);
      if (playing) {
        this.dropHq(slot);
        if (el.paused) {
          this.seek(slot, target, 0);
          void el.play().catch(() => {
            /* autoplay blocked: the clock keeps going, frames follow by seeking */
          });
        } else {
          const drift = el.currentTime - target;
          if (Math.abs(drift) > HARD_DRIFT) {
            this.seek(slot, target, 0);
            el.playbackRate = 1;
          } else {
            el.playbackRate = Math.min(1.05, Math.max(0.95, 1 - drift * 0.5));
          }
        }
      } else {
        if (!el.paused) el.pause();
        this.seek(slot, target, 0.5 / fps);
        if (this.hqEnabled && now - this.restingSince > HQ_DELAY_MS) this.ensureHq(slot, c, target);
      }
    }

    for (const [id, slot] of this.slots) {
      if (!wanted.has(id)) this.release(id, slot);
    }
  }

  /** Element to draw for a clip: the HQ original when it is ready, else the proxy. */
  frameFor(clipId: string): HTMLVideoElement | null {
    const s = this.slots.get(clipId);
    if (!s) return null;
    if (s.hq?.ready && Math.abs(s.hq.el.currentTime - s.hq.target) < 0.02) return s.hq.el;
    return s.el.readyState >= 2 ? s.el : null;
  }

  /** True when every active element shows the frame for time t (used by ready()). */
  settled(clips: ResolvedClip[], t: number, fps: number): boolean {
    for (const c of clips) {
      if (c.source.kind === "image" || !c.visible || t < c.start || t >= c.end) continue;
      const s = this.slots.get(c.clip.id);
      if (!s) return false;
      const el = s.el;
      if (el.seeking || el.readyState < 2 || s.seekingTo !== null) return false;
      if (Math.abs(el.currentTime - sourceTimeAt(c, t)) > 0.5 / fps + 0.002) return false;
    }
    return true;
  }

  get size(): number {
    return this.slots.size;
  }

  destroy(): void {
    for (const [id, s] of this.slots) this.release(id, s);
  }

  private slotFor(c: ResolvedClip): Slot {
    const url = this.opts.urlFor(c, "proxy");
    let s = this.slots.get(c.clip.id);
    if (s && s.url !== url) {
      // Proxy became available (or asset changed): swap source, keep position.
      const pos = s.el.currentTime;
      s.el.src = url;
      s.url = url;
      s.el.currentTime = pos;
    }
    if (!s) {
      const el = this.makeVideo(url);
      s = { clipId: c.clip.id, el, url, seekingTo: null };
      const slot = s;
      el.addEventListener("seeked", () => {
        slot.seekingTo = null;
      });
      this.slots.set(c.clip.id, s);
    }
    return s;
  }

  private makeVideo(url: string): HTMLVideoElement {
    const el = document.createElement("video");
    el.preload = "auto";
    el.playsInline = true;
    el.crossOrigin = "anonymous";
    el.src = url;
    this.opts.container.appendChild(el);
    return el;
  }

  private seek(s: Slot, target: number, tolerance: number): void {
    const el = s.el;
    if (s.seekingTo !== null && Math.abs(s.seekingTo - target) <= tolerance + 1e-4) return;
    if (s.seekingTo === null && Math.abs(el.currentTime - target) <= tolerance + 1e-4 && el.readyState >= 1) return;
    s.seekingTo = target;
    // A hair past the frame start so the decoder lands on the intended frame.
    el.currentTime = target + 0.0005;
  }

  private ensureHq(s: Slot, c: ResolvedClip, target: number): void {
    // HDR originals look washed out in the browser: the proxy is tone mapped.
    // Animations (WebM with transparency) only exist as their render.
    if (this.hqBroken.has(c.asset.id) || c.source.hdr || c.source.alpha) return;
    if (s.hq && Math.abs(s.hq.target - target) < 1e-4) return;
    if (!s.hq) {
      const el = this.makeVideo(this.opts.urlFor(c, "original"));
      el.muted = true;
      const hq = { el, target, ready: false };
      el.addEventListener("seeked", () => {
        hq.ready = el.readyState >= 2;
      });
      el.addEventListener("error", () => {
        this.hqBroken.add(c.asset.id);
        this.dropHq(s);
      });
      s.hq = hq;
    }
    s.hq.target = target;
    s.hq.ready = false;
    s.hq.el.currentTime = target + 0.0005;
  }

  private dropHq(s: Slot): void {
    if (!s.hq) return;
    this.disposeVideo(s.hq.el);
    s.hq = undefined;
  }

  private release(id: string, s: Slot): void {
    this.dropHq(s);
    this.disposeVideo(s.el);
    this.slots.delete(id);
  }

  private disposeVideo(el: HTMLVideoElement): void {
    el.pause();
    el.removeAttribute("src");
    el.load();
    el.remove();
  }
}
