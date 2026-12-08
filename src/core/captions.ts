/**
 * Animated subtitles ("palavra" animation) as a HyperFrames composition.
 *
 * The look follows the UFCAT pattern: the words of a short phrase pop in one
 * by one as they are said (opacity/y/scale with back.out), the word being said
 * gets the highlight color, and the phrase fades out after a short hold.
 * Phrases hold up to `wordsPerGroup` words / ~34 characters, never ending on
 * an article or preposition; they move up while a clip with role "tarja"
 * (the speaker's name bar) is on screen.
 *
 * The final render animates it (the HyperFrames CLI renders the composition
 * to a WebM with transparency, overlaid by ffmpeg). The editor's preview,
 * drafts and still frames show the same phrases standing still, with the
 * same CSS (`captionCss`) and placement (`captionPlacement`), so font, size
 * and position match the export exactly; only the motion is left out.
 *
 * Runs in the browser too: no Node imports.
 */
import { frameSize, type Project, type SubtitleItem, type SubtitleStyle } from "../schema/project.js";

export const CAPTIONS_COMPOSITION = "main";
/** Seconds a phrase stays after its last word. */
const HOLD = 0.35;
/** A silence this long ends a phrase. */
const PAUSE = 0.35;

export interface CaptionWord {
  text: string;
  start: number;
  end: number;
}

export interface CaptionGroup {
  /** Index of the subtitle item (in project.subtitles.items) the phrase comes from. */
  item: number;
  words: CaptionWord[];
  /** When the phrase disappears. */
  end: number;
  /** Position (output px) from the item, if it overrides the style. */
  x?: number;
  y?: number;
}

const STOP = new Set(
  "a o as os um uma uns umas de da do das dos em na no nas nos e que para pra por com à ao aos se ou mas pela pelo pelas pelos the of to and in".split(" "),
);
const isStop = (w: CaptionWord) => STOP.has(w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));

/** The words of a subtitle: its own timings, or spread over the item by length. */
export function itemWords(it: SubtitleItem): { words: CaptionWord[]; timed: boolean } {
  const own = (it.words ?? []).filter((w) => w.text.trim() && w.end > w.start);
  if (own.length) return { words: own.map((w) => ({ text: w.text.trim(), start: w.start, end: w.end })), timed: true };
  const parts = it.text.split(/\s+/).filter(Boolean);
  const weights = parts.map((p) => Math.max(2, p.length + 1));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const span = Math.max(0, it.end - it.start);
  let t = it.start;
  const words = parts.map((text, i) => {
    const d = (span * weights[i]) / total;
    const w = { text, start: t, end: t + d };
    t += d;
    return w;
  });
  return { words, timed: false };
}

/** Splits one subtitle's words into short phrases (same rules as the UFCAT make_captions.py). */
export function groupWords(words: CaptionWord[], maxWords: number, maxChars: number): CaptionWord[][] {
  const groups: CaptionWord[][] = [];
  let cur: CaptionWord[] = [];
  for (const w of words) {
    if (cur.length) {
      const last = cur[cur.length - 1];
      const gap = w.start - last.end;
      const sentenceEnd = /[.!?…]$/.test(last.text);
      const commaBreak = last.text.endsWith(",") && cur.length >= 3;
      const tooLong = [...cur, w].map((x) => x.text).join(" ").length > maxChars;
      const hard = gap >= PAUSE || sentenceEnd || commaBreak;
      if (hard || cur.length >= maxWords || tooLong) {
        const carry: CaptionWord[] = [];
        // Broken for length: linking words go to the next phrase ("transforma a | nossa região" → "transforma | a nossa região").
        if (!hard) while (cur.length > 1 && isStop(cur[cur.length - 1]) && carry.length < 2) carry.unshift(cur.pop()!);
        groups.push(cur);
        cur = carry;
      }
    }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);
  return groups;
}

/** Characters of one phrase line: what fits in maxWidth (bold sans ≈ 0.56 em per character; UFCAT: 34 at 1920 px wide). */
export function captionMaxChars(project: Project): number {
  const s = project.subtitles.style;
  const { width } = frameSize(project);
  const maxWidth = s.maxWidth ?? width * 0.85;
  return Math.max(10, Math.floor(maxWidth / (Math.max(8, s.fontSize) * 0.56)));
}

/** Every phrase of the project, in time order. */
export function captionGroups(project: Project): CaptionGroup[] {
  const s = project.subtitles.style;
  const maxChars = captionMaxChars(project);
  const items = project.subtitles.items
    .map((it, index) => ({ it, index }))
    .filter(({ it }) => it.end > it.start && it.text.trim())
    .sort((a, b) => a.it.start - b.it.start);
  const out: CaptionGroup[] = [];
  for (const { it, index } of items) {
    const { words, timed } = itemWords(it);
    const gs = groupWords(words, s.wordsPerGroup, maxChars);
    gs.forEach((g, i) => {
      const lastEnd = g[g.length - 1].end;
      const next = i + 1 < gs.length ? gs[i + 1][0].start : Infinity;
      const end = i + 1 < gs.length || timed ? Math.max(lastEnd + 0.05, Math.min(lastEnd + HOLD, next - 0.04)) : it.end;
      out.push({ item: index, words: g, end, x: it.x, y: it.y });
    });
  }
  // A phrase never stays over the next one.
  for (let i = 0; i + 1 < out.length; i++) out[i].end = Math.max(out[i].words[out[i].words.length - 1].end, Math.min(out[i].end, out[i + 1].words[0].start - 0.02));
  return out;
}

