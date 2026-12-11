/**
 * HyperFrames compositions as editable sequences.
 *
 * `readSequence(html)` reads a composition (the HTML is the source of truth
 * of the animation) into a timeline model: elements with their timing and
 * track, and the GSAP tweens that animate each one, each marked editable or
 * read-only. The write operations return new HTML that differs from the input
 * only where the edit needs it (attribute values, literals in the timeline
 * script, a new tween statement); comments, formatting and every other byte
 * stay as they were.
 *
 * Built on the open-source HyperFrames parsers (`@hyperframes/parsers`, pinned
 * to the CLI's version): html-attribute-spans (attribute offsets), hf-ids
 * (stable element ids), gsap-parser-acorn (tweens and their AST nodes) and
 * gsap-writer-acorn (keyframe edits). Small splices of our own (acorn nodes
 * from the same parse) cover the literal edits the writer reformats.
 *
 * No Node modules: the web UI can import this file (linkedom and acorn are
 * plain JS). Times are seconds on the composition's own timeline.
 */
import { parseNumeric, parseStartExpression, readCompositionVariables } from "@hyperframes/parsers/composition";
import { parseGsapScriptAcornForWrite, type ParsedGsapAcornForWrite } from "@hyperframes/parsers/gsap-parser-acorn";
import type { GsapAnimation } from "@hyperframes/parsers/gsap-parser";
import {
  addKeyframeToScript,
  removeAnimationFromScript,
  removeKeyframeFromScript,
  replaceTweenWithKeyframesInScript,
  resizeKeyframedTweenInScript,
  updateKeyframeInScript,
} from "@hyperframes/parsers/gsap-writer-acorn";
import { assignHfIds, EXCLUDED_TAGS } from "@hyperframes/parsers/hf-ids";
import { decodeAuthoredAttribute, scanHtmlOpeningTags, type HtmlOpeningTagSpan } from "@hyperframes/parsers/html-attribute-spans";
import { parseHTML } from "@hyperframes/parsers/linkedom";
import { VARIABLE_ID } from "./hf-variables.js";
import { CROP_MAX, CROP_VARS, cropVarIn, isCropVar, withCropStyle } from "./crop-css.js";
import { t } from "../i18n/index.js";


// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

/** Properties the editor animates (inspector values and keyframes). */
/** What the inspector edits on an element; the crop is in CSS variables read by a mask (src/core/crop-css.ts). */
export const SEQUENCE_PROPS = ["x", "y", "scale", "rotation", "opacity", "width", "height", ...CROP_VARS] as const;
export type SequenceProp = (typeof SEQUENCE_PROPS)[number];
export type SequenceValues = Partial<Record<SequenceProp, number>>;

export type SequenceElementKind = "visual" | "audio" | "video" | "composition";

export interface SequenceKeyframe {
  /** Composition seconds. */
  time: number;
  /** Values set at this keyframe (the element's own value when a side is implicit, e.g. the end of a `from`). */
  values: Record<string, number | string>;
}

export interface SequenceTween {
  /** Parser id (changes when the tween moves; valid for the text it was read from). */
  id: string;
  selector: string;
  /** GSAP methods, or a Remotion `interpolate()`/`spring()` call (read-only). */
  method: "set" | "to" | "from" | "fromTo" | "interpolate" | "spring";
  /** Composition seconds (null when the parser could not resolve it). */
  start: number | null;
  duration: number | null;
  /** How the start is written: a number, a relative/label string, or nothing (follows the timeline). */
  position: number | string | null;
  ease?: string;
  /** Animated properties (keyframe properties included). */
  props: string[];
  properties: Record<string, number | string>;
  fromProperties?: Record<string, number | string>;
  keyframes: SequenceKeyframe[];
  /** "percentage" for `keyframes: {"0%": …}`; "flat" for plain to/from/fromTo/set. */
  format: "flat" | "percentage" | "object-array" | "simple-array";
  /** A base `gsap.set(...)` off the timeline (the element's static value). */
  global: boolean;
  /** "in"/"out" when this tween is a dissolve the editor can manage. */
  dissolve?: "in" | "out";
  /** Element ids this tween animates. */
  targets: string[];
  /** GSAP repeat (count -1 = forever), kept as written; start/duration/keyframes are the first cycle. */
  repeat?: { count: number; yoyo?: true; delay?: number };
  editable: boolean;
  /** Why it is read-only (Portuguese, shown to the user). */
  reason?: string;
  /** Remotion: where the call is in the code (file relative to the animation's folder, 1-based line, 0-based column). */
  code?: { file: string; line: number; column: number };
  /** Remotion: the input range the probe saw (frames of the call), to check what the code says. */
  codeInput?: number[];
}

export interface SequenceElement {
  /** Stable id: the `id` attribute, else `data-hf-id`, else the HyperFrames hf-id computed from the content. */
  id: string;
  idSource: "id" | "hf-id" | "computed";
  /** CSS selector for this element (what a new tween targets). */
  selector: string;
  tag: string;
  kind: SequenceElementKind;
  /** Id of the nearest listed ancestor. */
  parent?: string;
  /** Has its own timing (data-start/data-duration): a clip on the sequence timeline. */
  timed: boolean;
  track: number;
  start: number;
  /** null when unknown (media without data-duration: its natural length). */
  duration: number | null;
  /** data-start written as a reference to another clip (`intro + 0.5`). */
  startReference?: string;
  src?: string;
  mediaStart?: number;
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
  compositionSrc?: string;
  compositionId?: string;
  label?: string;
  /** Text content when the element holds only text. */
  text?: string;
  /** Id of the variable bound to its text (`data-var-text`). */
  variable?: string;
  /** Static values from base `gsap.set(...)` calls. */
  base: Record<string, number | string>;
  tweens: SequenceTween[];
  dissolve: { in?: { duration: number; tween: string }; out?: { duration: number; tween: string } };
  /** Selectors of CSS rules with `animation` that apply to it (read-only). */
  cssAnimations: string[];
  /** Why the element cannot be edited at all (e.g. the markup could not be mapped to the source). */
  readOnly?: string;
  /** Remotion: where its JSX is in the code. */
  code?: { file: string; line: number; column: number };
  /** Remotion: its `style={{…}}` holds only literals, so x/y/scale/rotation/opacity can be written there. */
  codeStyle?: boolean;
  /** Remotion: CSS selector of its node on the live page (the class the live JSX runtime gives each <Sequence>). */
  pageNode?: string;
  /** Hidden by the editor's eye (HyperFrames: `data-chriscut-hidden` + `display: none !important`; Remotion: `display: "none"` in its style). */
  hidden?: boolean;
  /** Its sound is off (`muted`). */
  muted?: boolean;
}

export interface SequenceVariable {
  id: string;
  type: string;
  label?: string;
  default: unknown;
}

export interface SequenceModel {
  composition: {
    id: string;
    width: number;
    height: number;
    duration: number | null;
    fps: number;
    /** Remotion: where its <Composition> is declared. */
    code?: { file: string; line: number; column: number };
    /** Remotion: values of the names the code uses in frame ranges (fps, durationInFrames…), as the probe saw them. */
    codeVars?: Record<string, number>;
  };
  elements: SequenceElement[];
  /** Tweens on things that are not elements (plain objects, holds, unresolved targets): read-only. */
  otherTweens: SequenceTween[];
  variables: SequenceVariable[];
  /** Name of the timeline variable in the script (`tl`), when there is one. */
  timelineVar?: string;
  /** Problems that make parts of the composition read-only (Portuguese). */
  warnings: string[];
}

/** An edit that cannot be done (read-only target, invalid value…); the message is for the user. */
export class SequenceEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SequenceEditError";
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const DISSOLVE_IN = "chris-dissolve-in";
const DISSOLVE_OUT = "chris-dissolve-out";
const EPS = 1e-3;
const GSAP_DEFAULT_DURATION = 0.5;
/** Numeric properties a keyframe conversion understands. */
const KEYFRAME_PROPS = new Set<string>(["x", "y", "scale", "scaleX", "scaleY", "rotation", "opacity", "width", "height", "xPercent", "yPercent", ...CROP_VARS]);
const DEFAULTS: Record<string, number> = { x: 0, y: 0, rotation: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1, xPercent: 0, yPercent: 0, ...Object.fromEntries(CROP_VARS.map((p) => [p, 0])) };
/** Tween config keys (not animated properties). */
const CONFIG_KEYS = new Set([
  "duration", "ease", "delay", "repeat", "repeatDelay", "yoyo", "stagger", "data", "id", "overwrite", "immediateRender", "lazy",
  "paused", "reversed", "runBackwards", "startAt", "keyframes", "onComplete", "onStart", "onUpdate", "onRepeat", "onReverseComplete",
  "callbackScope", "inherit", "easeEach", "modifiers", "snap", "transformOrigin",
]);

interface Loaded {
  html: string;
  doc: Document;
  root: Element;
  rootSpan?: HtmlOpeningTagSpan;
  /** Element whose data-composition-variables holds the declarations (the root, or <html>). */
  declarer: Element;
  spans: Map<Element, HtmlOpeningTagSpan>;
  /** Elements that had no `id`/`data-hf-id` in the source (their id is computed). */
  computed: Set<Element>;
  script?: { start: number; end: number; text: string };
  parsed: ParsedGsapAcornForWrite | null;
  model: SequenceModel;
  byId: Map<string, Element>;
  info: Map<string, SequenceElement>;
  /** Every opening tag of the file, in order. */
  tags: HtmlOpeningTagSpan[];
}

/** Children as HyperFrames walks them (a template's content when it has no direct children). */
function childElements(el: Element): Element[] {
  const direct = Array.from(el.children);
  if (direct.length) return direct;
  const content = (el as HTMLTemplateElement).content as DocumentFragment | undefined;
  return content?.children?.length ? Array.from(content.children) : direct;
}
function inDocumentOrder(el: Element): Element[] {
  return [el, ...childElements(el).flatMap(inDocumentOrder)];
}
const IMPLIED = new Set(["html", "head", "body", "tbody"]);

/** Maps each parsed element to its opening tag in the source; null when the parser did not keep tags one-to-one. */
function alignSpans(doc: Document, tags: HtmlOpeningTagSpan[]): Map<Element, HtmlOpeningTagSpan> | null {
  const out = new Map<Element, HtmlOpeningTagSpan>();
  let next = 0;
  for (const el of inDocumentOrder(doc.documentElement)) {
    const name = el.localName.toLowerCase();
    const tag = tags[next];
    if (tag && tag.name.toLowerCase() === name) {
      out.set(el, tag);
      next++;
    } else if (!IMPLIED.has(name)) return null;
  }
  return next === tags.length ? out : null;
}

const attr = (el: Element, name: string): string | null => el.getAttribute(name);
const num = (v: string | null | undefined): number | undefined => {
  const n = parseNumeric(v);
  return n === null ? undefined : n;
};
const cssIdent = /^[A-Za-z_][\w-]*$/;
const selectorFor = (el: Element): string => {
  const id = attr(el, "id");
  if (id) return cssIdent.test(id) ? `#${id}` : `[id="${id.replace(/"/g, '\\"')}"]`;
  return `[data-hf-id="${attr(el, "data-hf-id")}"]`;
};

function kindOf(el: Element, root: Element): SequenceElementKind {
  const tag = el.localName.toLowerCase();
  if (tag === "audio") return "audio";
  if (tag === "video") return "video";
  if (el !== root && (el.hasAttribute("data-composition-src") || el.hasAttribute("data-composition-id"))) return "composition";
  return "visual";
}

/** Text of an element that holds only text (no child elements), else undefined. */
function simpleText(el: Element): string | undefined {
  if (el.children.length) return undefined;
  if (["script", "style", "audio", "video", "img", "template", "textarea"].includes(el.localName.toLowerCase())) return undefined;
  const tt = el.textContent ?? "";
  return tt.trim() ? tt : undefined;
}

/** Reads a composition into a sequence model. Throws when it is not a HyperFrames composition. */
export function readSequence(html: string): SequenceModel {
  return load(html).model;
}

