/**
 * Subtitles drawn as HTML over the canvas, in output-frame pixels (a W×H box
 * scaled to the preview size). The CSS mimics how libass draws the render's
 * ASS file (src/render/ass.ts):
 *
 * - ASS font size = ascent+descent of the font (not the CSS "em"), so the CSS
 *   size is derived from the font's real metrics measured with canvas.
 * - line height = that same ascent+descent
 * - outline = stroke outside the glyphs (paint-order: stroke)
 * - box (BorderStyle 3) = per-line background padded by fontSize*0.25
 * - smart wrapping ≈ text-wrap: balance, within maxWidth
 * - anchor = bottom of the block; x = center/left/right edge per `align`
 *
 * Animated subtitles are drawn with the export's own markup, CSS, placement
 * and animation code (src/core/captions.ts: `captionBlocksHtml`,
 * `captionCss`, `CAPTION_RUNTIME`), so the editor shows them moving exactly
 * as the exported video does.
 */
import {
  animatedCaptions,
  CAPTION_RUNTIME,
  captionBlocksHtml,
  captionCss,
  captionFontFaces,
  captionGroups,
  captionRuntimeData,
  tarjaSpans,
  type CaptionRuntimeData,
} from "../../../src/core/captions.js";
import type { ResolvedTimeline } from "../../../src/core/timeline.js";
import { frameSize, type Project, type SubtitleItem } from "../../../src/schema/project.js";

const loadedFaces = new Set<string>();

type CaptionFactory = (doc: Document, data: CaptionRuntimeData) => (t: number) => void;
let factory: CaptionFactory | null = null;
let layers = 0;
/** The animation code of the export, compiled once. */
export function captionRuntime(): CaptionFactory {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  factory ??= new Function(`${CAPTION_RUNTIME}\nreturn chrisCaptions;`)() as CaptionFactory;
  return factory;
}

/** Loads the fonts that come with the editor (Work Sans) for a family; `onLoad` when one finishes. */
export function loadBundledFaces(family: string, onLoad: () => void): void {
  for (const f of captionFontFaces(family, "/assets/fonts/", [])) {
    const key = `${f.family}|${f.weight}`;
    if (loadedFaces.has(key)) continue;
    loadedFaces.add(key);
    const face = new FontFace(f.family, `url("${f.url}")`, { weight: String(f.weight), style: f.style });
    document.fonts.add(face);
    void face.load().then(onLoad, () => {});
  }
}

const metricsCache = new Map<string, number>();

