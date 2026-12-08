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
 * Animated subtitles ("palavra") are shown standing still: the phrase that
 * will be on screen at that moment, with exactly the CSS and placement of the
 * export's composition (src/core/captions.ts), so font, size and position
 * match; the motion only exists in the exported video.
 */
import { animatedCaptions, captionCss, captionFontFaces, captionGroups, captionPlacement, tarjaSpans, type CaptionGroup } from "../../../src/core/captions.js";
import type { ResolvedTimeline } from "../../../src/core/timeline.js";
import { frameSize, type Project, type SubtitleItem } from "../../../src/schema/project.js";

const loadedFaces = new Set<string>();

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
  /** Phrases of the animated subtitles (null: static ASS-like subtitles). */
  private groups: CaptionGroup[] | null = null;
  private tarjas: { start: number; end: number }[] = [];
  private groupNodes: HTMLElement[] = [];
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
    for (const n of this.groupNodes) n.remove();
    this.groupNodes = [];
    if (animatedCaptions(p)) {
      this.groups = captionGroups(p);
      this.tarjas = tl ? tarjaSpans(tl.clips) : [];
      this.css.textContent = captionCss(p, 1, ".subtitle-layer");
      // Fonts that come with the editor (Work Sans); the project's own fonts are loaded by fonts.ts.
      for (const f of captionFontFaces(p.subtitles.style.fontFamily, "/assets/fonts/", [])) {
        const key = `${f.family}|${f.weight}`;
        if (loadedFaces.has(key)) continue;
        loadedFaces.add(key);
        const face = new FontFace(f.family, `url("${f.url}")`, { weight: String(f.weight), style: f.style });
        document.fonts.add(face);
        void face.load().then(() => (this.lastKey = ""), () => {});
      }
    } else {
      this.groups = null;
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
    if (this.groups) return this.updateGroups(p, this.groups, t);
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

  /** The phrase(s) of the animated subtitles at t, without motion. */
  private updateGroups(p: Project, groups: CaptionGroup[], t: number): void {
    const active = groups.map((g, i) => ({ g, i })).filter(({ g }) => t >= g.words[0].start && t < g.end);
    const key = "g" + active.map((a) => a.i).join(",");
    if (key === this.lastKey) return;
    this.lastKey = key;
    for (const n of this.groupNodes) n.remove();
    const H = frameSize(p).height;
    this.groupNodes = active.map(({ g }) => {
      const pos = captionPlacement(p, g, this.tarjas);
      const block = document.createElement("div");
      block.className = "grp subtitle";
      block.dataset.index = String(g.item);
      block.style.left = `${pos.left}px`;
      block.style.bottom = `${H - pos.y}px`;
      const line = document.createElement("span");
      line.className = "line";
      g.words.forEach((w, j) => {
        if (j) line.append(" ");
        const s = document.createElement("span");
        s.className = "w";
        s.textContent = w.text;
        line.appendChild(s);
      });
      block.appendChild(line);
      this.box.appendChild(block);
      return block;
    });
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