function load(html: string): Loaded {
  const { document: doc } = parseHTML(html);
  const roots = Array.from(doc.querySelectorAll("[data-composition-id]"));
  const root = roots.find((r) => r.hasAttribute("data-width") && r.hasAttribute("data-height")) ?? roots[0];
  if (!root) throw new SequenceEditError(t("hf.noId"));
  const warnings: string[] = [];
  const tags = scanHtmlOpeningTags(html);
  const aligned = alignSpans(doc, tags);
  if (!aligned) warnings.push(t("hfEdit.unmapped"));
  const spans = aligned ?? new Map<Element, HtmlOpeningTagSpan>();
  const computed = new Set<Element>();
  for (const el of inDocumentOrder(doc.documentElement)) if (!attr(el, "id") && !attr(el, "data-hf-id")) computed.add(el);
  if (doc.body) assignHfIds(doc.body);

  // Timeline script: the first inline script that declares a timeline, else the first with tweens.
  const inline = tags.filter((tt2) => tt2.name.toLowerCase() === "script" && tt2.rawTextEnd !== null && !tt2.attributes.some((a) => a.name.toLowerCase() === "src"));
  let script: Loaded["script"];
  let parsed: ParsedGsapAcornForWrite | null = null;
  const candidates = inline.map((tt3) => ({ start: tt3.end, end: tt3.rawTextEnd!, text: html.slice(tt3.end, tt3.rawTextEnd!) }));
  const withTl = candidates.find((c) => /gsap\s*\.\s*timeline\s*\(/.test(c.text)) ?? candidates.find((c) => /\.\s*(to|from|fromTo|set)\s*\(/.test(c.text));
  if (withTl) {
    script = withTl;
    try {
      parsed = parseGsapScriptAcornForWrite(withTl.text);
    } catch {
      parsed = null;
    }
    if (!parsed) warnings.push(t("hfEdit.scriptUnreadable"));
  }
  if (candidates.filter((c) => /gsap\s*\.\s*timeline\s*\(/.test(c.text)).length > 1) warnings.push(t("hfEdit.manyScripts"));

  const width = num(attr(root, "data-width")) ?? 0;
  const height = num(attr(root, "data-height")) ?? 0;
  const fps = num(attr(root, "data-fps")) ?? num(doc.documentElement.getAttribute("data-fps")) ?? 30;

  // Elements: timed clips, media, nested compositions, elements with an id and tween targets.
  const tweenTargets = new Map<string, Element[]>();
  const targetsOf = (selector: string): Element[] => {
    let els = tweenTargets.get(selector);
    if (els) return els;
    try {
      els = Array.from(doc.querySelectorAll(selector));
    } catch {
      els = [];
    }
    tweenTargets.set(selector, els);
    return els;
  };
  const located = parsed?.located ?? [];
  const targeted = new Set<Element>();
  for (const l of located) for (const el of targetsOf(l.animation.targetSelector)) targeted.add(el);

  // CSS animations (read-only): rules with an `animation` declaration.
  const cssAnimated = new Map<Element, string[]>();
  for (const style of Array.from(doc.querySelectorAll("style"))) {
    const css = (style.textContent ?? "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      if (!/(^|[;\s])animation(-name)?\s*:/.test(m[2])) continue;
      const sel = m[1].trim();
      for (const el of safeQuery(doc, sel)) cssAnimated.set(el, [...(cssAnimated.get(el) ?? []), sel]);
    }
  }

  const listed: Element[] = [];
  const walk = (el: Element) => {
    for (const child of childElements(el)) {
      const tag = child.localName.toLowerCase();
      if (EXCLUDED_TAGS.has(tag)) continue;
      const kind = kindOf(child, root);
      const timed = child.hasAttribute("data-start") || child.hasAttribute("data-duration") || child.hasAttribute("data-track-index");
      if (timed || kind !== "visual" || attr(child, "id") || targeted.has(child) || cssAnimated.has(child) || child.hasAttribute("data-var-text")) listed.push(child);
      if (kind !== "composition") walk(child);
    }
  };
  walk(root);

  const byId = new Map<string, Element>();
  const info = new Map<string, SequenceElement>();
  const elementOf = new Map<Element, SequenceElement>();
  const ends = new Map<string, number>();
  const rootDuration = num(attr(root, "data-duration")) ?? null;
  for (const el of listed) {
    const id = attr(el, "id") || attr(el, "data-hf-id")!;
    if (byId.has(id)) continue; // duplicated id: the first one wins (like getElementById)
    const kind = kindOf(el, root);
    const startRaw = attr(el, "data-start");
    const expr = parseStartExpression(startRaw);
    let start = 0;
    let startReference: string | undefined;
    if (expr?.kind === "absolute") start = expr.value;
    else if (expr?.kind === "reference") {
      startReference = startRaw ?? undefined;
      start = (ends.get(expr.refId) ?? 0) + expr.offset;
    }
    const duration = num(attr(el, "data-duration")) ?? (num(attr(el, "data-end")) !== undefined ? num(attr(el, "data-end"))! - start : undefined);
    const timed = el.hasAttribute("data-start") || el.hasAttribute("data-duration");
    const e: SequenceElement = {
      id,
      idSource: computed.has(el) ? "computed" : attr(el, "id") ? "id" : "hf-id",
      selector: selectorFor(el),
      tag: el.localName.toLowerCase(),
      kind,
      timed,
      track: num(attr(el, "data-track-index")) ?? num(attr(el, "data-layer")) ?? 0,
      start,
      duration: duration ?? (timed || kind === "audio" || kind === "video" ? null : rootDuration !== null ? rootDuration - start : null),
      base: {},
      tweens: [],
      dissolve: {},
      cssAnimations: [],
    };
    if (startReference) e.startReference = startReference;
    const src = attr(el, "src");
    if (src) e.src = src;
    if (kind === "audio" || kind === "video" || kind === "composition") {
      const ms = num(attr(el, "data-playback-start")) ?? num(attr(el, "data-media-start"));
      if (ms !== undefined) e.mediaStart = ms;
    }
    if (kind === "audio" || kind === "video") {
      e.volume = num(attr(el, "data-volume")) ?? 1;
      e.fadeIn = num(attr(el, "data-fade-in")) ?? 0;
      e.fadeOut = num(attr(el, "data-fade-out")) ?? 0;
    }
    if (kind === "composition") {
      e.compositionSrc = attr(el, "data-composition-src") ?? undefined;
      e.compositionId = attr(el, "data-composition-id") ?? undefined;
    }
    const label = attr(el, "data-label") ?? attr(el, "data-timeline-label");
    if (label) e.label = label;
    const text = simpleText(el);
    if (text !== undefined) e.text = text;
    const bound = attr(el, "data-var-text")?.trim();
    if (bound) e.variable = bound;
    if (el.hasAttribute(HIDDEN_ATTR)) e.hidden = true;
    if ((kind === "audio" || kind === "video") && el.hasAttribute("muted")) e.muted = true;
    if (!spans.has(el)) e.readOnly = t("hfEdit.notLocated");
    byId.set(id, el);
    info.set(id, e);
    elementOf.set(el, e);
    if (e.duration !== null) ends.set(id, start + e.duration);
  }
  for (const [el, e] of elementOf) {
    for (let up = el.parentElement; up && up !== root; up = up.parentElement) {
      const p = elementOf.get(up);
      if (p) {
        e.parent = p.id;
        break;
      }
    }
  }

  // Tweens.
  const otherTweens: SequenceTween[] = [];
  const loops = located.length ? loopRanges(parsed!.ast) : [];
  for (const l of located) {
    const a = l.animation;
    let found = targetsOf(a.targetSelector);
    if (!found.length) {
      // A loop over literal selectors: its tweens belong to those elements (read-only).
      const over = loops.find((r) => r.selectors && r.start <= l.call.node.start && l.call.node.end <= r.end);
      if (over) found = [...new Set(over.selectors!.flatMap(targetsOf))];
    }
    const targets = found.map((tt4) => elementOf.get(tt4)).filter((x): x is SequenceElement => !!x);
    const tt5 = toTween(a, l.call.node, loops, targets.map((x) => x.id), elementOf.size ? fps : 30);
    if (!targets.length) {
      if (tt5.editable) {
        tt5.editable = false;
        tt5.reason = t("hfEdit.badTarget");
      }
      otherTweens.push(tt5);
      continue;
    }
    if (targets.length > 1 && tt5.editable) {
      tt5.editable = false;
      tt5.reason = t("hfEdit.manyTargets", { n: targets.length, selector: a.targetSelector });
    }
    for (const e of targets) e.tweens.push(tt5);
  }
  for (const e of info.values()) {
    for (const tt6 of e.tweens) {
      if (tt6.global && tt6.targets.length === 1) Object.assign(e.base, tt6.properties);
      const kind = dissolveKind(tt6, e);
      if (kind && tt6.editable && tt6.targets.length === 1) {
        tt6.dissolve = kind;
        e.dissolve[kind] = { duration: tt6.duration ?? 0, tween: tt6.id };
      }
    }
  }

  if ([...otherTweens, ...[...info.values()].flatMap((e) => e.tweens)].some((tt7) => tt7.reason?.startsWith(CODE_DRAWN)))
    warnings.push(t("hfEdit.perFrame"));
  for (const [el, sels] of cssAnimated) elementOf.get(el)?.cssAnimations.push(...sels);

  // Declared on the root, or on <html> (both are the top-level composition's own).
  const htmlEl = doc.documentElement;
  const declarer = !root.hasAttribute("data-composition-variables") && htmlEl?.hasAttribute("data-composition-variables") ? htmlEl : root;
  const declared = readCompositionVariables(attr(declarer, "data-composition-variables"));
  const variables: SequenceVariable[] = declared.declarations.map((v) => {
    const x = v as unknown as Record<string, unknown>;
    return { id: String(x.id), type: String(x.type), label: x.label === undefined ? undefined : String(x.label), default: x.default };
  });
  if (!declared.complete) warnings.push(t("hfEdit.badVars"));

  let duration = rootDuration;
  if (duration === null) {
    const known = [...info.values()].filter((e) => e.timed && e.duration !== null).map((e) => e.start + e.duration!);
    duration = known.length ? Math.max(...known) : null;
  }
  const model: SequenceModel = {
    composition: { id: attr(root, "data-composition-id") ?? "", width, height, duration, fps },
    elements: [...info.values()],
    otherTweens,
    variables,
    warnings,
  };
  if (parsed?.timelineVar) model.timelineVar = parsed.timelineVar;
  return { html, doc, root, rootSpan: spans.get(root), declarer, spans, computed, script, parsed, model, byId, info, tags };
}

function safeQuery(doc: Document, sel: string): Element[] {
  try {
    return Array.from(doc.querySelectorAll(sel));
  } catch {
    return [];
  }
}

/** Source ranges of loops and non-immediately-invoked functions in the script. */
interface CodeRange {
  start: number;
  end: number;
  kind: "loop" | "function";
  /** For `["#a", "#b"].forEach(...)`: the selectors the loop goes over. */
  selectors?: string[];
}
function loopRanges(ast: AnyNode): CodeRange[] {
  const out: CodeRange[] = [];
  const visit = (node: AnyNode, parent: AnyNode | null) => {
    if (!node || typeof node.type !== "string") return;
    if (/^(For|ForIn|ForOf|While|DoWhile)Statement$/.test(node.type)) out.push({ start: node.start, end: node.end, kind: "loop" });
    if (/Function(Expression|Declaration)$|^ArrowFunctionExpression$/.test(node.type)) {
      const iife = parent?.type === "CallExpression" && parent.callee === node;
      const iifeCall = parent?.type === "MemberExpression" && /^(call|apply)$/.test(parent.property?.name ?? "");
      const callback =
        parent?.type === "CallExpression" && parent.arguments.includes(node) && /^(forEach|map|flatMap|reduce|filter|each)$/.test(parent.callee?.property?.name ?? "");
      if (callback) {
        const list = parent.callee.object;
        const selectors =
          list?.type === "ArrayExpression" && list.elements.length && list.elements.every((x: AnyNode) => x?.type === "Literal" && typeof x.value === "string")
            ? list.elements.map((x: AnyNode) => x.value as string)
            : undefined;
        out.push({ start: node.start, end: node.end, kind: "loop", ...(selectors ? { selectors } : {}) });
      }
      else if (!iife && !iifeCall) out.push({ start: node.start, end: node.end, kind: "function" });
    }
    for (const key of Object.keys(node)) {
      if (key === "start" || key === "end" || key === "loc") continue;
      const v = node[key];
      if (Array.isArray(v)) for (const c of v) visit(c, node);
      else if (v && typeof v === "object" && typeof v.type === "string") visit(v, node);
    }
  };
  visit(ast, null);
  return out;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyNode = any;

const isRaw = (v: unknown) => typeof v === "string" && v.startsWith("__raw:");
const animatedKeys = (p: Record<string, unknown> | undefined) => Object.keys(p ?? {}).filter((k) => !CONFIG_KEYS.has(k));
const r3 = (v: number) => Math.round(v * 1000) / 1000;

function toTween(a: GsapAnimation, node: AnyNode, loops: CodeRange[], targets: string[], _fps: number): SequenceTween {
  const global = !!a.global;
  const start = global ? 0 : a.resolvedStart ?? (typeof a.position === "number" ? a.position : null);
  const duration = a.method === "set" ? 0 : a.durationUnresolved ? null : a.duration ?? GSAP_DEFAULT_DURATION;
  const format = a.keyframes ? a.keyframes.format : "flat";
  const props = new Set([...animatedKeys(a.properties), ...animatedKeys(a.fromProperties)]);
  for (const k of a.keyframes?.keyframes ?? []) for (const p of animatedKeys(k.properties)) props.add(p);
  const keyframes: SequenceKeyframe[] = [];
  if (!global && start !== null && duration !== null) {
    const vals = (p: Record<string, number | string> | undefined) => Object.fromEntries(Object.entries(p ?? {}).filter(([k]) => !CONFIG_KEYS.has(k)));
    if (a.keyframes) for (const k of a.keyframes.keyframes) keyframes.push({ time: r3(start + (k.percentage / 100) * duration), values: vals(k.properties) });
    else if (a.method === "set") keyframes.push({ time: start, values: vals(a.properties) });
    else if (a.method === "to") keyframes.push({ time: start, values: {} }, { time: r3(start + duration), values: vals(a.properties) });
    else if (a.method === "from") keyframes.push({ time: start, values: vals(a.properties) }, { time: r3(start + duration), values: {} });
    else keyframes.push({ time: start, values: vals(a.fromProperties) }, { time: r3(start + duration), values: vals(a.properties) });
  }
  const tt8: SequenceTween = {
    id: a.id,
    selector: a.targetSelector,
    method: a.method,
    start,
    duration,
    position: a.implicitPosition ? null : a.position,
    props: [...props],
    properties: a.properties,
    keyframes,
    format,
    global,
    targets,
    editable: true,
  };
  if (a.ease) tt8.ease = a.ease;
  if (a.fromProperties) tt8.fromProperties = a.fromProperties;
  const ex = a.extras ?? {};
  const count = extraLiteral(ex.repeat);
  const delay = extraLiteral(ex.repeatDelay);
  if (typeof count === "number" && count !== 0)
    tt8.repeat = { count, ...(extraLiteral(ex.yoyo) === true ? { yoyo: true as const } : {}), ...(typeof delay === "number" && delay ? { delay } : {}) };
  const reason = readOnlyReason(a, node, loops);
  if (reason) {
    tt8.editable = false;
    tt8.reason = reason;
  }
  return tt8;
}

const REPEAT_KEYS = new Set(["repeat", "yoyo", "repeatDelay"]);
/** An extra config value written as a literal number or boolean (the parser keeps extras as `__raw:<code>`). */
function extraLiteral(v: unknown): number | boolean | undefined {
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v !== "string") return undefined;
  const code = v.startsWith("__raw:") ? v.slice(6).trim() : v.trim();
  if (code === "true" || code === "false") return code === "true";
  return /^-?(\d+\.?\d*|\.\d+)$/.test(code) ? Number(code) : undefined;
}
const CALLBACK_KEYS = new Set(["modifiers", "onUpdate", "onStart", "onComplete", "onRepeat"]);
const CODE_DRAWN = t("hfEdit.drawnByCode");

function readOnlyReason(a: GsapAnimation, node: AnyNode, loops: CodeRange[]): string | undefined {
  if (a.provenance && a.provenance.kind !== "literal") return a.provenance.kind === "helper" ? t("hfEdit.byFunction", { fn: a.provenance.fn ?? "?" }) : t("hfEdit.loopOrRuntime");
  const inside = loops.find((r) => node && r.start <= node.start && node.end <= r.end);
  if (inside) return inside.kind === "loop" ? t("hfEdit.inLoop") : t("hfEdit.inFunction");
  if (a.hasUnresolvedSelector || a.hasPartialSelector) return t("hfEdit.targetComputed");
  if (a.hasUnresolvedKeyframes) return t("hfEdit.kfComputed");
  if (a.hasUnresolvedVars || a.durationUnresolved) return t("hfEdit.valuesComputed");
  if (isRaw(a.position)) return t("hfEdit.posComputed");
  const callbacks = Object.keys({ ...a.properties, ...a.extras }).filter((k) => CALLBACK_KEYS.has(k));
  if (callbacks.length) return `${CODE_DRAWN} (${callbacks.join(", ")}).`;
  const values = [a.properties, a.fromProperties, ...(a.keyframes?.keyframes ?? []).map((k) => k.properties)];
  for (const v of values) for (const [k, x] of Object.entries(v ?? {})) if (isRaw(x)) return t("hfEdit.valueComputed", { prop: k });
  // repeat / yoyo / repeatDelay written as literals are kept as they are: the first cycle stays editable.
  const literal = (k: string) => REPEAT_KEYS.has(k) && extraLiteral(a.extras![k]) !== undefined;
  const extras = Object.keys(a.extras ?? {}).filter((k) => ["repeat", "yoyo", "stagger", "repeatDelay", "onUpdate", "modifiers"].includes(k) && !literal(k));
  if (extras.length) return t("hfEdit.uses", { what: extras.join(", ") });
  if (a.arcPath || a.keyframes?.fromMotionPath) return t("hfEdit.motionPath");
  return undefined;
}

function dissolveKind(tt9: SequenceTween, e: SequenceElement): "in" | "out" | undefined {
  if (tt9.global || tt9.start === null || tt9.duration === null || tt9.format !== "flat") return undefined;
  if (tt9.properties.data === DISSOLVE_IN) return "in";
  if (tt9.properties.data === DISSOLVE_OUT) return "out";
  if (tt9.props.length !== 1 || tt9.props[0] !== "opacity") return undefined;
  const end = e.duration === null ? null : e.start + e.duration;
  if (tt9.method === "from" && Number(tt9.properties.opacity) === 0 && Math.abs(tt9.start - e.start) < EPS) return "in";
  if (tt9.method === "to" && Number(tt9.properties.opacity) === 0 && end !== null && Math.abs(tt9.start + tt9.duration - end) < EPS) return "out";
  return undefined;
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export type SequenceOp =
  | { op: "timing"; element: string; start?: number; duration?: number }
  | { op: "track"; element: string; track: number }
  | { op: "media"; element: string; mediaStart?: number | null; volume?: number | null; fadeIn?: number | null; fadeOut?: number | null }
  /** Inspector edit: a keyframe at `time` where the property is animated, the base value where it is not. */
  | { op: "props"; element: string; time: number; values: SequenceValues }
  | { op: "base"; element: string; values: SequenceValues }
  | { op: "keyframe"; element: string; time: number; values: SequenceValues }
  | { op: "move-keyframe"; element: string; from: number; to: number; props?: SequenceProp[] }
  | { op: "remove-keyframe"; element: string; time: number; props?: SequenceProp[] }
  /** Opacity fade at the element's start ("in") or end ("out"); `duration: null` removes it. */
  | { op: "dissolve"; element: string; edge: "in" | "out"; duration: number | null }
  | { op: "text"; element: string; text: string }
  | { op: "variable"; id: string; value: unknown }
  /**
   * Turns the text of an element into a variable (`data-var-text`), declaring
   * it (type string, default = the text shown) when it is not declared yet.
   */
  | { op: "bind-variable"; element: string; id: string; label?: string }
  /** Back to static text: removes `data-var-text` (and the declaration when nothing else uses it). */
  | { op: "unbind-variable"; element: string }
  /** Remotion: the value of one keyframe of an interpolate() (`tween` id, keyframe index). */
  | { op: "code-value"; tween: string; index: number; value: number }
  /** Remotion: a new keyframe of an interpolate() at `time` (with the value it has there). */
  | { op: "code-keyframe"; tween: string; time: number }
  /** Removes the element (and its descendants) with every tween that animates them. */
  | { op: "delete"; element: string }
  /** A copy of the element right after it (new ids), with copies of its tweens. */
  | { op: "duplicate"; element: string }
  /** Cuts a timed element at `time`: it ends there and a copy (with the same tweens) starts there. HyperFrames only. */
  | { op: "split"; element: string; time: number }
  /** The eye: hidden in the preview and in the export. */
  | { op: "hide"; element: string; hidden: boolean }
  /** The sound of an audio or video element on or off. */
  | { op: "mute"; element: string; muted: boolean }
  /**
   * Layer order, top first (the tracks the sequence editor shows). HyperFrames: the
   * tracks are renumbered and each timed element's z-index follows, so the order
   * is also what paints on top.
   */
  | { op: "layer-order"; order: number[] };

/** Applies one operation; returns the new HTML (throws SequenceEditError when it cannot be done). */
export function applySequenceOp(html: string, op: SequenceOp): string {
  switch (op.op) {
    case "timing":
      return setElementTiming(html, op.element, op);
    case "track":
      return setElementTrack(html, op.element, op.track);
    case "media":
      return setMediaProps(html, op.element, op);
    case "props":
      return withCrop(setProps(html, op.element, op.time, op.values), op.element, op.values);
    case "base":
      return withCrop(setBaseValues(html, op.element, op.values), op.element, op.values);
    case "keyframe":
      return withCrop(setKeyframe(html, op.element, op.time, op.values), op.element, op.values);
    case "move-keyframe":
      return moveKeyframe(html, op.element, op.from, op.to, op.props);
    case "remove-keyframe":
      return removeKeyframe(html, op.element, op.time, op.props);
    case "dissolve":
      return setDissolve(html, op.element, op.edge, op.duration);
    case "text":
      return setText(html, op.element, op.text);
    case "variable":
      return setVariableDefault(html, op.id, op.value);
    case "bind-variable":
      return bindTextVariable(html, op.element, op.id, { label: op.label });
    case "unbind-variable":
      return unbindTextVariable(html, op.element);
    case "delete":
      return deleteElement(html, op.element);
    case "duplicate":
      return duplicateElement(html, op.element);
    case "split":
      return splitElement(html, op.element, op.time);
    case "hide":
      return setHidden(html, op.element, op.hidden);
    case "mute":
      return setMuted(html, op.element, op.muted);
    case "layer-order":
      return setLayerOrder(html, op.order);
    default:
      throw new SequenceEditError(t("hfEdit.unknownOp", { op: (op as { op: string }).op }));
  }
}

// --- helpers ---------------------------------------------------------------

interface Splice {
  start: number;
  end: number;
  text: string;
}
function applySplices(text: string, splices: Splice[]): string {
  // Right to left; inserts at the same point keep the listed order.
  const sorted = splices.map((s, i) => ({ ...s, i })).sort((a, b) => b.start - a.start || b.end - a.end || b.i - a.i);
  let out = text;
  let last = Infinity;
  for (const s of sorted) {
    if (s.end > last) throw new Error("internal: overlapping edits");
    out = out.slice(0, s.start) + s.text + out.slice(s.end);
    last = s.start;
  }
  return out;
}

const fmt = (v: number) => String(r3(v) === 0 ? 0 : r3(v));
const escapeAttr = (v: string, quote: string) => v.replace(/&/g, "&amp;").replace(quote === "'" ? /'/g : /"/g, quote === "'" ? "&#39;" : "&quot;");
const escapeText = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function element(d: Loaded, id: string): { el: Element; e: SequenceElement; span: HtmlOpeningTagSpan } {
  const el = d.byId.get(id);
  const e = d.info.get(id);
  if (!el || !e) throw new SequenceEditError(t("hfEdit.noElement", { id: id }));
  const span = d.spans.get(el);
  if (!span || e.readOnly) throw new SequenceEditError(t("hfEdit.elReadOnly", { id: id, reason: e.readOnly ?? t("hfEdit.notLocatedLower") }));
  return { el, e, span };
}

/** Splice that sets (or with null removes) an attribute in an opening tag. */
function attrSplice(html: string, span: HtmlOpeningTagSpan, name: string, value: string | null): Splice | null {
  const a = span.attributes.find((x) => x.name.toLowerCase() === name);
  if (value === null) {
    if (!a) return null;
    let start = a.start;
    while (start > 0 && /\s/.test(html[start - 1])) start--;
    return { start, end: a.end, text: "" };
  }
  if (a && a.kind === "value") {
    if (decodeAuthoredAttribute(a.value) === value) return null;
    if (a.quote) return { start: a.valueStart, end: a.valueEnd, text: escapeAttr(value, a.quote) };
    return { start: a.valueStart, end: a.valueEnd, text: `"${escapeAttr(value, '"')}"` };
  }
  if (a) return { start: a.start, end: a.end, text: `${name}="${escapeAttr(value, '"')}"` };
  const at = span.attributes.length ? span.attributes[span.attributes.length - 1].end : span.start + 1 + span.name.length;
  return { start: at, end: at, text: ` ${name}="${escapeAttr(value, '"')}"` };
}

/** Writes `data-hf-id` on an element whose id was computed, so the id stays the same after the edit. */
function stampSplice(d: Loaded, el: Element, e: SequenceElement, span: HtmlOpeningTagSpan): Splice | null {
  if (e.idSource !== "computed") return null;
  return attrSplice(d.html, span, "data-hf-id", e.id);
}

/**
 * After an edit of crop variables: the element's inline style gets the mask
 * that reads them (and the variables at 0, for GSAP to animate from), once.
 */
function withCrop(html: string, id: string, values: SequenceValues): string {
  if (!Object.keys(values).some(isCropVar)) return html;
  const d = load(html);
  const { el, e, span } = element(d, id);
  const style = attr(el, "style") ?? "";
  const next = withCropStyle(style);
  if (next === style) return html;
  return finish(d, applySplices(html, [stampSplice(d, el, e, span), attrSplice(html, span, "style", next)].filter((x): x is Splice => !!x)));
}

/** Re-reads the result and checks the script still parses. */
function finish(before: Loaded, html: string): string {
  if (html === before.html) return html;
  const after = load(html);
  if (before.parsed && !after.parsed) throw new Error("internal: the edited script no longer parses");
  return html;
}

function withScript(d: Loaded, script: string, extra: (Splice | null)[] = []): string {
  if (!d.script) throw new SequenceEditError(t("hfEdit.noGsap"));
  const splices = extra.filter((s): s is Splice => !!s);
  splices.push({ start: d.script.start, end: d.script.end, text: script });
  return applySplices(d.html, splices);
}

function requireScript(d: Loaded): { script: string; parsed: ParsedGsapAcornForWrite } {
  if (!d.script) throw new SequenceEditError(t("hfEdit.noGsap"));
  if (!d.parsed || !d.parsed.hasTimeline) throw new SequenceEditError(t("hfEdit.noTimeline"));
  return { script: d.script.text, parsed: d.parsed };
}

function locate(d: Loaded, id: string) {
  const l = d.parsed?.located.find((x) => x.id === id);
  if (!l) throw new Error(`internal: tween ${id} not found`);
  return l;
}

/** Tweens of other targets must not move or change: an edit that would shift them is refused. */
function assertOthersUnchanged(before: Loaded, html: string, selectors: Set<string>): string {
  const after = load(html);
  const sig = (d: Loaded) =>
    (d.parsed?.located ?? [])
      .filter((l) => !selectors.has(l.animation.targetSelector))
      .map((l) => JSON.stringify([l.animation.targetSelector, l.animation.method, l.animation.resolvedStart, l.animation.duration, l.animation.properties, l.animation.keyframes]))
      .join("\n");
  if (sig(before) !== sig(after)) throw new SequenceEditError(t("hfEdit.wouldShift"));
  return html;
}

/** Style of an object literal in the script: "a: 1" or "a:1". */
function objectStyle(script: string, obj: AnyNode): { colon: string; comma: string } {
  const text = obj ? script.slice(obj.start, obj.end) : "";
  const colon = /:\s/.test(text) ? ": " : ":";
  return { colon, comma: /,\s/.test(text) ? ", " : /,/.test(text) ? "," : colon === ": " ? ", " : "," };
}
const propKey = (p: AnyNode): string | undefined => (p?.type === "Property" ? (p.key.type === "Identifier" ? p.key.name : typeof p.key.value === "string" ? p.key.value : undefined) : undefined);

/** Splices that set properties in an object literal (replace the value, or add the key before the closing brace). */
function objectSplices(script: string, obj: AnyNode, values: Record<string, number | string>): Splice[] {
  const out: Splice[] = [];
  const style = objectStyle(script, obj);
  const add: string[] = [];
  for (const [k, v] of Object.entries(values)) {
    const lit = typeof v === "number" ? fmt(v) : JSON.stringify(v);
    const p = obj.properties.find((x: AnyNode) => propKey(x) === k);
    if (p) {
      if (script.slice(p.value.start, p.value.end) !== lit) out.push({ start: p.value.start, end: p.value.end, text: lit });
    } else add.push(`${cssIdent.test(k) ? k : JSON.stringify(k)}${style.colon}${lit}`);
  }
  if (add.length) {
    const last = obj.properties[obj.properties.length - 1];
    if (last) out.push({ start: last.end, end: last.end, text: style.comma + add.join(style.comma) });
    else out.push({ start: obj.start + 1, end: obj.start + 1, text: add.join(style.comma) });
  }
  return out;
}

/** Splice that writes a tween's position argument (replacing it, or adding it after the last argument). */
function positionSplice(script: string, call: AnyNode, positionArg: AnyNode | undefined, value: number): Splice | null {
  const lit = fmt(value);
  if (positionArg) return script.slice(positionArg.start, positionArg.end) === lit ? null : { start: positionArg.start, end: positionArg.end, text: lit };
  const lastArg = call.arguments[call.arguments.length - 1];
  const sep = /,\s/.test(script.slice(call.start, call.end)) ? ", " : ",";
  return { start: lastArg.end, end: lastArg.end, text: sep + lit };
}

/** Splice that sets `duration` in a tween's vars. */
function durationSplices(script: string, vars: AnyNode, value: number): Splice[] {
  return objectSplices(script, vars, { duration: r3(value) });
}

/** Innermost statement list holding `pos`, and the statement of it that contains `pos`. */
function statementAt(ast: AnyNode, pos: number): { body: AnyNode[]; stmt: AnyNode } | null {
  let found: { body: AnyNode[]; stmt: AnyNode } | null = null;
  const visit = (node: AnyNode) => {
    if (!node || typeof node.type !== "string" || node.start > pos || node.end < pos) return;
    const body = node.type === "Program" || node.type === "BlockStatement" ? node.body : null;
    if (body) {
      const stmt = body.find((s: AnyNode) => s.start <= pos && pos <= s.end);
      if (stmt) found = { body, stmt };
    }
    for (const key of Object.keys(node)) {
      if (key === "loc") continue;
      const v = node[key];
      if (Array.isArray(v)) for (const c of v) visit(c);
      else if (v && typeof v === "object" && typeof v.type === "string") visit(v);
    }
  };
  visit(ast);
  return found;
}

const lineIndent = (text: string, pos: number): string => {
  const ls = text.lastIndexOf("\n", pos - 1) + 1;
  return /^[ \t]*/.exec(text.slice(ls))![0];
};
const startsLine = (text: string, pos: number) => /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", pos - 1) + 1, pos));

function valuesCode(values: Record<string, number | string>, colon: string, comma: string): string {
  return Object.entries(values)
    .map(([k, v]) => `${cssIdent.test(k) ? k : JSON.stringify(k)}${colon}${typeof v === "number" ? fmt(v) : JSON.stringify(v)}`)
    .join(comma);
}

/** Inserts a new statement in the timeline's block: base sets before the timeline is created, tweens after the last one. */
function insertStatement(script: string, parsed: ParsedGsapAcornForWrite, code: (style: { colon: string; comma: string }) => string, where: "base" | "tween"): string {
  const decl = parsed.timelineDeclaration;
  const ctx = decl ? statementAt(parsed.ast, decl.start) : null;
  if (!ctx) throw new SequenceEditError(t("hfEdit.noCreate"));
  const firstVars = parsed.located.find((l) => l.call.varsArg?.type === "ObjectExpression")?.call.varsArg;
  const style = firstVars ? objectStyle(script, firstVars) : { colon: ": ", comma: ", " };
  const stmt = code(style);
  if (where === "base") {
    const at = ctx.stmt.start;
    return startsLine(script, at) ? script.slice(0, at) + stmt + "\n" + lineIndent(script, at) + script.slice(at) : script.slice(0, at) + stmt + script.slice(at);
  }
  let after = ctx.stmt;
  for (const l of parsed.located) {
    if (l.animation.global) continue;
    const s = ctx.body.find((x: AnyNode) => x.start <= l.call.node.start && l.call.node.end <= x.end);
    if (s && s.end > after.end) after = s;
  }
  const at = after.end;
  const rest = script.slice(at);
  if (/^[ \t]*(\r?\n|$)/.test(rest)) return script.slice(0, at) + "\n" + lineIndent(script, after.start) + stmt + rest;
  return script.slice(0, at) + stmt + rest;
}

function tweenCode(tl: string, selector: string, method: string, vars: Record<string, number | string>, position: number | null, style: { colon: string; comma: string }): string {
  const sp = style.comma === ", " ? " " : "";
  const pos = position === null ? "" : `${style.comma}${fmt(position)}`;
  return `${tl}.${method}(${JSON.stringify(selector)}${style.comma}{${sp}${valuesCode(vars, style.colon, style.comma)}${sp}}${pos});`;
}

function keyframesCode(keyframes: { pct: number; values: Record<string, number | string> }[], style: { colon: string; comma: string }): string {
  const sp = style.comma === ", " ? " " : "";
  const keys = keyframes.map((k) => `"${fmt(k.pct)}%"${style.colon}{${sp}${valuesCode(k.values, style.colon, style.comma)}${sp}}`);
  return `{${sp}${[...keys, `easeEach${style.colon}"none"`].join(style.comma)}${sp}}`;
}

/** Element value of a property with no tween: its base set, or the GSAP default; width/height from inline style or CSS. */
function baseValue(d: Loaded, e: SequenceElement, el: Element, prop: string): number {
  const b = e.base[prop];
  if (typeof b === "number") return b;
  if (prop in DEFAULTS) {
    if (prop === "opacity") {
      const m = /(?:^|;)\s*opacity\s*:\s*([\d.]+)/.exec(attr(el, "style") ?? "");
      if (m) return Number(m[1]);
    }
    if (isCropVar(prop)) return cropVarIn(attr(el, "style") ?? "", prop) ?? 0;
    return DEFAULTS[prop];
  }
  if (prop === "width" || prop === "height") {
    const inline = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*(-?[\\d.]+)px`).exec(attr(el, "style") ?? "");
    if (inline) return Number(inline[1]);
    const id = attr(el, "id");
    if (id) {
      for (const style of Array.from(d.doc.querySelectorAll("style"))) {
        for (const m of (style.textContent ?? "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
          if (!m[1].split(",").some((s) => s.trim() === `#${id}`)) continue;
          const v = new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*(-?[\\d.]+)px`).exec(m[2]);
          if (v) return Number(v[1]);
        }
      }
    }
  }
  throw new SequenceEditError(t("hfEdit.noCurrent", { prop: prop, id: e.id }));
}

function checkValues(values: SequenceValues): [SequenceProp, number][] {
  const out: [SequenceProp, number][] = [];
  for (const [k, v] of Object.entries(values)) {
    if (!(SEQUENCE_PROPS as readonly string[]).includes(k)) throw new SequenceEditError(t("hfEdit.notEditable", { prop: k, props: SEQUENCE_PROPS.join(", ") }));
    if (typeof v !== "number" || !Number.isFinite(v)) throw new SequenceEditError(t("hfEdit.badValue", { prop: k }));
    if (k === "opacity" && (v < 0 || v > 1)) throw new SequenceEditError(t("hfEdit.opacityRange"));
    if ((k === "width" || k === "height") && v < 0) throw new SequenceEditError(t("hfEdit.negative", { prop: k }));
    if (isCropVar(k) && (v < 0 || v > CROP_MAX[k])) throw new SequenceEditError(t("hfEdit.cropRange", { prop: k, max: CROP_MAX[k] }));
    out.push([k as SequenceProp, v]);
  }
  if (!out.length) throw new SequenceEditError(t("hfEdit.nothing"));
  return out;
}
function checkTime(tt10: number, label = "tempo"): void {
  if (typeof tt10 !== "number" || !Number.isFinite(tt10) || tt10 < 0) throw new SequenceEditError(t("hfEdit.invalid", { label: label, value: tt10 }));
}

/** Tweens whose target the parser could not resolve may animate any element: their properties are off limits. */
function assertNoUnresolved(d: Loaded, prop: string): void {
  const tt11 = d.model.otherTweens.find((x) => x.selector !== "dwell/hold" && x.props.includes(prop));
  if (tt11) throw new SequenceEditError(t("hfEdit.targetComputedProp", { prop: prop, reason: tt11.reason ?? "somente leitura" }).replace(/\s+/g, " "));
}

/** Timeline tweens of an element that animate `prop` (base sets and dissolves aside). */
function tweensOn(e: SequenceElement, prop: string): SequenceTween[] {
  const related = prop === "scale" ? ["scale", "scaleX", "scaleY"] : [prop];
  return e.tweens.filter((tt12) => !tt12.global && !tt12.dissolve && tt12.props.some((p) => related.includes(p)));
}
function requireEditable(e: SequenceElement, list: SequenceTween[], prop: string): void {
  const ro = list.find((tt13) => !tt13.editable);
  if (ro) throw new SequenceEditError(t("hfEdit.animReadOnly", { prop: prop, id: e.id, reason: ro.reason ?? "" }).replace(/\s+/g, " ").trim());
  if (prop === "scale" && list.some((tt14) => !tt14.props.includes("scale"))) throw new SequenceEditError(t("hfEdit.scaleXY", { id: e.id }));
  const kf = list.find((tt15) => tt15.format === "object-array" || tt15.format === "simple-array");
  if (kf) throw new SequenceEditError(t("hfEdit.kfList", { prop: prop }));
}

// --- timing, track, media ---------------------------------------------------

export function setElementTiming(html: string, id: string, tt16: { start?: number; duration?: number }): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  if (tt16.start === undefined && tt16.duration === undefined) throw new SequenceEditError(t("hfEdit.startOrDuration"));
  if (tt16.start !== undefined) checkTime(tt16.start, t("hfEdit.start"));
  if (tt16.duration !== undefined && !(Number.isFinite(tt16.duration) && tt16.duration > 0)) throw new SequenceEditError(t("hfEdit.durationPositive"));
  const start = tt16.start ?? e.start;
  const duration = tt16.duration ?? e.duration;
  if (duration === null) throw new SequenceEditError(t("hfEdit.noDuration", { id: id }));
  const splices: (Splice | null)[] = [stampSplice(d, el, e, span)];
  if (tt16.start !== undefined) splices.push(attrSplice(html, span, "data-start", fmt(start)));
  splices.push(attrSplice(html, span, "data-duration", fmt(duration)));
  splices.push(attrSplice(html, span, "data-end", null));
  const delta = start - e.start;
  const fixed = e.tweens.find((x) => !x.editable && !x.global);
  if (fixed && Math.abs(delta) > EPS)
    throw new SequenceEditError(t("hfEdit.moveReadOnly", { id: id, reason: fixed.reason ?? "" }).replace(/\s+/g, " "));
  const oldEnd = e.duration === null ? null : e.start + e.duration;
  const newEnd = start + duration;
  // The element's tweens (and its descendants') move with it; the dissolve out follows the end.
  const scriptSplices: Splice[] = [];
  const touched = new Set<string>();
  if (d.parsed && d.script) {
    const script = d.script.text;
    const inside = (x: Element) => x === el || el.contains(x);
    for (const l of d.parsed.located) {
      const a = l.animation;
      if (a.global) continue;
      let targets: Element[];
      try {
        targets = Array.from(d.doc.querySelectorAll(a.targetSelector));
      } catch {
        targets = [];
      }
      if (!targets.length || !targets.every(inside)) continue;
      const tw = e.tweens.find((x) => x.id === l.id) ?? toTween(a, l.call.node, loopRanges(d.parsed.ast), [], 30);
      let to: number | null = null;
      if (Math.abs(delta) > EPS) to = (tw.start ?? 0) + delta;
      if (tw.dissolve === "out" && oldEnd !== null && Math.abs(newEnd - oldEnd) > EPS) to = newEnd - (tw.duration ?? 0);
      if (to === null) continue;
      if (!tw.editable) throw new SequenceEditError(t("hfEdit.moveReadOnly", { id: id, reason: tw.reason ?? "" }));
      if (to < -EPS) throw new SequenceEditError(t("hfEdit.beforeStart"));
      const s = positionSplice(script, l.call.node, l.call.positionArg, Math.max(0, to));
      if (s) scriptSplices.push(s);
      touched.add(a.targetSelector);
    }
  }
  let out = scriptSplices.length ? withScript(d, applySplices(d.script!.text, scriptSplices), splices) : applySplices(html, splices.filter((s): s is Splice => !!s));
  if (touched.size) out = assertOthersUnchanged(d, out, touched);
  return finish(d, out);
}

export function setElementTrack(html: string, id: string, track: number): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  if (!Number.isInteger(track) || track < 0) throw new SequenceEditError(t("hfEdit.layerInt"));
  const splices = [stampSplice(d, el, e, span), attrSplice(html, span, "data-track-index", String(track)), attrSplice(html, span, "data-layer", null)];
  return finish(d, applySplices(html, splices.filter((s): s is Splice => !!s)));
}

export function setMediaProps(html: string, id: string, m: { mediaStart?: number | null; volume?: number | null; fadeIn?: number | null; fadeOut?: number | null }): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  const media = e.kind === "audio" || e.kind === "video";
  if (!media && !(e.kind === "composition" && m.volume === undefined && m.fadeIn === undefined && m.fadeOut === undefined))
    throw new SequenceEditError(t("hfEdit.notAv", { id: id }));
  const splices: (Splice | null)[] = [stampSplice(d, el, e, span)];
  const nonNeg = (v: number | null | undefined, label: string) => {
    if (v !== null && v !== undefined && !(Number.isFinite(v) && v >= 0)) throw new SequenceEditError(t("hfEdit.invalid2", { label: label, value: v }));
  };
  if (m.mediaStart !== undefined) {
    nonNeg(m.mediaStart, t("hfEdit.mediaStart"));
    const name = el.hasAttribute("data-playback-start") ? "data-playback-start" : el.hasAttribute("data-media-start") ? "data-media-start" : media ? "data-media-start" : "data-playback-start";
    splices.push(attrSplice(html, span, name, m.mediaStart === null ? null : fmt(m.mediaStart)));
  }
  if (m.volume !== undefined) {
    nonNeg(m.volume, "volume");
    if (m.volume !== null && m.volume > 3.99) throw new SequenceEditError(t("hfEdit.volumeMax"));
    if (e.tweens.some((tt17) => tt17.props.includes("volume"))) throw new SequenceEditError(t("hfEdit.volumeAnimated", { id: id }));
    splices.push(attrSplice(html, span, "data-volume", m.volume === null ? null : String(Math.round(m.volume * 1e6) / 1e6)));
  }
  for (const [key, name] of [["fadeIn", "data-fade-in"], ["fadeOut", "data-fade-out"]] as const) {
    const v = m[key];
    if (v === undefined) continue;
    nonNeg(v, key === "fadeIn" ? t("hfEdit.fadeIn") : t("hfEdit.fadeOut"));
    splices.push(attrSplice(html, span, name, v === null || v === 0 ? null : String(Math.round(v * 100) / 100)));
  }
  return finish(d, applySplices(html, splices.filter((s): s is Splice => !!s)));
}

// --- text and variables -----------------------------------------------------

export function setText(html: string, id: string, text: string): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  const range = textRange(d, el, e, span);
  const splices = [stampSplice(d, el, e, span), { ...range, text: escapeText(text) }];
  return finish(d, applySplices(html, splices.filter((s): s is Splice => !!s)));
}

const TEXT_TAGS = ["div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "b", "i", "small", "label", "li", "a"];

/** Source range of the text inside an element that holds only text (throws otherwise). */
function textRange(d: Loaded, el: Element, e: SequenceElement, span: HtmlOpeningTagSpan): { start: number; end: number } {
  const id = e.id;
  if (e.text === undefined && (el.children.length || !TEXT_TAGS.includes(e.tag)))
    throw new SequenceEditError(t("hfEdit.textComplex", { id: id }));
  const close = d.html.slice(span.end).search(new RegExp(`</${span.name}\\s*>`, "i"));
  if (close < 0) throw new SequenceEditError(t("hfEdit.noEnd", { id: id }));
  const inner = d.html.slice(span.end, span.end + close);
  if (inner.includes("<")) throw new SequenceEditError(t("hfEdit.textComplex2", { id: id }));
  return { start: span.end, end: span.end + close };
}

/** The declaration list as written (throws when it cannot be edited). */
function declarationList(d: Loaded): { span: HtmlOpeningTagSpan; attr?: HtmlOpeningTagSpan["attributes"][number]; list: AnyNode[] } {
  const span = d.spans.get(d.declarer);
  if (!span) throw new SequenceEditError(t("hfEdit.noRoot"));
  const a = span.attributes.find((x) => x.name.toLowerCase() === "data-composition-variables");
  if (!a || a.kind !== "value") return { span, attr: a, list: [] };
  let list: AnyNode;
  try {
    list = JSON.parse(decodeAuthoredAttribute(a.value));
  } catch {
    throw new SequenceEditError(t("hfEdit.varsJson"));
  }
  if (!Array.isArray(list)) throw new SequenceEditError(t("hfEdit.varsList"));
  return { span, attr: a, list };
}

/** Splice that adds one declaration (appended to the list as written when it can, else the list rewritten). */
function addDeclarationSplice(d: Loaded, decl: Record<string, unknown>): Splice | null {
  const { span, attr: a, list } = declarationList(d);
  const lit = JSON.stringify(decl);
  if (!a) {
    const at = span.attributes.length ? span.attributes[span.attributes.length - 1].end : span.start + 1 + span.name.length;
    return { start: at, end: at, text: ` data-composition-variables='${escapeAttr(JSON.stringify([decl]), "'")}'` };
  }
  if (a.kind === "value" && a.quote && decodeAuthoredAttribute(a.value) === a.value && !lit.includes(a.quote) && !/[&<]/.test(lit)) {
    const close = a.value.lastIndexOf("]");
    if (close >= 0) {
      const before = a.value.slice(0, close).replace(/\s+$/, "");
      return { start: a.valueStart + before.length, end: a.valueStart + before.length, text: (before.endsWith("[") ? "" : ",") + lit };
    }
  }
  return attrSplice(d.html, span, "data-composition-variables", JSON.stringify([...list, decl]));
}

/** A label for a variable named in code (`titulo_principal` → "Titulo principal"). */
function labelFor(id: string): string {
  const s = id.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : id;
}

/**
 * Binds the text of an element to the variable `varId` (`data-var-text`). A
 * new variable is declared as a string whose default is the text the element
 * shows (or its label/name when it is empty); the element keeps a real
 * fallback text. An existing declaration is reused as it is.
 */
export function bindTextVariable(html: string, id: string, varId: string, o: { label?: string } = {}): string {
  if (!VARIABLE_ID.test(varId)) throw new SequenceEditError(t("hfEdit.badVarName", { varId: varId }));
  const d = load(html);
  const { el, e, span } = element(d, id);
  const range = textRange(d, el, e, span);
  if (e.variable === varId) return html;
  const existing = d.model.variables.find((v) => v.id === varId);
  if (existing && existing.type !== "string") throw new SequenceEditError(t("hfEdit.varNotText", { varId: varId, type: existing.type }));
  const shown = (e.text ?? "").trim();
  const splices: (Splice | null)[] = [stampSplice(d, el, e, span), attrSplice(html, span, "data-var-text", varId)];
  if (!existing) {
    const label = o.label?.trim() || labelFor(varId);
    const def = shown || label;
    splices.push(addDeclarationSplice(d, { id: varId, type: "string", label, default: def }));
    if (!shown) splices.push({ ...range, text: escapeText(def) });
  } else if (!shown && typeof existing.default === "string") splices.push({ ...range, text: escapeText(existing.default) });
  return finish(d, applySplices(html, splices.filter((s): s is Splice => !!s)));
}

/**
 * Back to static text: removes `data-var-text`, writes the variable's default
 * as the element's text (what it showed), and removes the declaration when no
 * other element, CSS `var(--id)` or script refers to it.
 */
export function unbindTextVariable(html: string, id: string): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  const varId = e.variable;
  if (!varId) throw new SequenceEditError(t("hfEdit.notVar", { id: id }));
  const decl = d.model.variables.find((v) => v.id === varId);
  const splices: (Splice | null)[] = [stampSplice(d, el, e, span), attrSplice(html, span, "data-var-text", null)];
  if (decl && (typeof decl.default === "string" || typeof decl.default === "number") && String(decl.default) !== e.text) {
    splices.push({ ...textRange(d, el, e, span), text: escapeText(String(decl.default)) });
  }
  const others = Array.from(d.doc.querySelectorAll("[data-var-text], [data-var-src]")).some(
    (x) => x !== el && (attr(x, "data-var-text")?.trim() === varId || attr(x, "data-var-src")?.trim() === varId),
  );
  const word = new RegExp(`(^|[^\\w-])${varId.replace(/[-]/g, "\\-")}([^\\w-]|$)`);
  const inCss = html.includes(`--${varId}`);
  const inScript = /getVariables|__hfVariables/.test(html) && Array.from(d.doc.querySelectorAll("script")).some((s) => word.test(s.textContent ?? ""));
  if (decl && !others && !inCss && !inScript) {
    const { span: ds, list } = declarationList(d);
    const rest = list.filter((x: AnyNode) => !(x && x.id === varId));
    splices.push(attrSplice(html, ds, "data-composition-variables", rest.length ? JSON.stringify(rest) : null));
  }
  return finish(d, applySplices(html, splices.filter((s): s is Splice => !!s)));
}

/** Sets the default value of a declared variable (`data-composition-variables` on the root). */
export function setVariableDefault(html: string, varId: string, value: unknown): string {
  const d = load(html);
  const v = d.model.variables.find((x) => x.id === varId);
  if (!v) throw new SequenceEditError(t("hfEdit.varUndeclared", { varId: varId }));
  const typeOk =
    v.type === "number" ? typeof value === "number" && Number.isFinite(value) : v.type === "boolean" ? typeof value === "boolean" : v.type === "string" || v.type === "color" || v.type === "enum" ? typeof value === "string" : true;
  if (!typeOk) throw new SequenceEditError(t("hfEdit.varBadValue", { varId: varId, type: v.type }));
  const span = d.spans.get(d.declarer);
  const a = span?.attributes
.find((x) => x.name.toLowerCase() === "data-composition-variables");
  if (!span || !a || a.kind !== "value") throw new SequenceEditError(t("hfEdit.varsNotLocated"));
  const decoded = decodeAuthoredAttribute(a.value);
  let list: AnyNode;
  try {
    list = JSON.parse(decoded);
  } catch {
    throw new SequenceEditError(t("hfEdit.varsJson"));
  }
  const lit = JSON.stringify(value);
  // Without entities in the source, splice only the value inside the attribute.
  if (decoded === a.value) {
    const spot = jsonValueRange(decoded, varId);
    if (spot && !lit.includes(a.quote || '"')) {
      return finish(d, applySplices(html, [{ start: a.valueStart + spot.start, end: a.valueStart + spot.end, text: lit }]));
    }
  }
  for (const item of list) if (item && item.id === varId) item.default = value;
  const s = attrSplice(html, span, "data-composition-variables", JSON.stringify(list));
  return finish(d, s ? applySplices(html, [s]) : html);
}

/** Range of the `default` value of the variable `id` in a JSON array text (or null). */
function jsonValueRange(json: string, id: string): { start: number; end: number } | null {
  // Small JSON scanner: finds each top-level object, its "id" and "default" value ranges.
  let i = 0;
  const ws = () => {
    while (i < json.length && /\s/.test(json[i])) i++;
  };
  const value = (): { start: number; end: number; parsed: unknown } => {
    ws();
    const start = i;
    const c = json[i];
    if (c === '"') {
      i++;
      while (i < json.length && json[i] !== '"') i += json[i] === "\\" ? 2 : 1;
      i++;
    } else if (c === "{" || c === "[") {
      let depth = 0;
      do {
        const ch = json[i];
        if (ch === '"') {
          i++;
          while (i < json.length && json[i] !== '"') i += json[i] === "\\" ? 2 : 1;
        } else if (ch === "{" || ch === "[") depth++;
        else if (ch === "}" || ch === "]") depth--;
        i++;
      } while (depth > 0 && i < json.length);
    } else while (i < json.length && !/[,}\]\s]/.test(json[i])) i++;
    return { start, end: i, parsed: JSON.parse(json.slice(start, i)) };
  };
  ws();
  if (json[i] !== "[") return null;
  i++;
  while (i < json.length) {
    ws();
    if (json[i] === "]") return null;
    if (json[i] !== "{") return null;
    i++;
    let idValue: unknown;
    let def: { start: number; end: number } | null = null;
    for (;;) {
      ws();
      if (json[i] === "}") {
        i++;
        break;
      }
      const key = value();
      ws();
      i++; // :
      const val = value();
      if (key.parsed === "id") idValue = val.parsed;
      if (key.parsed === "default") def = { start: val.start, end: val.end };
      ws();
      if (json[i] === ",") i++;
    }
    if (idValue === id) return def;
    ws();
    if (json[i] === ",") i++;
  }
  return null;
}

// --- base values ------------------------------------------------------------

export function setBaseValues(html: string, id: string, values: SequenceValues): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  const entries = checkValues(values);
  for (const [p] of entries) {
    assertNoUnresolved(d, p);
    const list = tweensOn(e, p);
    if (list.length) throw new SequenceEditError(t("hfEdit.animatedProp", { p: p, id: id }));
  }
  return finish(d, writeBase(d, el, e, span, Object.fromEntries(entries)));
}

function writeBase(d: Loaded, el: Element, e: SequenceElement, span: HtmlOpeningTagSpan, values: Record<string, number>): string {
  const { script, parsed } = requireScript(d);
  const stamp = stampSplice(d, el, e, span);
  const sets = e.tweens.filter((tt18) => tt18.global && tt18.targets.length === 1);
  const ro = sets.find((tt19) => !tt19.editable && Object.keys(values).some((k) => tt19.props.includes(k)));
  if (ro) throw new SequenceEditError(t("hfEdit.baseComputed", { id: e.id, reason: ro.reason ?? "" }));
  const target = [...sets].reverse().find((tt20) => tt20.editable);
  if (target) {
    const l = locate(d, target.id);
    return withScript(d, applySplices(script, objectSplices(script, l.call.varsArg, values)), [stamp]);
  }
  const next = insertStatement(script, parsed, (style) => `gsap.set(${JSON.stringify(e.selector)}${style.comma}{${style.comma === ", " ? " " : ""}${valuesCode(values, style.colon, style.comma)}${style.comma === ", " ? " " : ""}});`, "base");
  return withScript(d, next, [stamp]);
}

// --- keyframes ----------------------------------------------------------------

/** Inspector rule: animated properties get a keyframe at `time`; the others change the base value. */
export function setProps(html: string, id: string, time: number, values: SequenceValues): string {
  checkTime(time);
  const d = load(html);
  const { e } = element(d, id);
  const entries = checkValues(values);
  const animated = entries.filter(([p]) => tweensOn(e, p).length);
  const still = entries.filter(([p]) => !tweensOn(e, p).length);
  let out = html;
  if (still.length) out = setBaseValues(out, id, Object.fromEntries(still));
  if (animated.length) out = setKeyframe(out, id, time, Object.fromEntries(animated));
  return out;
}

/** Adds or updates a keyframe at `time` (composition seconds) for these properties. */
export function setKeyframe(html: string, id: string, time: number, values: SequenceValues): string {
  checkTime(time);
  let out = html;
  let pending = checkValues(values);
  // One tween at a time: each step re-reads the result (tween ids change when tweens move).
  for (let guard = 0; pending.length && guard < 20; guard++) {
    const d = load(out);
    const { el, e, span } = element(d, id);
    const pick = (p: SequenceProp): SequenceTween | null => {
      assertNoUnresolved(d, p);
      const list = tweensOn(e, p);
      requireEditable(e, list, p);
      if (!list.length) return null;
      if (list.length === 1) return list[0];
      const inside = list.filter((tt21) => tt21.start !== null && tt21.duration !== null && tt21.start - EPS <= time && time <= tt21.start + tt21.duration + EPS);
      if (inside.length === 1) return inside[0];
      throw new SequenceEditError(t("hfEdit.manyAnims", { id: id, p: p }));
    };
    const first = pick(pending[0][0]);
    const group = pending.filter(([p]) => pick(p)?.id === first?.id);
    pending = pending.filter((x) => !group.includes(x));
    const vals = Object.fromEntries(group) as Record<string, number>;
    const selectors = new Set([e.selector, ...(first ? [first.selector] : [])]);
    let next: string;
    if (!first) next = addSetKeyframe(d, el, e, span, time, vals);
    else next = keyframeOnTween(d, el, e, first, time, vals);
    out = finish(d, assertOthersUnchanged(d, next, selectors));
    // A resize/convert step may need another pass for the same values.
    if (first && !hasKeyframeAt(load(out), id, time, vals)) pending = [...group, ...pending];
  }
  if (pending.length) throw new Error("internal: keyframe edit did not converge");
  return out;
}

function hasKeyframeAt(d: Loaded, id: string, time: number, vals: Record<string, number>): boolean {
  const e = d.info.get(id);
  if (!e) return false;
  return Object.entries(vals).every(([p, v]) => tweensOn(e, p).some((tt22) => tt22.keyframes.some((k) => Math.abs(k.time - time) < EPS && Math.abs(Number(k.values[p]) - r3(v)) < EPS)));
}

function addSetKeyframe(d: Loaded, el: Element, e: SequenceElement, span: HtmlOpeningTagSpan, time: number, vals: Record<string, number>): string {
  const { script, parsed } = requireScript(d);
  const next = insertStatement(script, parsed, (style) => tweenCode(parsed.timelineVar, e.selector, "set", vals, time, style), "tween");
  return withScript(d, next, [stampSplice(d, el, e, span)]);
}

/** Start/end values of a flat tween (the implicit side is the element's base value). */
function flatEnds(d: Loaded, e: SequenceElement, el: Element, tt23: SequenceTween): { S: Record<string, number | string>; E: Record<string, number | string> } {
  const props = tt23.props;
  const pick = (src: Record<string, number | string> | undefined) => Object.fromEntries(props.filter((p) => src && p in src).map((p) => [p, src![p]]));
  const base = () => Object.fromEntries(props.map((p) => [p, baseValue(d, e, el, p)]));
  if (tt23.method === "to") return { S: { ...base() }, E: { ...base(), ...pick(tt23.properties) } };
  if (tt23.method === "from") return { S: { ...base(), ...pick(tt23.properties) }, E: base() };
  if (tt23.method === "fromTo") return { S: { ...base(), ...pick(tt23.fromProperties) }, E: { ...base(), ...pick(tt23.properties) } };
  return { S: pick(tt23.properties), E: pick(tt23.properties) };
}

function keyframeOnTween(d: Loaded, el: Element, e: SequenceElement, tt24: SequenceTween, time: number, vals: Record<string, number>): string {
  const { script, parsed } = requireScript(d);
  const l = locate(d, tt24.id);
  const start = tt24.start!;
  const dur = tt24.duration!;
  const unknown = tt24.props.filter((p) => !KEYFRAME_PROPS.has(p));
  if (tt24.format === "flat" && tt24.method === "set") {
    if (Math.abs(time - start) < EPS) return withScript(d, applySplices(script, objectSplices(script, l.call.varsArg, vals)));
    if (unknown.length) throw new SequenceEditError(t("hfEdit.tweenProps", { id: e.id, props: unknown.join(", ") }));
    // A lone keyframe becomes a keyframed tween between the two times.
    const props = [...new Set([...tt24.props, ...Object.keys(vals)])];
    const at = (src: Record<string, number | string>, fill: (p: string) => number | string) => Object.fromEntries(props.map((p) => [p, p in src ? src[p] : fill(p)]));
    const setVals = at(tt24.properties, (p) => baseValue(d, e, el, p));
    const newVals = at(vals, (p) => setVals[p]);
    const [s, en, a, b] = time < start ? [time, start, newVals, setVals] : [start, time, setVals, newVals];
    const style = objectStyle(script, l.call.varsArg);
    const target = script.slice(l.call.node.arguments[0].start, l.call.node.arguments[0].end);
    const callee = script.slice(l.call.node.callee.object.start, l.call.node.callee.object.end);
    const code = `${callee}.to(${target}${style.comma}{${style.comma === ", " ? " " : ""}keyframes${style.colon}${keyframesCode(
      [
        { pct: 0, values: a },
        { pct: 100, values: b },
      ],
      style,
    )}${style.comma}duration${style.colon}${fmt(en - s)}${style.comma}ease${style.colon}"none"${style.comma === ", " ? " " : ""}}${style.comma}${fmt(s)})`;
    return withScript(d, applySplices(script, [{ start: l.call.node.start, end: l.call.node.end, text: code }]));
  }
  if (tt24.format === "flat") {
    if (unknown.length) throw new SequenceEditError(t("hfEdit.tweenPropsKf", { id: e.id, props: unknown.join(", ") }));
    const { S, E } = flatEnds(d, e, el, tt24);
    const next = replaceTweenWithKeyframesInScript(script, tt24.id, {
      targetSelector: tt24.selector,
      position: start,
      duration: dur,
      keyframes: [
        { percentage: 0, properties: S },
        // The converted segment keeps the tween's curve (GSAP's default ease when none is written).
        { percentage: 100, properties: E, ease: tt24.ease ?? "power1.out" },
      ],
      ease: "none",
      easeEach: "none",
    });
    if (!next || next === script) throw new SequenceEditError(t("hfEdit.cantConvert", { id: e.id }));
    return withScript(d, next); // the next pass adds the keyframe
  }
  // Percentage keyframes.
  if (time < start - EPS || time > start + dur + EPS) {
    const ns = Math.min(start, time);
    const ne = Math.max(start + dur, time);
    const remap = tt24.keyframes.map((k) => ({ from: r3(((k.time - start) / dur) * 100), to: r3(((k.time - ns) / (ne - ns)) * 100) }));
    const pcts = (parsedKeyframePercents(d, tt24.id) ?? remap.map((r) => r.from)).map((p, i) => ({ from: p, to: remap[i].to }));
    const next = resizeKeyframedTweenInScript(script, tt24.id, r3(ns), r3(ne - ns), pcts);
    if (next === script) throw new SequenceEditError(t("hfEdit.cantExtend", { id: e.id }));
    return withScript(d, next);
  }
  const pct = r3(((time - start) / dur) * 100);
  const existing = (parsedKeyframePercents(d, tt24.id) ?? []).find((p) => Math.abs(start + (p / 100) * dur - time) < EPS);
  const next = existing !== undefined ? updateKeyframeInScript(script, tt24.id, existing, vals) : addKeyframeToScript(script, tt24.id, Math.max(0, Math.min(100, pct)), vals);
  if (next === script && existing !== undefined) return d.html; // already these values
  if (next === script) throw new SequenceEditError(t("hfEdit.cantWriteKf", { id: e.id }));
  void parsed;
  return withScript(d, next);
}

function parsedKeyframePercents(d: Loaded, id: string): number[] | null {
  const l = d.parsed?.located.find((x) => x.id === id);
  return l?.animation.keyframes?.keyframes.map((k) => k.percentage) ?? null;
}

/** Tween of the element with a keyframe at `time` (restricted to `props` when given). */
function tweenWithKeyframe(e: SequenceElement, time: number, props?: SequenceProp[]): SequenceTween {
  const list = e.tweens.filter(
    (tt25) => !tt25.global && !tt25.dissolve && tt25.keyframes.some((k) => Math.abs(k.time - time) < EPS) && (!props?.length || props.some((p) => tweensOn(e, p).includes(tt25))),
  );
  if (!list.length) throw new SequenceEditError(t("hfEdit.noKfAt", { time: fmt(time), id: e.id }));
  if (list.length > 1) throw new SequenceEditError(t("hfEdit.manyKfAt", { time: fmt(time) }));
  const tt26 = list[0];
  if (!tt26.editable) throw new SequenceEditError(t("hfEdit.kfReadOnly", { reason: tt26.reason ?? "" }));
  if (tt26.format !== "flat" && tt26.format !== "percentage") throw new SequenceEditError(t("hfEdit.kfList2"));
  return tt26;
}

export function removeKeyframe(html: string, id: string, time: number, props?: SequenceProp[]): string {
  checkTime(time);
  const d = load(html);
  const { el, e } = element(d, id);
  const tt27 = tweenWithKeyframe(e, time, props);
  const { script } = requireScript(d);
  const l = locate(d, tt27.id);
  let next: string;
  if (tt27.format === "flat") {
    if (tt27.method === "set") next = removeAnimationFromScript(script, tt27.id);
    else {
      const { S, E } = flatEnds(d, e, el, tt27);
      const removingStart = Math.abs(time - tt27.start!) < EPS;
      const keep = removingStart ? E : S;
      const keepTime = removingStart ? tt27.start! + tt27.duration! : tt27.start!;
      const isBase = Object.entries(keep).every(([p, v]) => {
        try {
          return v === baseValue(d, e, el, p);
        } catch {
          return false;
        }
      });
      if (isBase) next = removeAnimationFromScript(script, tt27.id);
      else {
        const style = objectStyle(script, l.call.varsArg);
        const target = script.slice(l.call.node.arguments[0].start, l.call.node.arguments[0].end);
        const callee = script.slice(l.call.node.callee.object.start, l.call.node.callee.object.end);
        const sp = style.comma === ", " ? " " : "";
        next = applySplices(script, [{ start: l.call.node.start, end: l.call.node.end, text: `${callee}.set(${target}${style.comma}{${sp}${valuesCode(keep, style.colon, style.comma)}${sp}}${style.comma}${fmt(keepTime)})` }]);
      }
    }
  } else {
    const pcts = parsedKeyframePercents(d, tt27.id) ?? [];
    const start = tt27.start!;
    const dur = tt27.duration!;
    const idx = tt27.keyframes.findIndex((k) => Math.abs(k.time - time) < EPS);
    const rest = tt27.keyframes.filter((_, i) => i !== idx);
    if (rest.length === 0) next = removeAnimationFromScript(script, tt27.id);
    else if (rest.length === 1) {
      const style = objectStyle(script, l.call.varsArg);
      const target = script.slice(l.call.node.arguments[0].start, l.call.node.arguments[0].end);
      const callee = script.slice(l.call.node.callee.object.start, l.call.node.callee.object.end);
      const sp = style.comma === ", " ? " " : "";
      next = applySplices(script, [{ start: l.call.node.start, end: l.call.node.end, text: `${callee}.set(${target}${style.comma}{${sp}${valuesCode(rest[0].values, style.colon, style.comma)}${sp}}${style.comma}${fmt(rest[0].time)})` }]);
    } else {
      next = removeKeyframeFromScript(script, tt27.id, pcts[idx]);
      // Removing an end keyframe shrinks the tween to the remaining ones.
      const ns = rest[0].time;
      const ne = rest[rest.length - 1].time;
      if (next !== script && (Math.abs(ns - start) > EPS || Math.abs(ne - (start + dur)) > EPS)) {
        const reparsed = parseGsapScriptAcornForWrite(next);
        const nl = reparsed?.located.find((x) => x.call.node.start === l.call.node.start);
        const npcts = nl?.animation.keyframes?.keyframes.map((k) => k.percentage) ?? [];
        if (nl && npcts.length === rest.length) {
          const remap = npcts.map((p, i) => ({ from: p, to: r3(((rest[i].time - ns) / (ne - ns)) * 100) }));
          const resized = resizeKeyframedTweenInScript(next, nl.id, r3(ns), r3(ne - ns), remap);
          if (resized !== next) next = resized;
        }
      }
    }
  }
  if (next === script) throw new SequenceEditError(t("hfEdit.cantRemoveKf", { id: id }));
  return finish(d, assertOthersUnchanged(d, withScript(d, next), new Set([tt27.selector])));
}

export function moveKeyframe(html: string, id: string, from: number, to: number, props?: SequenceProp[]): string {
  checkTime(from);
  checkTime(to, "destino");
  const d = load(html);
  const { e } = element(d, id);
  const tt28 = tweenWithKeyframe(e, from, props);
  if (Math.abs(from - to) < EPS) return html;
  const { script } = requireScript(d);
  const l = locate(d, tt28.id);
  const start = tt28.start!;
  const dur = tt28.duration!;
  let splices: Splice[] = [];
  let next: string;
  if (tt28.format === "flat") {
    if (tt28.method === "set") splices = [positionSplice(script, l.call.node, l.call.positionArg, to)].filter((s): s is Splice => !!s);
    else {
      const end = start + dur;
      const movingStart = Math.abs(from - start) < EPS;
      const ns = movingStart ? to : start;
      const ne = movingStart ? end : to;
      if (ne - ns < EPS) throw new SequenceEditError(t("hfEdit.kfCross"));
      splices = [...durationSplices(script, l.call.varsArg, ne - ns)];
      if (movingStart) {
        const p = positionSplice(script, l.call.node, l.call.positionArg, ns);
        if (p) splices.push(p);
      }
    }
    next = applySplices(script, splices);
  } else {
    const times = tt28.keyframes.map((k) => (Math.abs(k.time - from) < EPS ? to : k.time));
    if (new Set(times.map((x) => r3(x))).size !== times.length) throw new SequenceEditError(t("hfEdit.kfExists", { time: fmt(to) }));
    const ns = Math.min(...times);
    const ne = Math.max(...times);
    const pcts = parsedKeyframePercents(d, tt28.id) ?? [];
    const remap = pcts.map((p, i) => ({ from: p, to: r3(((times[i] - ns) / (ne - ns)) * 100) }));
    next = resizeKeyframedTweenInScript(script, tt28.id, r3(ns), r3(ne - ns), remap);
  }
  if (next === script) throw new SequenceEditError(t("hfEdit.cantMoveKf", { id: id }));
  return finish(d, assertOthersUnchanged(d, withScript(d, next), new Set([tt28.selector])));
}

// --- dissolve -------------------------------------------------------------------

export function setDissolve(html: string, id: string, edge: "in" | "out", duration: number | null): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  const { script, parsed } = requireScript(d);
  const current = e.dissolve[edge];
  if (duration === null) {
    if (!current) return html;
    const next = removeAnimationFromScript(script, current.tween);
    if (next === script) throw new SequenceEditError(t("hfEdit.cantRemoveDissolve"));
    return finish(d, assertOthersUnchanged(d, withScript(d, next), new Set([e.selector])));
  }
  if (!(Number.isFinite(duration) && duration > 0)) throw new SequenceEditError(t("hfEdit.dissolvePositive"));
  const end = e.duration === null ? d.model.composition.duration : e.start + e.duration;
  if (end === null) throw new SequenceEditError(t("hfEdit.noDuration2", { id: id }));
  if (duration > end - e.start + EPS) throw new SequenceEditError(t("hfEdit.dissolveLong"));
  assertNoUnresolved(d, "opacity");
  const others = tweensOn(e, "opacity");
  if (others.length) throw new SequenceEditError(t("hfEdit.opacityAnimated", { id: id }));
  const at = edge === "in" ? e.start : end - duration;
  if (current) {
    const l = locate(d, current.tween);
    const splices = [...durationSplices(script, l.call.varsArg, duration)];
    const p = positionSplice(script, l.call.node, l.call.positionArg, at);
    if (p) splices.push(p);
    return finish(d, assertOthersUnchanged(d, withScript(d, applySplices(script, splices)), new Set([e.selector])));
  }
  const vars: Record<string, number | string> = { opacity: 0, duration: r3(duration), ease: "none", data: edge === "in" ? DISSOLVE_IN : DISSOLVE_OUT };
  const next = insertStatement(script, parsed, (style) => tweenCode(parsed.timelineVar, e.selector, edge === "in" ? "from" : "to", vars, at, style), "tween");
  return finish(d, assertOthersUnchanged(d, withScript(d, next, [stampSplice(d, el, e, span)]), new Set([e.selector])));
}