/** CSS px per ASS font-size unit for a font (ASS size = ascent + descent). */
function cssPerAssUnit(family: string, bold: boolean, italic: boolean): number {
  const key = `${family}|${bold}|${italic}`;
  let r = metricsCache.get(key);
  if (r === undefined) {
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = `${italic ? "italic " : ""}${bold ? 700 : 400} 100px "${family}", sans-serif`;
    const m = ctx.measureText("Hg");
    const h = (m.fontBoundingBoxAscent ?? 0) + (m.fontBoundingBoxDescent ?? 0);
    r = h > 0 ? 100 / h : 1;
    // Only cache once the web font is really loaded (otherwise metrics are the fallback's).
    if (document.fonts.check(`100px "${family}"`)) metricsCache.set(key, r);
  }
  return r;
}

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export class SubtitleLayer {
  private box: HTMLDivElement;
  private nodes = new Map<SubtitleItem, HTMLDivElement>();
  private project: Project | null = null;
  private lastKey = "";
  /** Draws the animated subtitles at a time (null: static ASS-like subtitles). */
  private draw: ((t: number) => void) | null = null;
  private groupHost: HTMLElement | null = null;
  /** Id prefix of this layer's phrases (the transcription screen has its own layer). */
  private readonly prefix = `pv${++layers}-`;
  private css: HTMLStyleElement;

  constructor(private readonly host: HTMLElement) {
    this.box = document.createElement("div");
    this.box.className = "subtitle-layer";
    this.box.style.zIndex = "2";
    Object.assign(this.box.style, { position: "absolute", left: "0", top: "0", transformOrigin: "0 0", pointerEvents: "none" });
    host.appendChild(this.box);
    this.css = document.createElement("style");
    document.head.appendChild(this.css);
    document.fonts?.addEventListener?.("loadingdone", () => {
      this.lastKey = "";
      metricsCache.clear();
    });
  }

  setProject(p: Project, tl?: ResolvedTimeline | null): void {
    this.project = p;
    this.lastKey = "";
    for (const n of this.nodes.values()) n.remove();
    this.nodes.clear();
    this.groupHost?.remove();
    this.groupHost = null;
    this.draw = null;
    if (animatedCaptions(p)) {
      const groups = captionGroups(p);
      const tarjas = tl ? tarjaSpans(tl.clips) : [];
      this.css.textContent = captionCss(p, 1, ".subtitle-layer");
      const host = document.createElement("div");
      host.innerHTML = captionBlocksHtml(p, groups, tarjas, 1, this.prefix);
      this.box.appendChild(host);
      this.groupHost = host;
      this.draw = captionRuntime()(document, captionRuntimeData(p, groups, 1, this.prefix));
      // Fonts that come with the editor (Work Sans); the project's own fonts are loaded by fonts.ts.
      loadBundledFaces(p.subtitles.style.fontFamily, () => (this.lastKey = ""));
    } else {
      this.css.textContent = "";
    }
  }

  /** Positions the layer over the canvas (display size in CSS px). */
  layout(displayW: number, displayH: number): void {
    if (!this.project) return;
    const { width, height } = frameSize(this.project);
    Object.assign(this.box.style, {
      width: `${width}px`,
      height: `${height}px`,
      transform: `scale(${displayW / width}, ${displayH / height})`,
    });
  }

  update(t: number): void {
    const p = this.project;
    if (!p) return;
    if (this.draw) return this.draw(t);
    const subs = p.subtitles;
    const active = subs.hidden ? [] : subs.items.filter((s) => t >= s.start && t < s.end);
    const key = active.map((a) => subs.items.indexOf(a)).join(",");
    if (key === this.lastKey) return;
    this.lastKey = key;

    for (const [item, node] of this.nodes) {
      if (!active.includes(item)) {
        node.remove();
        this.nodes.delete(item);
      }
    }
    for (const item of active) {
      if (!this.nodes.has(item)) {
        const n = this.render(p, item);
        this.box.appendChild(n);
        this.nodes.set(item, n);
      }
    }
  }

  private render(p: Project, it: SubtitleItem): HTMLDivElement {
    const s = p.subtitles.style;
    const full = frameSize(p);
    const k = cssPerAssUnit(s.fontFamily, s.bold, s.italic);
    const cssSize = s.fontSize * k;
    const x = it.x ?? s.x ?? full.width / 2;
    const y = it.y ?? s.y ?? full.height * 0.8;
    const maxWidth = s.maxWidth ?? full.width * 0.85;
    const tx = s.align === "left" ? "0" : s.align === "right" ? "-100%" : "-50%";

    const block = document.createElement("div");
    block.className = "subtitle";
    block.dataset.index = String(p.subtitles.items.indexOf(it));
    Object.assign(block.style, {
      position: "absolute",
      left: `${x}px`,
      top: `${y}px`,
      transform: `translate(${tx}, -100%)`,
      width: "max-content",
      maxWidth: `${maxWidth}px`,
      textAlign: s.align,
      fontFamily: `"${s.fontFamily}", sans-serif`,
      fontSize: `${cssSize}px`,
      fontWeight: s.bold ? "700" : "400",
      fontStyle: s.italic ? "italic" : "normal",
      lineHeight: `${s.fontSize}px`,
      color: s.color,
      whiteSpace: "pre-line",
      textWrap: "balance",
    } as Partial<CSSStyleDeclaration>);

    const span = document.createElement("span");
    span.textContent = it.text;
    if (s.backgroundColor) {
      const pad = Math.round(s.fontSize * 0.25);
      Object.assign(span.style, {
        background: rgba(s.backgroundColor, s.backgroundOpacity),
        padding: `${pad}px`,
        boxDecorationBreak: "clone",
        webkitBoxDecorationBreak: "clone",
      } as Partial<CSSStyleDeclaration>);
    } else if (s.outlineWidth > 0) {
      Object.assign(span.style, {
        webkitTextStroke: `${s.outlineWidth * 2}px ${s.outlineColor}`,
        paintOrder: "stroke fill",
      } as Partial<CSSStyleDeclaration>);
    }
    block.appendChild(span);
    return block;
  }
}
