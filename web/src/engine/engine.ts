/**
 * PreviewEngine: master clock + video pool + compositor + subtitle layer.
 *
 * It renders the project at the current time into a canvas, using the
 * proxies (and the original when paused, for detail). It knows nothing about
 * the UI; the UI calls play/pause/seek and listens to "time"/"state".
 */
import { CaptionsLayer } from "./captions.js";
import { placeClip } from "../../../src/core/layout.js";
import { transformAt } from "../../../src/core/animation.js";
import { opacityAt, resolveTimeline, type ResolvedClip, type ResolvedTimeline, type SourceInfo } from "../../../src/core/timeline.js";
import { frameSize, resolveKeyColor, type Project } from "../../../src/schema/project.js";
import type { ProjectSnapshot } from "../../../src/server/types.js";
import { Compositor, type DrawItem } from "./compositor.js";
import { SubtitleLayer } from "./subtitles.js";
import { VideoPool } from "./video-pool.js";

export interface EngineEvents {
  time: number;
  state: { playing: boolean };
  timeline: ResolvedTimeline | null;
  error: string;
}

type Listener<T> = (v: T) => void;

export class PreviewEngine {
  private compositor: Compositor;
  private pool: VideoPool;
  private subs: SubtitleLayer;
  private captions: CaptionsLayer;
  private images = new Map<string, HTMLImageElement>();
  private snapshot: ProjectSnapshot | null = null;
  private project: Project | null = null;
  timeline: ResolvedTimeline | null = null;