// --- structure: delete, duplicate, split, hide, mute, layer order --------------

/** Marks an element hidden by the editor's eye (the style it adds is removed with it). */
const HIDDEN_ATTR = "data-chriscut-hidden";
const HIDDEN_DECL = "display: none !important";
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** Where the element that opens at `span` ends (after its closing tag). */
function outerEnd(d: Loaded, span: HtmlOpeningTagSpan): number {
  const html = d.html;
  const name = span.name.toLowerCase();
  if (VOID_TAGS.has(name) || /\/\s*>$/.test(html.slice(span.start, span.end))) return span.end;
  if (span.rawTextEnd !== null) return span.rawTextEnd + (/^<\/[^>]*>/.exec(html.slice(span.rawTextEnd))?.[0].length ?? 0);
  const skip: [number, number][] = d.tags.filter((x) => x.rawTextEnd !== null).map((x) => [x.end, x.rawTextEnd!]);
  for (const m of html.matchAll(/<!--[\s\S]*?-->/g)) skip.push([m.index!, m.index! + m[0].length]);
  const skipped = (p: number) => skip.some(([a, b]) => p >= a && p < b);
  const opens = d.tags.filter((x) => x.start >= span.end && x.name.toLowerCase() === name && !skipped(x.start) && !/\/\s*>$/.test(html.slice(x.start, x.end))).map((x) => x.start);
  const close = new RegExp(`</${name}\\s*>`, "gi");
  close.lastIndex = span.end;
  let depth = 1;
  let oi = 0;
  for (let m = close.exec(html); m; m = close.exec(html)) {
    if (skipped(m.index)) continue;
    while (oi < opens.length && opens[oi] < m.index) (depth++, oi++);
    if (--depth === 0) return m.index + m[0].length;
  }
  throw new SequenceEditError(t("hfEdit.noClose", { tag: name }));
}