export interface FontFace {
  family: string;
  url: string;
  weight: number;
  style: "normal" | "italic";
}

const flat = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const weightOf = (name: string) =>
  /black|heavy/i.test(name) ? 900 : /extra-?bold|ultra-?bold/i.test(name) ? 800 : /semi-?bold|demi/i.test(name) ? 600 : /bold/i.test(name) ? 700 : /medium/i.test(name) ? 500 : /extra-?light|ultra-?light/i.test(name) ? 200 : /light/i.test(name) ? 300 : /thin/i.test(name) ? 100 : 400;

/**
 * @font-face list for the subtitle font: Work Sans comes with the editor
 * (`bundledBase`), other fonts from the project's fonts/ folder when the file
 * name starts with the family name (e.g. Montserrat-Bold.ttf).
 */
export function captionFontFaces(family: string, bundledBase: string, projectFonts: { name: string; url: string }[]): FontFace[] {
  const faces: FontFace[] = [];
  const fam = flat(family);
  for (const f of projectFonts) {
    if (!flat(f.name).startsWith(fam)) continue;
    faces.push({ family, url: f.url, weight: weightOf(f.name), style: /italic|oblique/i.test(f.name) ? "italic" : "normal" });
  }
  if (!faces.length && fam === "worksans") {
    faces.push({ family, url: `${bundledBase}WorkSans-ExtraBold.ttf`, weight: 800, style: "normal" });
    faces.push({ family, url: `${bundledBase}WorkSans-Medium.ttf`, weight: 500, style: "normal" });
  }
  return faces;
}