  private _time = 0;
  private _playing = false;
  private wall0 = 0;
  private t0 = 0;
  private raf = 0;
  private listeners = new Map<keyof EngineEvents, Set<Listener<never>>>();
  /** Max preview canvas size (longest side, device px). */
  maxPreviewSide = 1280;
  private displaySize = { width: 0, height: 0 };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    overlay: HTMLElement,
    private readonly mediaHost: HTMLElement,
  ) {
    this.compositor = new Compositor(canvas);
    this.pool = new VideoPool({
      container: mediaHost,
      urlFor: (c, variant) => this.mediaUrl(c.asset.id, variant),
    });
    this.subs = new SubtitleLayer(overlay);
    this.captions = new CaptionsLayer(overlay);
    this.raf = requestAnimationFrame(this.tick);
  }

  // ---------- public API ----------

  get time(): number {
    return this._time;
  }
  get playing(): boolean {
    return this._playing;
  }
  get duration(): number {
    return this.timeline?.duration ?? 0;
  }
  get fps(): number {
    return this.timeline?.fps ?? 30;
  }
  set hqWhenPaused(v: boolean) {
    this.pool.hqEnabled = v;
  }
  get hqWhenPaused(): boolean {
    return this.pool.hqEnabled;
  }

  on<K extends keyof EngineEvents>(ev: K, fn: Listener<EngineEvents[K]>): () => void {
    let set = this.listeners.get(ev);
    if (!set) this.listeners.set(ev, (set = new Set()));
    set.add(fn as Listener<never>);
    return () => set.delete(fn as Listener<never>);
  }

  /** Swap only the project (live edits): cheaper than a full snapshot. */
  setProject(project: Project): void {
    if (!this.snapshot) return;
    this.setSnapshot({ ...this.snapshot, project });
  }

  setSnapshot(s: ProjectSnapshot): void {
    this.snapshot = s;
    this.project = s.project;
    try {
      const sources = new Map<string, SourceInfo>(Object.entries(s.media));
      // Clips of missing files are left out; the header reports the missing files.
      this.timeline = resolveTimeline(s.project, sources, { skipMissing: true });
    } catch (e) {
      this.timeline = null;
      this.emit("error", (e as Error).message);
    }
    this.subs.setProject(s.project);
    this.captions.setProject(s.project, this.timeline, (s as { fonts?: string[] }).fonts ?? []);
    this.preloadImages();
    this.relayout();
    // A broken timeline (e.g. media info not there yet) has no duration: keep the playhead.
    if (this.timeline && this._time > this.duration) this.seek(this.duration);
    this.emit("timeline", this.timeline);
  }

  play(): void {
    if (this._playing || !this.timeline) return;
    if (this._time >= this.duration - 1e-3) this._time = 0;
    this._playing = true;
    this.t0 = this._time;
    this.wall0 = performance.now();
    this.emit("state", { playing: true });
  }

  pause(): void {
    if (!this._playing) return;
    this._playing = false;
    this._time = this.snapToFrame(this.clockTime());
    this.emit("state", { playing: false });
    this.emit("time", this._time);
  }

  toggle(): void {
    if (this._playing) this.pause();
    else this.play();
  }

  seek(t: number): void {
    this._time = Math.max(0, Math.min(this.duration, t));
    this.t0 = this._time;
    this.wall0 = performance.now();
    this.emit("time", this._time);
  }

  step(frames: number): void {
    this.pause();
    this.seek(this.snapToFrame(this._time) + frames / this.fps);
  }

  /** Display size of the preview area (CSS px); the canvas keeps the frame aspect inside it. */
  setDisplaySize(width: number, height: number): void {
    this.displaySize = { width, height };
    this.relayout();
  }

  /** Resolves when every visible clip shows the exact frame for the current time. */
  async ready(timeoutMs = 10_000): Promise<void> {
    const until = performance.now() + timeoutMs;
    for (;;) {
      const tl = this.timeline;
      const imagesOk = [...this.images.values()].every((i) => i.complete);
      if (tl && imagesOk && this.pool.settled(tl.clips, this._time, tl.fps)) {
        // Two frames: one to upload the textures, one to be sure it was drawn.
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return;
      }
      if (performance.now() > until) throw new Error("preview not ready (timeout)");
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  /** CSS px on screen per output-frame px. */
  get displayScale(): number {
    const frame = this.project ? frameSize(this.project) : { width: 1080, height: 1920 };
    return (this.canvas.clientWidth || 1) / frame.width;
  }

  /** Visible clips at the current time, topmost first, with their placement (for hit tests). */
  clipsAtNow(): { clip: ResolvedClip; placement: ReturnType<typeof placeClip> }[] {
    const tl = this.timeline;
    if (!tl) return [];
    const frame = { width: tl.width, height: tl.height };
    return tl.clips
      .filter((c) => c.visible && this._time >= c.start && this._time < c.end)
      .map((c) => ({ clip: c, placement: placementAt(c, frame, this._time) }))
      .reverse();
  }

  /**
   * Color "#RRGGBB" of a clip's ORIGINAL pixels (before chroma key) at
   * normalized source coords (u, v) — used by the eyedropper.
   */
  sampleSource(clipId: string, u: number, v: number): string | null {
    const c = this.timeline?.clips.find((c) => c.clip.id === clipId);
    if (!c) return null;
    const src = this.sourceFor(c);
    if (!src) return null;
    const w = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
    const h = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
    if (!w || !h) return null;
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(src, 0, 0);
    // Average a small square: compression noise makes single pixels unreliable.
    const r = Math.max(1, Math.round(Math.min(w, h) / 200));
    const x = Math.min(w - 1, Math.max(0, Math.round(u * w)));
    const y = Math.min(h - 1, Math.max(0, Math.round(v * h)));
    const x0 = Math.max(0, x - r);
    const y0 = Math.max(0, y - r);
    const d = ctx.getImageData(x0, y0, Math.min(w - x0, 2 * r + 1), Math.min(h - y0, 2 * r + 1)).data;
    let R = 0, G = 0, B = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      R += d[i];
      G += d[i + 1];
      B += d[i + 2];
      n++;
    }
    const hex = (x: number) => Math.round(x / n).toString(16).padStart(2, "0");
    return `#${hex(R)}${hex(G)}${hex(B)}`.toUpperCase();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.pool.destroy();
  }

  // ---------- internals ----------

  private emit<K extends keyof EngineEvents>(ev: K, v: EngineEvents[K]): void {
    for (const fn of this.listeners.get(ev) ?? []) (fn as Listener<EngineEvents[K]>)(v);
  }

  private mediaUrl(assetId: string, variant: "proxy" | "original"): string {
    const m = this.snapshot?.media[assetId];
    const base = m?.url ?? `/media/${encodeURIComponent(assetId)}`;
    const sep = base.includes("?") ? "&" : "?";
    if (variant === "original" || !m?.proxyReady) return `${base}${sep}variant=original`;
    return `${base}${sep}variant=proxy`;
  }

  private clockTime(): number {
    return this.t0 + (performance.now() - this.wall0) / 1000;
  }

  private snapToFrame(t: number): number {
    return Math.round(t * this.fps) / this.fps;
  }

  private preloadImages(): void {
    if (!this.project) return;
    for (const a of this.project.assets) {
      if (a.type !== "image" || this.images.has(a.id)) continue;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = this.mediaUrl(a.id, "original");
      this.images.set(a.id, img);
    }
  }

  private relayout(): void {
    if (!this.project) return;
    const frame = frameSize(this.project);
    const { width: dw, height: dh } = this.displaySize;
    if (!dw || !dh) return;
    const k = Math.min(dw / frame.width, dh / frame.height);
    const cssW = Math.floor(frame.width * k);
    const cssH = Math.floor(frame.height * k);
    const dpr = window.devicePixelRatio || 1;
    const px = Math.min(1, this.maxPreviewSide / Math.max(frame.width, frame.height), (k * dpr));
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.compositor.configure(frame, Math.round(frame.width * px), Math.round(frame.height * px), this.project.format.background);
    this.subs.layout(cssW, cssH);
    this.captions.layout(cssW, cssH);
  }

  private tick = (): void => {
    this.raf = requestAnimationFrame(this.tick);
    const tl = this.timeline;
    if (!tl || !this.project) return;

    if (this._playing) {
      const t = this.clockTime();
      if (t >= tl.duration) {
        this._time = tl.duration;
        this._playing = false;
        this.emit("state", { playing: false });
      } else this._time = t;
      this.emit("time", this._time);
    }

    const t = this._time;
    this.pool.sync(tl.clips, t, this._playing, tl.fps);
    this.compositor.draw(this.drawList(tl, t));
    // Animated subtitles replace the static ones.
    if (this.captions.active) {
      this.subs.update(-1);
      this.captions.update(t);
    } else this.subs.update(t);
  };

  private drawList(tl: ResolvedTimeline, t: number): DrawItem[] {
    const frame = { width: tl.width, height: tl.height };
    const items: DrawItem[] = [];
    for (const c of tl.clips) {
      if (!c.visible || t < c.start || t >= c.end) continue;
      const source = this.sourceFor(c);
      if (!source) continue;
      const key = c.clip.chromaKey?.enabled ? c.clip.chromaKey : undefined;
      items.push({
        key: c.source.kind === "image" ? `img:${c.asset.id}` : `clip:${c.clip.id}`,
        source,
        dynamic: c.source.kind !== "image",
        placement: placementAt(c, frame, t),
        sourceSize: { width: c.source.width, height: c.source.height },
        chroma: key ? { color: resolveKeyColor(key.color), similarity: key.similarity, blend: key.blend } : undefined,
      });
    }
    return items;
  }

  private sourceFor(c: ResolvedClip): HTMLVideoElement | HTMLImageElement | null {
    if (c.source.kind === "image") {
      const img = this.images.get(c.asset.id);
      return img?.complete && img.naturalWidth ? img : null;
    }
    return this.pool.frameFor(c.clip.id);
  }
}

/** Where a clip is drawn at timeline time t: keyframes applied, opacity × transition ramps. */
export function placementAt(c: ResolvedClip, frame: { width: number; height: number }, t: number): ReturnType<typeof placeClip> {
  const p = placeClip({ width: c.source.width, height: c.source.height }, frame, transformAt(c.clip, t - c.clip.start));
  return { ...p, opacity: opacityAt(c, t) };
}