/** The element's whole markup, widened to its line when it is alone on it. */
function outerRange(d: Loaded, span: HtmlOpeningTagSpan): { start: number; end: number; line: { start: number; end: number } | null } {
  const end = outerEnd(d, span);
  const html = d.html;
  const ls = html.lastIndexOf("\n", span.start - 1) + 1;
  const nl = html.indexOf("\n", end);
  const le = nl < 0 ? html.length : nl + 1;
  const alone = /^[ \t]*$/.test(html.slice(ls, span.start)) && /^[ \t]*\r?\n?$/.test(html.slice(end, le));
  return { start: span.start, end, line: alone ? { start: ls, end: le } : null };
}

/** The element and the listed elements inside it. */
function withDescendants(d: Loaded, el: Element): { el: Element; e: SequenceElement }[] {
  return [...d.info.values()].map((e) => ({ el: d.byId.get(e.id)!, e })).filter((x) => x.el === el || el.contains(x.el));
}

/** Statements of the timeline script that animate only these selectors (a statement mixing others is refused). */
function statementsFor(d: Loaded, selectors: Set<string>): AnyNode[] {
  if (!d.parsed) return [];
  const out: AnyNode[] = [];
  for (const l of d.parsed.located) {
    if (!selectors.has(l.animation.targetSelector)) continue;
    const ctx = statementAt(d.parsed.ast, l.call.node.start);
    if (!ctx) continue;
    const mixed = d.parsed.located.some((o) => !selectors.has(o.animation.targetSelector) && o.call.node.start >= ctx.stmt.start && o.call.node.end <= ctx.stmt.end);
    if (mixed) throw new SequenceEditError(t("hfEdit.sharedStatement", { code: d.script!.text.slice(ctx.stmt.start, Math.min(ctx.stmt.end, ctx.stmt.start + 80)) }));
    if (!out.includes(ctx.stmt)) out.push(ctx.stmt);
  }
  return out.sort((a, b) => a.start - b.start);
}