export interface CaptionsHtmlOptions {
  /** Composition length (s). */
  duration: number;
  /** Multiplies every pixel value (draft renders). Default 1. */
  scale?: number;
  /** Times when a speaker bar (role "tarja") is on screen: phrases there move up. */
  tarjas?: { start: number; end: number }[];
  /** URL of gsap.min.js. */
  gsapUrl: string;
  fonts: FontFace[];
  /** false: the phrases just appear and disappear, no motion (drafts and still frames, like the editor shows). Default true. */
  animate?: boolean;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const css = (s: string) => s.replace(/["\\<>]/g, "");
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** How much phrases move up while a tarja is on screen (UFCAT: from above y 1248 to above the bar at y 1010, in 1920). */
export const TARJA_RAISE = 0.135;

/** UFCAT look for a frame size (Work Sans, white with cinza noite outline, orange highlight, above y 1248 of 1920). */
export function ufcatCaptionStyle(width: number, height: number): Partial<SubtitleStyle> {
  return {
    fontFamily: "Work Sans",
    fontSize: Math.round(Math.min(width, height) * 0.07),
    bold: true,
    italic: false,
    color: "#FFFFFF",
    outlineColor: "#0D2428",
    outlineWidth: Math.max(2, Math.round(Math.min(width, height) * 0.0055)),
    backgroundColor: undefined,
    // Vertical: above the Instagram interface (y 1248 of 1920). Horizontal: near the bottom.
    y: Math.round(height * (height > width ? 0.65 : 0.88)),
    maxWidth: Math.round(width * 0.85),
    align: "center",
    animation: "palavra",
    highlightColor: "#FC831E",
    wordsPerGroup: 5,
  };
}

/** The composition: a transparent W×H page with one GSAP timeline registered as window.__timelines.main. */
export function captionsHtml(project: Project, o: CaptionsHtmlOptions): string {
  const s = project.subtitles.style;
  const k = o.scale ?? 1;
  const full = frameSize(project);
  const W = Math.round(full.width * k);
  const H = Math.round(full.height * k);
  const groups = project.subtitles.hidden ? [] : captionGroups(project);
  const tarjas = o.tarjas ?? [];
  const animate = o.animate ?? true;
  const blocks = groups.map((g, i) => {
    const p = captionPlacement(project, g, tarjas, k);
    const words = g.words.map((w, j) => `<span class="w" id="g${i}w${j}">${esc(w.text)}</span>`).join(" ");
    return `<div class="grp" id="g${i}" style="left:${r3(p.left)}px;bottom:${r3(H - p.y)}px"><span class="line">${words}</span></div>`;
  });
  const data = groups.map((g) => ({ e: r3(g.end), w: g.words.map((w) => [r3(w.start), r3(w.end)]) }));
  const faces = o.fonts
    .map((f) => `@font-face{font-family:"${css(f.family)}";src:url("${css(f.url)}");font-weight:${f.weight};font-style:${f.style};}`)
    .join("\n");
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=${W}, height=${H}"/>
<script src="${esc(o.gsapUrl)}"></script>
<style>
${faces}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:transparent}
${captionCss(project, k)}
.grp{visibility:hidden;opacity:0}
</style>
</head>
<body>
<div id="root" data-composition-id="${CAPTIONS_COMPOSITION}" data-start="0" data-duration="${r3(Math.max(o.duration, 0.1))}" data-width="${W}" data-height="${H}" data-fps="${project.format.fps}">
${blocks.join("\n")}
<script>
(function(){
  var ACCENT=${JSON.stringify(s.highlightColor)}, BASE=${JSON.stringify(s.color)}, ANIMATE=${animate};
  var groups=${JSON.stringify(data)};
  var tl=gsap.timeline({paused:true});
  if(ANIMATE) gsap.set(".w",{opacity:0,y:${r3(28 * k)},scale:0.8});
  groups.forEach(function(g,i){
    var grp="#g"+i, start=g.w[0][0];
    if(!ANIMATE){
      tl.set(grp,{visibility:"visible",opacity:1},start);
      tl.set(grp,{opacity:0,visibility:"hidden"},g.e);
      return;
    }
    tl.set(grp,{visibility:"visible",opacity:1},Math.max(0,start-0.02));
    g.w.forEach(function(w,j){
      var el="#g"+i+"w"+j;
      tl.to(el,{opacity:1,y:0,scale:1,duration:0.18,ease:"back.out(2.4)"},w[0]);
      if(ACCENT!==BASE){
        tl.to(el,{color:ACCENT,duration:0.06},w[0]);
        tl.to(el,{color:BASE,duration:0.14},Math.max(w[1],w[0]+0.14));
      }
    });
    tl.to(grp,{opacity:0,duration:0.12,ease:"power2.in"},Math.max(start,g.e-0.12));
    tl.set(grp,{opacity:0,visibility:"hidden"},g.e);
  });
  tl.set({},{},${r3(Math.max(o.duration, 0.1))});
  window.__timelines=window.__timelines||{};
  window.__timelines[${JSON.stringify(CAPTIONS_COMPOSITION)}]=tl;
})();
</script>
</div>
</body>
</html>
`;
}

/**
 * CSS of the phrases (selectors .grp, .line, .w), in frame pixels times `k`.
 * The composition and the editor's preview use this same text.
 */
export function captionCss(project: Project, k = 1, scope = ""): string {
  const s = project.subtitles.style;
  const full = frameSize(project);
  const maxW = (s.maxWidth ?? full.width * 0.85) * k;
  const fs = s.fontSize * k;
  const ow = s.outlineWidth * k;
  const box = s.backgroundColor;
  const shadow = `0 ${r3(6 * k)}px ${r3(18 * k)}px rgba(0,0,0,.45)`;
  const sc = scope ? scope + " " : "";
  return `${sc}.grp{position:absolute;width:${r3(maxW)}px;text-align:${s.align};margin:0;padding:0;
  font-family:"${css(s.fontFamily)}",sans-serif;font-weight:${s.bold ? 800 : 500};font-style:${s.italic ? "italic" : "normal"};
  font-size:${r3(fs)}px;line-height:1.15;letter-spacing:${r3(-0.5 * k)}px;text-wrap:balance;white-space:normal}
${sc}.line{${box ? `background:${hexA(box, s.backgroundOpacity)};padding:${r3(fs * 0.12)}px ${r3(fs * 0.25)}px;box-decoration-break:clone;-webkit-box-decoration-break:clone;border-radius:${r3(fs * 0.12)}px;` : ""}}
${sc}.w{display:inline-block;color:${s.color};${ow > 0 ? `-webkit-text-stroke:${r3(ow * 2)}px ${s.outlineColor};paint-order:stroke fill;` : ""}text-shadow:${box ? "none" : shadow}}`;
}

/** Left edge and baseline-box bottom (y, from the top) of a phrase, in frame pixels times `k`. */
export function captionPlacement(project: Project, g: CaptionGroup, tarjas: { start: number; end: number }[], k = 1): { left: number; y: number; raised: boolean } {
  const s = project.subtitles.style;
  const full = frameSize(project);
  const maxW = (s.maxWidth ?? full.width * 0.85) * k;
  const from = g.words[0].start;
  const raised = tarjas.some((t) => t.start < g.end && t.end > from);
  const x = (g.x ?? s.x ?? full.width / 2) * k;
  const y = ((g.y ?? s.y ?? full.height * 0.8) - (raised ? full.height * TARJA_RAISE : 0)) * k;
  const left = s.align === "left" ? x : s.align === "right" ? x - maxW : x - maxW / 2;
  return { left, y, raised };
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Times when clips with role "tarja" are on screen. */
export function tarjaSpans(clips: { start: number; end: number; clip: { role?: string } }[]): { start: number; end: number }[] {
  return clips.filter((c) => c.clip.role === "tarja").map((c) => ({ start: c.start, end: c.end }));
}

/** True when the subtitles are drawn by this module (instead of the static ASS/HTML text). */
export function animatedCaptions(project: Project): boolean {
  return project.subtitles.style.animation === "palavra" && !project.subtitles.hidden && project.subtitles.items.length > 0;
}