/** A statement's text range, with its whole line when it is alone on it. */
function statementRange(script: string, stmt: AnyNode): { start: number; end: number } {
  const ls = script.lastIndexOf("\n", stmt.start - 1) + 1;
  const nl = script.indexOf("\n", stmt.end);
  const le = nl < 0 ? script.length : nl + 1;
  if (/^[ \t]*$/.test(script.slice(ls, stmt.start)) && /^[ \t]*\r?\n?$/.test(script.slice(stmt.end, le))) return { start: ls, end: le };
  return { start: stmt.start, end: stmt.end };
}

export function deleteElement(html: string, id: string): string {
  const d = load(html);
  const { el, span } = element(d, id);
  if (el === d.root) throw new SequenceEditError(t("hfEdit.deleteRoot"));
  const r = outerRange(d, span);
  const selectors = new Set(withDescendants(d, el).map((x) => x.e.selector));
  const stmts = statementsFor(d, selectors);
  const markup: Splice = r.line ? { start: r.line.start, end: r.line.end, text: "" } : { start: r.start, end: r.end, text: "" };
  if (!stmts.length || !d.script) return finish(d, applySplices(html, [markup]));
  const script = applySplices(
    d.script.text,
    stmts.map((s) => ({ ...statementRange(d.script!.text, s), text: "" })),
  );
  return finish(d, withScript(d, script, [markup]));
}

/** A free id like `base-2`, `base-3`… (not used in the file nor in `taken`). */
function freeId(d: Loaded, base: string, taken: Set<string>): string {
  const stem = base.replace(/-\d+$/, "");
  for (let i = 2; ; i++) {
    const id = `${stem}-${i}`;
    if (!taken.has(id) && !d.doc.querySelector(`[id="${id}"], [data-hf-id="${id}"]`)) return (taken.add(id), id);
  }
}

/**
 * Copies the element: its markup right after it with fresh ids (the element's and
 * the ones inside it) and, after each statement that animates them, a copy of it
 * aimed at the new ids. `timing` rewrites the copy's start and duration (split).
 */
function copyElement(d: Loaded, id: string, timing?: { start: number; duration: number; mediaStart?: number }): { html: string; copy: string } {
  const { el, e, span } = element(d, id);
  if (el === d.root) throw new SequenceEditError(t("hfEdit.deleteRoot"));
  const end = outerEnd(d, span);
  const inner = withDescendants(d, el);
  const taken = new Set<string>();
  const ids = new Map<string, string>(); // old selector → new id
  for (const x of inner) ids.set(x.e.selector, freeId(d, x.e.id, taken));
  // The copy's markup: every id and data-hf-id renamed; the copied root gets an id (its tweens aim at it).
  let markup = d.html.slice(span.start, end);
  const splices: Splice[] = [];
  for (const tg of scanHtmlOpeningTags(markup)) {
    const idAttr = tg.attributes.find((a) => a.name.toLowerCase() === "id");
    const hfAttr = tg.attributes.find((a) => a.name.toLowerCase() === "data-hf-id");
    const sel = idAttr?.kind === "value" ? selectorFor({ getAttribute: (n: string) => (n === "id" ? decodeAuthoredAttribute(idAttr.value) : null) } as unknown as Element) : hfAttr?.kind === "value" ? `[data-hf-id="${decodeAuthoredAttribute(hfAttr.value)}"]` : null;
    const isRoot = tg.start === 0;
    const next = sel && ids.has(sel) ? ids.get(sel)! : isRoot ? ids.get(e.selector)! : null;
    if (!next) continue;
    if (hfAttr) splices.push(attrSplice(markup, tg, "data-hf-id", null)!);
    splices.push(attrSplice(markup, tg, "id", next)!);
    if (isRoot && timing) {
      splices.push(attrSplice(markup, tg, "data-start", fmt(timing.start))!);
      splices.push(attrSplice(markup, tg, "data-duration", fmt(timing.duration))!);
      const endAttr = attrSplice(markup, tg, "data-end", null);
      if (endAttr) splices.push(endAttr);
      if (timing.mediaStart !== undefined) splices.push(attrSplice(markup, tg, tg.attributes.some((a) => a.name.toLowerCase() === "data-playback-start") ? "data-playback-start" : "data-media-start", fmt(timing.mediaStart))!);
    }
  }
  markup = applySplices(markup, splices.filter(Boolean));
  const out: Splice[] = [];
  // The original keeps its id when it was computed from its content.
  const stamp = stampSplice(d, el, e, span);
  if (stamp) out.push(stamp);
  const ls = d.html.lastIndexOf("\n", span.start - 1) + 1;
  const ownLine = /^[ \t]*$/.test(d.html.slice(ls, span.start));
  out.push({ start: end, end: end, text: ownLine ? `\n${d.html.slice(ls, span.start)}${markup}` : markup });
  const stmts = statementsFor(d, new Set(ids.keys()));
  if (!stmts.length || !d.script || !d.parsed) return { html: applySplices(d.html, out), copy: ids.get(e.selector)! };
  const script = d.script.text;
  const adds: Splice[] = stmts.map((stmt) => {
    const calls = d.parsed!.located.filter((l) => l.call.node.start >= stmt.start && l.call.node.end <= stmt.end);
    const edits: Splice[] = [];
    for (const l of calls) {
      const arg = l.call.node.arguments?.[0];
      if (!arg || arg.type !== "Literal" || typeof arg.value !== "string") throw new SequenceEditError(t("hfEdit.copyComputed"));
      const q = script[arg.start];
      edits.push({ start: arg.start - stmt.start, end: arg.end - stmt.start, text: `${q}#${ids.get(l.animation.targetSelector)}${q}` });
    }
    const text = applySplices(script.slice(stmt.start, stmt.end), edits);
    return { start: stmt.end, end: stmt.end, text: `\n${lineIndent(script, stmt.start)}${text}` };
  });
  return { html: withScript(d, applySplices(script, adds), out), copy: ids.get(e.selector)! };
}

export function duplicateElement(html: string, id: string): string {
  const d = load(html);
  return finish(d, copyElement(d, id).html);
}

export function splitElement(html: string, id: string, time: number): string {
  const d = load(html);
  const { e } = element(d, id);
  checkTime(time);
  if (!e.timed || e.duration === null) throw new SequenceEditError(t("hfEdit.noDuration", { id }));
  const end = e.start + e.duration;
  if (time <= e.start + EPS || time >= end - EPS) throw new SequenceEditError(t("hfEdit.splitOutside"));
  const media = e.kind === "audio" || e.kind === "video" || (e.kind === "composition" && e.mediaStart !== undefined);
  const { html: withCopy } = copyElement(d, id, { start: time, duration: end - time, mediaStart: media ? (e.mediaStart ?? 0) + (time - e.start) : undefined });
  // The original ends at the cut (its dissolve out follows the new end).
  return finish(d, setElementTiming(withCopy, id, { duration: time - e.start }));
}

/** An inline style with one declaration set (or, with null, removed). */
function styleWith(style: string, prop: string, value: string | null): string {
  const decls = style
    .split(";")
    .map((x) => x.trim())
    .filter((x) => x && x.split(":")[0].trim().toLowerCase() !== prop);
  if (value !== null) decls.push(`${prop}: ${value}`);
  return decls.join("; ") + (decls.length ? ";" : "");
}

export function setHidden(html: string, id: string, hidden: boolean): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  if (el === d.root) throw new SequenceEditError(t("hfEdit.deleteRoot"));
  const style = attr(el, "style") ?? "";
  const base = style.replace(/(^|;)\s*display\s*:\s*none\s*!important\s*(?=;|$)/i, "$1").replace(/^;\s*/, "").trim();
  const next = hidden ? styleWith(base, "display", "none !important") : base;
  const splices = [
    stampSplice(d, el, e, span),
    attrSplice(html, span, HIDDEN_ATTR, hidden ? "" : null),
    next === style ? null : attrSplice(html, span, "style", next || null),
  ];
  return finish(d, applySplices(html, splices.filter((s): s is Splice => !!s)));
}

export function setMuted(html: string, id: string, muted: boolean): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  if (e.kind !== "audio" && e.kind !== "video") throw new SequenceEditError(t("hfEdit.notAv", { id }));
  const splices: (Splice | null)[] = [stampSplice(d, el, e, span)];
  const a = span.attributes.find((x) => x.name.toLowerCase() === "muted");
  if (muted && !a) {
    const at = span.attributes.length ? span.attributes[span.attributes.length - 1].end : span.start + 1 + span.name.length;
    splices.push({ start: at, end: at, text: " muted" });
  } else if (!muted && a) splices.push(attrSplice(html, span, "muted", null));
  return finish(d, applySplices(html, splices.filter((s): s is Splice => !!s)));
}

export function setLayerOrder(html: string, order: number[]): string {
  const d = load(html);
  const timed = [...d.info.values()].filter((e) => e.timed && !e.parent && d.byId.get(e.id) !== d.root);
  const present = [...new Set(timed.map((e) => e.track))];
  if (order.length !== present.length || !present.every((x) => order.includes(x)) || new Set(order).size !== order.length)
    throw new SequenceEditError(t("hfEdit.layerOrder"));
  // Top first: the top layer gets the highest track and z-index.
  const rank = new Map(order.map((track, i) => [track, order.length - 1 - i]));
  const splices: (Splice | null)[] = [];
  for (const e of timed) {
    const { el, span } = element(d, e.id);
    const n = rank.get(e.track)!;
    splices.push(stampSplice(d, el, e, span));
    splices.push(attrSplice(html, span, "data-track-index", String(n)));
    splices.push(attrSplice(html, span, "data-layer", null));
    if (e.kind === "audio") continue;
    const style = attr(el, "style") ?? "";
    const next = styleWith(style, "z-index", String(n + 1));
    if (next !== style) splices.push(attrSplice(html, span, "style", next));
  }
  // Several edits on one tag: merge them by applying one tag at a time.
  return finish(d, applyTagSplices(html, splices.filter((s): s is Splice => !!s)));
}

/** Applies splices where several may touch the same opening tag (each made against the original text): ones at the same place are merged in order. */
function applyTagSplices(html: string, splices: Splice[]): string {
  const sorted = [...splices].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Splice[] = [];
  for (const s of sorted) {
    const last = merged[merged.length - 1];
    if (last && s.start < last.end) throw new Error("internal: overlapping edits");
    if (last && s.start === last.start && s.end === last.end && s.start === s.end) last.text += s.text;
    else merged.push({ ...s });
  }
  return applySplices(html, merged);
}
