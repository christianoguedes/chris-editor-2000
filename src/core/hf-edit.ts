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


// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

/** Properties the editor animates (inspector values and keyframes). */
export const SEQUENCE_PROPS = ["x", "y", "scale", "rotation", "opacity", "width", "height"] as const;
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
  method: "set" | "to" | "from" | "fromTo";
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
  editable: boolean;
  /** Why it is read-only (Portuguese, shown to the user). */
  reason?: string;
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
}

export interface SequenceVariable {
  id: string;
  type: string;
  label?: string;
  default: unknown;
}

export interface SequenceModel {
  composition: { id: string; width: number; height: number; duration: number | null; fps: number };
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
const KEYFRAME_PROPS = new Set(["x", "y", "scale", "scaleX", "scaleY", "rotation", "opacity", "width", "height", "xPercent", "yPercent"]);
const DEFAULTS: Record<string, number> = { x: 0, y: 0, rotation: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1, xPercent: 0, yPercent: 0 };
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
  const t = el.textContent ?? "";
  return t.trim() ? t : undefined;
}

/** Reads a composition into a sequence model. Throws when it is not a HyperFrames composition. */
export function readSequence(html: string): SequenceModel {
  return load(html).model;
}

function load(html: string): Loaded {
  const { document: doc } = parseHTML(html);
  const roots = Array.from(doc.querySelectorAll("[data-composition-id]"));
  const root = roots.find((r) => r.hasAttribute("data-width") && r.hasAttribute("data-height")) ?? roots[0];
  if (!root) throw new SequenceEditError("não é uma composição HyperFrames: falta o elemento com data-composition-id");
  const warnings: string[] = [];
  const tags = scanHtmlOpeningTags(html);
  const aligned = alignSpans(doc, tags);
  if (!aligned) warnings.push("O HTML tem marcação que o leitor não consegue mapear no código: a sequência fica somente leitura.");
  const spans = aligned ?? new Map<Element, HtmlOpeningTagSpan>();
  const computed = new Set<Element>();
  for (const el of inDocumentOrder(doc.documentElement)) if (!attr(el, "id") && !attr(el, "data-hf-id")) computed.add(el);
  if (doc.body) assignHfIds(doc.body);

  // Timeline script: the first inline script that declares a timeline, else the first with tweens.
  const inline = tags.filter((t) => t.name.toLowerCase() === "script" && t.rawTextEnd !== null && !t.attributes.some((a) => a.name.toLowerCase() === "src"));
  let script: Loaded["script"];
  let parsed: ParsedGsapAcornForWrite | null = null;
  const candidates = inline.map((t) => ({ start: t.end, end: t.rawTextEnd!, text: html.slice(t.end, t.rawTextEnd!) }));
  const withTl = candidates.find((c) => /gsap\s*\.\s*timeline\s*\(/.test(c.text)) ?? candidates.find((c) => /\.\s*(to|from|fromTo|set)\s*\(/.test(c.text));
  if (withTl) {
    script = withTl;
    try {
      parsed = parseGsapScriptAcornForWrite(withTl.text);
    } catch {
      parsed = null;
    }
    if (!parsed) warnings.push("O script da animação não pôde ser lido: as animações ficam somente leitura.");
  }
  if (candidates.filter((c) => /gsap\s*\.\s*timeline\s*\(/.test(c.text)).length > 1) warnings.push("Há mais de um script com timeline: só o primeiro é editável.");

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
    if (!spans.has(el)) e.readOnly = "O elemento não pôde ser localizado no código.";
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
    const targets = found.map((t) => elementOf.get(t)).filter((x): x is SequenceElement => !!x);
    const t = toTween(a, l.call.node, loops, targets.map((x) => x.id), elementOf.size ? fps : 30);
    if (!targets.length) {
      if (t.editable) {
        t.editable = false;
        t.reason = "O alvo do tween não é um elemento da composição.";
      }
      otherTweens.push(t);
      continue;
    }
    if (targets.length > 1 && t.editable) {
      t.editable = false;
      t.reason = `O tween anima ${targets.length} elementos de uma vez (seletor "${a.targetSelector}").`;
    }
    for (const e of targets) e.tweens.push(t);
  }
  for (const e of info.values()) {
    for (const t of e.tweens) {
      if (t.global && t.targets.length === 1) Object.assign(e.base, t.properties);
      const kind = dissolveKind(t, e);
      if (kind && t.editable && t.targets.length === 1) {
        t.dissolve = kind;
        e.dissolve[kind] = { duration: t.duration ?? 0, tween: t.id };
      }
    }
  }

  if ([...otherTweens, ...[...info.values()].flatMap((e) => e.tweens)].some((t) => t.reason?.startsWith(CODE_DRAWN)))
    warnings.push("Parte da animação é desenhada por código a cada quadro (modifiers/onUpdate): o script pode sobrescrever mudanças feitas no editor.");
  for (const [el, sels] of cssAnimated) elementOf.get(el)?.cssAnimations.push(...sels);

  // Declared on the root, or on <html> (both are the top-level composition's own).
  const htmlEl = doc.documentElement;
  const declarer = !root.hasAttribute("data-composition-variables") && htmlEl?.hasAttribute("data-composition-variables") ? htmlEl : root;
  const declared = readCompositionVariables(attr(declarer, "data-composition-variables"));
  const variables: SequenceVariable[] = declared.declarations.map((v) => {
    const x = v as unknown as Record<string, unknown>;
    return { id: String(x.id), type: String(x.type), label: x.label === undefined ? undefined : String(x.label), default: x.default };
  });
  if (!declared.complete) warnings.push("Algumas variáveis declaradas não puderam ser lidas.");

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
  return { html, doc, root, rootSpan: spans.get(root), declarer, spans, computed, script, parsed, model, byId, info };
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
  const t: SequenceTween = {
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
  if (a.ease) t.ease = a.ease;
  if (a.fromProperties) t.fromProperties = a.fromProperties;
  const reason = readOnlyReason(a, node, loops);
  if (reason) {
    t.editable = false;
    t.reason = reason;
  }
  return t;
}

const CALLBACK_KEYS = new Set(["modifiers", "onUpdate", "onStart", "onComplete", "onRepeat"]);
const CODE_DRAWN = "Desenhado por código a cada quadro";

function readOnlyReason(a: GsapAnimation, node: AnyNode, loops: CodeRange[]): string | undefined {
  if (a.provenance && a.provenance.kind !== "literal") return a.provenance.kind === "helper" ? `Gerado pela função "${a.provenance.fn ?? "?"}".` : "Gerado em laço ou em tempo de execução.";
  const inside = loops.find((r) => node && r.start <= node.start && node.end <= r.end);
  if (inside) return inside.kind === "loop" ? "Gerado dentro de um laço." : "Gerado dentro de uma função.";
  if (a.hasUnresolvedSelector || a.hasPartialSelector) return "O alvo do tween é calculado no código.";
  if (a.hasUnresolvedKeyframes) return "Os keyframes são calculados no código.";
  if (a.hasUnresolvedVars || a.durationUnresolved) return "Valores calculados no código.";
  if (isRaw(a.position)) return "A posição no tempo é calculada no código.";
  const callbacks = Object.keys({ ...a.properties, ...a.extras }).filter((k) => CALLBACK_KEYS.has(k));
  if (callbacks.length) return `${CODE_DRAWN} (${callbacks.join(", ")}).`;
  const values = [a.properties, a.fromProperties, ...(a.keyframes?.keyframes ?? []).map((k) => k.properties)];
  for (const v of values) for (const [k, x] of Object.entries(v ?? {})) if (isRaw(x)) return `O valor de "${k}" é calculado no código.`;
  const extras = Object.keys(a.extras ?? {}).filter((k) => ["repeat", "yoyo", "stagger", "repeatDelay", "onUpdate", "modifiers"].includes(k));
  if (extras.length) return `Usa ${extras.join(", ")}: edite pelo código.`;
  if (a.arcPath || a.keyframes?.fromMotionPath) return "Trajetória em curva (motionPath): edite pelo código.";
  return undefined;
}

function dissolveKind(t: SequenceTween, e: SequenceElement): "in" | "out" | undefined {
  if (t.global || t.start === null || t.duration === null || t.format !== "flat") return undefined;
  if (t.properties.data === DISSOLVE_IN) return "in";
  if (t.properties.data === DISSOLVE_OUT) return "out";
  if (t.props.length !== 1 || t.props[0] !== "opacity") return undefined;
  const end = e.duration === null ? null : e.start + e.duration;
  if (t.method === "from" && Number(t.properties.opacity) === 0 && Math.abs(t.start - e.start) < EPS) return "in";
  if (t.method === "to" && Number(t.properties.opacity) === 0 && end !== null && Math.abs(t.start + t.duration - end) < EPS) return "out";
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
  | { op: "unbind-variable"; element: string };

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
      return setProps(html, op.element, op.time, op.values);
    case "base":
      return setBaseValues(html, op.element, op.values);
    case "keyframe":
      return setKeyframe(html, op.element, op.time, op.values);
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
    default:
      throw new SequenceEditError(`operação desconhecida: ${(op as { op: string }).op}`);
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
  if (!el || !e) throw new SequenceEditError(`elemento "${id}" não existe na composição`);
  const span = d.spans.get(el);
  if (!span || e.readOnly) throw new SequenceEditError(`o elemento "${id}" é somente leitura: ${e.readOnly ?? "não foi localizado no código"}`);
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

/** Re-reads the result and checks the script still parses. */
function finish(before: Loaded, html: string): string {
  if (html === before.html) return html;
  const after = load(html);
  if (before.parsed && !after.parsed) throw new Error("internal: the edited script no longer parses");
  return html;
}

function withScript(d: Loaded, script: string, extra: (Splice | null)[] = []): string {
  if (!d.script) throw new SequenceEditError("a composição não tem script de animação GSAP");
  const splices = extra.filter((s): s is Splice => !!s);
  splices.push({ start: d.script.start, end: d.script.end, text: script });
  return applySplices(d.html, splices);
}

function requireScript(d: Loaded): { script: string; parsed: ParsedGsapAcornForWrite } {
  if (!d.script) throw new SequenceEditError("a composição não tem script de animação GSAP");
  if (!d.parsed || !d.parsed.hasTimeline) throw new SequenceEditError("o script da animação não pôde ser lido (sem gsap.timeline): edite pelo código ou peça ao Claude");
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
  if (sig(before) !== sig(after)) throw new SequenceEditError("a mudança deslocaria outras animações (posições relativas no script): edite pelo código ou peça ao Claude");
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
  if (!ctx) throw new SequenceEditError("não encontrei onde a timeline é criada no script: edite pelo código");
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
  throw new SequenceEditError(`não sei o valor atual de "${prop}" do elemento "${e.id}" (defina um valor base antes)`);
}

function checkValues(values: SequenceValues): [SequenceProp, number][] {
  const out: [SequenceProp, number][] = [];
  for (const [k, v] of Object.entries(values)) {
    if (!(SEQUENCE_PROPS as readonly string[]).includes(k)) throw new SequenceEditError(`propriedade "${k}" não é editável (use ${SEQUENCE_PROPS.join(", ")})`);
    if (typeof v !== "number" || !Number.isFinite(v)) throw new SequenceEditError(`valor inválido para "${k}"`);
    if (k === "opacity" && (v < 0 || v > 1)) throw new SequenceEditError("a opacidade vai de 0 a 1");
    if ((k === "width" || k === "height") && v < 0) throw new SequenceEditError(`"${k}" não pode ser negativo`);
    out.push([k as SequenceProp, v]);
  }
  if (!out.length) throw new SequenceEditError("nenhum valor para alterar");
  return out;
}
function checkTime(t: number, label = "tempo"): void {
  if (typeof t !== "number" || !Number.isFinite(t) || t < 0) throw new SequenceEditError(`${label} inválido: ${t}`);
}

/** Tweens whose target the parser could not resolve may animate any element: their properties are off limits. */
function assertNoUnresolved(d: Loaded, prop: string): void {
  const t = d.model.otherTweens.find((x) => x.selector !== "dwell/hold" && x.props.includes(prop));
  if (t) throw new SequenceEditError(`há uma animação de "${prop}" com alvo calculado no código (${t.reason ?? "somente leitura"}): edite pelo código ou peça ao Claude`.replace(/\s+/g, " "));
}

/** Timeline tweens of an element that animate `prop` (base sets and dissolves aside). */
function tweensOn(e: SequenceElement, prop: string): SequenceTween[] {
  const related = prop === "scale" ? ["scale", "scaleX", "scaleY"] : [prop];
  return e.tweens.filter((t) => !t.global && !t.dissolve && t.props.some((p) => related.includes(p)));
}
function requireEditable(e: SequenceElement, list: SequenceTween[], prop: string): void {
  const ro = list.find((t) => !t.editable);
  if (ro) throw new SequenceEditError(`a animação de "${prop}" do elemento "${e.id}" é somente leitura: ${ro.reason ?? ""} Peça ao Claude ou edite o código.`.replace(/\s+/g, " ").trim());
  if (prop === "scale" && list.some((t) => !t.props.includes("scale"))) throw new SequenceEditError(`o elemento "${e.id}" anima scaleX/scaleY separadamente: edite pelo código ou peça ao Claude`);
  const kf = list.find((t) => t.format === "object-array" || t.format === "simple-array");
  if (kf) throw new SequenceEditError(`os keyframes de "${prop}" estão num formato que o editor não altera (lista): edite pelo código`);
}

// --- timing, track, media ---------------------------------------------------

export function setElementTiming(html: string, id: string, t: { start?: number; duration?: number }): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  if (t.start === undefined && t.duration === undefined) throw new SequenceEditError("informe o início ou a duração");
  if (t.start !== undefined) checkTime(t.start, "início");
  if (t.duration !== undefined && !(Number.isFinite(t.duration) && t.duration > 0)) throw new SequenceEditError("a duração precisa ser maior que zero");
  const start = t.start ?? e.start;
  const duration = t.duration ?? e.duration;
  if (duration === null) throw new SequenceEditError(`o elemento "${id}" não tem duração definida: informe a duração`);
  const splices: (Splice | null)[] = [stampSplice(d, el, e, span)];
  if (t.start !== undefined) splices.push(attrSplice(html, span, "data-start", fmt(start)));
  splices.push(attrSplice(html, span, "data-duration", fmt(duration)));
  splices.push(attrSplice(html, span, "data-end", null));
  const delta = start - e.start;
  const fixed = e.tweens.find((x) => !x.editable && !x.global);
  if (fixed && Math.abs(delta) > EPS)
    throw new SequenceEditError(`o elemento "${id}" tem animação somente leitura (${fixed.reason ?? ""}): mover o elemento deixaria a animação fora do lugar. Peça ao Claude ou edite o código.`.replace(/\s+/g, " "));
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
      if (!tw.editable) throw new SequenceEditError(`o elemento "${id}" tem animação somente leitura (${tw.reason ?? ""}): mover o elemento deixaria a animação fora do lugar. Peça ao Claude ou edite o código.`);
      if (to < -EPS) throw new SequenceEditError("a animação do elemento começaria antes do início da composição");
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
  if (!Number.isInteger(track) || track < 0) throw new SequenceEditError("a camada precisa ser um inteiro maior ou igual a zero");
  const splices = [stampSplice(d, el, e, span), attrSplice(html, span, "data-track-index", String(track)), attrSplice(html, span, "data-layer", null)];
  return finish(d, applySplices(html, splices.filter((s): s is Splice => !!s)));
}

export function setMediaProps(html: string, id: string, m: { mediaStart?: number | null; volume?: number | null; fadeIn?: number | null; fadeOut?: number | null }): string {
  const d = load(html);
  const { el, e, span } = element(d, id);
  const media = e.kind === "audio" || e.kind === "video";
  if (!media && !(e.kind === "composition" && m.volume === undefined && m.fadeIn === undefined && m.fadeOut === undefined))
    throw new SequenceEditError(`o elemento "${id}" não é áudio nem vídeo`);
  const splices: (Splice | null)[] = [stampSplice(d, el, e, span)];
  const nonNeg = (v: number | null | undefined, label: string) => {
    if (v !== null && v !== undefined && !(Number.isFinite(v) && v >= 0)) throw new SequenceEditError(`${label} inválido: ${v}`);
  };
  if (m.mediaStart !== undefined) {
    nonNeg(m.mediaStart, "início da mídia");
    const name = el.hasAttribute("data-playback-start") ? "data-playback-start" : el.hasAttribute("data-media-start") ? "data-media-start" : media ? "data-media-start" : "data-playback-start";
    splices.push(attrSplice(html, span, name, m.mediaStart === null ? null : fmt(m.mediaStart)));
  }
  if (m.volume !== undefined) {
    nonNeg(m.volume, "volume");
    if (m.volume !== null && m.volume > 3.99) throw new SequenceEditError("volume acima do máximo (+12 dB)");
    if (e.tweens.some((t) => t.props.includes("volume"))) throw new SequenceEditError(`o volume de "${id}" é animado no script: edite pelo código`);
    splices.push(attrSplice(html, span, "data-volume", m.volume === null ? null : String(Math.round(m.volume * 1e6) / 1e6)));
  }
  for (const [key, name] of [["fadeIn", "data-fade-in"], ["fadeOut", "data-fade-out"]] as const) {
    const v = m[key];
    if (v === undefined) continue;
    nonNeg(v, key === "fadeIn" ? "fade de entrada" : "fade de saída");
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
    throw new SequenceEditError(`o texto de "${id}" não é simples (tem outros elementos dentro): edite pelo código ou peça ao Claude`);
  const close = d.html.slice(span.end).search(new RegExp(`</${span.name}\\s*>`, "i"));
  if (close < 0) throw new SequenceEditError(`não encontrei o fim do elemento "${id}" no código`);
  const inner = d.html.slice(span.end, span.end + close);
  if (inner.includes("<")) throw new SequenceEditError(`o texto de "${id}" não é simples: edite pelo código`);
  return { start: span.end, end: span.end + close };
}

/** The declaration list as written (throws when it cannot be edited). */
function declarationList(d: Loaded): { span: HtmlOpeningTagSpan; attr?: HtmlOpeningTagSpan["attributes"][number]; list: AnyNode[] } {
  const span = d.spans.get(d.declarer);
  if (!span) throw new SequenceEditError("o elemento raiz da composição não foi localizado no código");
  const a = span.attributes.find((x) => x.name.toLowerCase() === "data-composition-variables");
  if (!a || a.kind !== "value") return { span, attr: a, list: [] };
  let list: AnyNode;
  try {
    list = JSON.parse(decodeAuthoredAttribute(a.value));
  } catch {
    throw new SequenceEditError("as variáveis não são um JSON válido: edite pelo código");
  }
  if (!Array.isArray(list)) throw new SequenceEditError("as variáveis não são uma lista JSON: edite pelo código");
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
  if (!VARIABLE_ID.test(varId)) throw new SequenceEditError(`nome de variável inválido: "${varId}" (use letras, números, _ e -, começando com uma letra)`);
  const d = load(html);
  const { el, e, span } = element(d, id);
  const range = textRange(d, el, e, span);
  if (e.variable === varId) return html;
  const existing = d.model.variables.find((v) => v.id === varId);
  if (existing && existing.type !== "string") throw new SequenceEditError(`a variável "${varId}" já existe e não é de texto (tipo ${existing.type})`);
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
  if (!varId) throw new SequenceEditError(`o texto de "${id}" não é uma variável`);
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
  if (!v) throw new SequenceEditError(`variável "${varId}" não declarada na composição`);
  const typeOk =
    v.type === "number" ? typeof value === "number" && Number.isFinite(value) : v.type === "boolean" ? typeof value === "boolean" : v.type === "string" || v.type === "color" || v.type === "enum" ? typeof value === "string" : true;
  if (!typeOk) throw new SequenceEditError(`valor inválido para a variável "${varId}" (tipo ${v.type})`);
  const span = d.spans.get(d.declarer);
  const a = span?.attributes
.find((x) => x.name.toLowerCase() === "data-composition-variables");
  if (!span || !a || a.kind !== "value") throw new SequenceEditError("as variáveis não puderam ser localizadas no código");
  const decoded = decodeAuthoredAttribute(a.value);
  let list: AnyNode;
  try {
    list = JSON.parse(decoded);
  } catch {
    throw new SequenceEditError("as variáveis não são um JSON válido: edite pelo código");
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
    if (list.length) throw new SequenceEditError(`"${p}" do elemento "${id}" é animado: edite o keyframe no instante do cursor`);
  }
  return finish(d, writeBase(d, el, e, span, Object.fromEntries(entries)));
}

function writeBase(d: Loaded, el: Element, e: SequenceElement, span: HtmlOpeningTagSpan, values: Record<string, number>): string {
  const { script, parsed } = requireScript(d);
  const stamp = stampSplice(d, el, e, span);
  const sets = e.tweens.filter((t) => t.global && t.targets.length === 1);
  const ro = sets.find((t) => !t.editable && Object.keys(values).some((k) => t.props.includes(k)));
  if (ro) throw new SequenceEditError(`o valor base de "${e.id}" é calculado no código (${ro.reason ?? ""}): edite pelo código`);
  const target = [...sets].reverse().find((t) => t.editable);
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
      const inside = list.filter((t) => t.start !== null && t.duration !== null && t.start - EPS <= time && time <= t.start + t.duration + EPS);
      if (inside.length === 1) return inside[0];
      throw new SequenceEditError(`o elemento "${id}" tem mais de uma animação de "${p}": ponha o cursor dentro de uma delas`);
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
  return Object.entries(vals).every(([p, v]) => tweensOn(e, p).some((t) => t.keyframes.some((k) => Math.abs(k.time - time) < EPS && Math.abs(Number(k.values[p]) - r3(v)) < EPS)));
}

function addSetKeyframe(d: Loaded, el: Element, e: SequenceElement, span: HtmlOpeningTagSpan, time: number, vals: Record<string, number>): string {
  const { script, parsed } = requireScript(d);
  const next = insertStatement(script, parsed, (style) => tweenCode(parsed.timelineVar, e.selector, "set", vals, time, style), "tween");
  return withScript(d, next, [stampSplice(d, el, e, span)]);
}

/** Start/end values of a flat tween (the implicit side is the element's base value). */
function flatEnds(d: Loaded, e: SequenceElement, el: Element, t: SequenceTween): { S: Record<string, number | string>; E: Record<string, number | string> } {
  const props = t.props;
  const pick = (src: Record<string, number | string> | undefined) => Object.fromEntries(props.filter((p) => src && p in src).map((p) => [p, src![p]]));
  const base = () => Object.fromEntries(props.map((p) => [p, baseValue(d, e, el, p)]));
  if (t.method === "to") return { S: { ...base() }, E: { ...base(), ...pick(t.properties) } };
  if (t.method === "from") return { S: { ...base(), ...pick(t.properties) }, E: base() };
  if (t.method === "fromTo") return { S: { ...base(), ...pick(t.fromProperties) }, E: { ...base(), ...pick(t.properties) } };
  return { S: pick(t.properties), E: pick(t.properties) };
}

function keyframeOnTween(d: Loaded, el: Element, e: SequenceElement, t: SequenceTween, time: number, vals: Record<string, number>): string {
  const { script, parsed } = requireScript(d);
  const l = locate(d, t.id);
  const start = t.start!;
  const dur = t.duration!;
  const unknown = t.props.filter((p) => !KEYFRAME_PROPS.has(p));
  if (t.format === "flat" && t.method === "set") {
    if (Math.abs(time - start) < EPS) return withScript(d, applySplices(script, objectSplices(script, l.call.varsArg, vals)));
    if (unknown.length) throw new SequenceEditError(`o tween de "${e.id}" anima ${unknown.join(", ")}: edite pelo código`);
    // A lone keyframe becomes a keyframed tween between the two times.
    const props = [...new Set([...t.props, ...Object.keys(vals)])];
    const at = (src: Record<string, number | string>, fill: (p: string) => number | string) => Object.fromEntries(props.map((p) => [p, p in src ? src[p] : fill(p)]));
    const setVals = at(t.properties, (p) => baseValue(d, e, el, p));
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
  if (t.format === "flat") {
    if (unknown.length) throw new SequenceEditError(`o tween de "${e.id}" anima ${unknown.join(", ")}: para pôr keyframes, edite pelo código`);
    const { S, E } = flatEnds(d, e, el, t);
    const next = replaceTweenWithKeyframesInScript(script, t.id, {
      targetSelector: t.selector,
      position: start,
      duration: dur,
      keyframes: [
        { percentage: 0, properties: S },
        // The converted segment keeps the tween's curve (GSAP's default ease when none is written).
        { percentage: 100, properties: E, ease: t.ease ?? "power1.out" },
      ],
      ease: "none",
      easeEach: "none",
    });
    if (!next || next === script) throw new SequenceEditError(`não consegui converter a animação de "${e.id}" em keyframes: edite pelo código`);
    return withScript(d, next); // the next pass adds the keyframe
  }
  // Percentage keyframes.
  if (time < start - EPS || time > start + dur + EPS) {
    const ns = Math.min(start, time);
    const ne = Math.max(start + dur, time);
    const remap = t.keyframes.map((k) => ({ from: r3(((k.time - start) / dur) * 100), to: r3(((k.time - ns) / (ne - ns)) * 100) }));
    const pcts = (parsedKeyframePercents(d, t.id) ?? remap.map((r) => r.from)).map((p, i) => ({ from: p, to: remap[i].to }));
    const next = resizeKeyframedTweenInScript(script, t.id, r3(ns), r3(ne - ns), pcts);
    if (next === script) throw new SequenceEditError(`não consegui estender a animação de "${e.id}": edite pelo código`);
    return withScript(d, next);
  }
  const pct = r3(((time - start) / dur) * 100);
  const existing = (parsedKeyframePercents(d, t.id) ?? []).find((p) => Math.abs(start + (p / 100) * dur - time) < EPS);
  const next = existing !== undefined ? updateKeyframeInScript(script, t.id, existing, vals) : addKeyframeToScript(script, t.id, Math.max(0, Math.min(100, pct)), vals);
  if (next === script && existing !== undefined) return d.html; // already these values
  if (next === script) throw new SequenceEditError(`não consegui gravar o keyframe de "${e.id}": edite pelo código`);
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
    (t) => !t.global && !t.dissolve && t.keyframes.some((k) => Math.abs(k.time - time) < EPS) && (!props?.length || props.some((p) => tweensOn(e, p).includes(t))),
  );
  if (!list.length) throw new SequenceEditError(`não há keyframe em ${fmt(time)} s no elemento "${e.id}"`);
  if (list.length > 1) throw new SequenceEditError(`há keyframes de mais de uma animação em ${fmt(time)} s: informe a propriedade`);
  const t = list[0];
  if (!t.editable) throw new SequenceEditError(`o keyframe é somente leitura: ${t.reason ?? ""} Peça ao Claude ou edite o código.`);
  if (t.format !== "flat" && t.format !== "percentage") throw new SequenceEditError("os keyframes estão num formato que o editor não altera (lista): edite pelo código");
  return t;
}

export function removeKeyframe(html: string, id: string, time: number, props?: SequenceProp[]): string {
  checkTime(time);
  const d = load(html);
  const { el, e } = element(d, id);
  const t = tweenWithKeyframe(e, time, props);
  const { script } = requireScript(d);
  const l = locate(d, t.id);
  let next: string;
  if (t.format === "flat") {
    if (t.method === "set") next = removeAnimationFromScript(script, t.id);
    else {
      const { S, E } = flatEnds(d, e, el, t);
      const removingStart = Math.abs(time - t.start!) < EPS;
      const keep = removingStart ? E : S;
      const keepTime = removingStart ? t.start! + t.duration! : t.start!;
      const isBase = Object.entries(keep).every(([p, v]) => {
        try {
          return v === baseValue(d, e, el, p);
        } catch {
          return false;
        }
      });
      if (isBase) next = removeAnimationFromScript(script, t.id);
      else {
        const style = objectStyle(script, l.call.varsArg);
        const target = script.slice(l.call.node.arguments[0].start, l.call.node.arguments[0].end);
        const callee = script.slice(l.call.node.callee.object.start, l.call.node.callee.object.end);
        const sp = style.comma === ", " ? " " : "";
        next = applySplices(script, [{ start: l.call.node.start, end: l.call.node.end, text: `${callee}.set(${target}${style.comma}{${sp}${valuesCode(keep, style.colon, style.comma)}${sp}}${style.comma}${fmt(keepTime)})` }]);
      }
    }
  } else {
    const pcts = parsedKeyframePercents(d, t.id) ?? [];
    const start = t.start!;
    const dur = t.duration!;
    const idx = t.keyframes.findIndex((k) => Math.abs(k.time - time) < EPS);
    const rest = t.keyframes.filter((_, i) => i !== idx);
    if (rest.length === 0) next = removeAnimationFromScript(script, t.id);
    else if (rest.length === 1) {
      const style = objectStyle(script, l.call.varsArg);
      const target = script.slice(l.call.node.arguments[0].start, l.call.node.arguments[0].end);
      const callee = script.slice(l.call.node.callee.object.start, l.call.node.callee.object.end);
      const sp = style.comma === ", " ? " " : "";
      next = applySplices(script, [{ start: l.call.node.start, end: l.call.node.end, text: `${callee}.set(${target}${style.comma}{${sp}${valuesCode(rest[0].values, style.colon, style.comma)}${sp}}${style.comma}${fmt(rest[0].time)})` }]);
    } else {
      next = removeKeyframeFromScript(script, t.id, pcts[idx]);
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
  if (next === script) throw new SequenceEditError(`não consegui remover o keyframe de "${id}": edite pelo código`);
  return finish(d, assertOthersUnchanged(d, withScript(d, next), new Set([t.selector])));
}

export function moveKeyframe(html: string, id: string, from: number, to: number, props?: SequenceProp[]): string {
  checkTime(from);
  checkTime(to, "destino");
  const d = load(html);
  const { e } = element(d, id);
  const t = tweenWithKeyframe(e, from, props);
  if (Math.abs(from - to) < EPS) return html;
  const { script } = requireScript(d);
  const l = locate(d, t.id);
  const start = t.start!;
  const dur = t.duration!;
  let splices: Splice[] = [];
  let next: string;
  if (t.format === "flat") {
    if (t.method === "set") splices = [positionSplice(script, l.call.node, l.call.positionArg, to)].filter((s): s is Splice => !!s);
    else {
      const end = start + dur;
      const movingStart = Math.abs(from - start) < EPS;
      const ns = movingStart ? to : start;
      const ne = movingStart ? end : to;
      if (ne - ns < EPS) throw new SequenceEditError("um keyframe não pode passar do outro");
      splices = [...durationSplices(script, l.call.varsArg, ne - ns)];
      if (movingStart) {
        const p = positionSplice(script, l.call.node, l.call.positionArg, ns);
        if (p) splices.push(p);
      }
    }
    next = applySplices(script, splices);
  } else {
    const times = t.keyframes.map((k) => (Math.abs(k.time - from) < EPS ? to : k.time));
    if (new Set(times.map((x) => r3(x))).size !== times.length) throw new SequenceEditError(`já há um keyframe em ${fmt(to)} s`);
    const ns = Math.min(...times);
    const ne = Math.max(...times);
    const pcts = parsedKeyframePercents(d, t.id) ?? [];
    const remap = pcts.map((p, i) => ({ from: p, to: r3(((times[i] - ns) / (ne - ns)) * 100) }));
    next = resizeKeyframedTweenInScript(script, t.id, r3(ns), r3(ne - ns), remap);
  }
  if (next === script) throw new SequenceEditError(`não consegui mover o keyframe de "${id}": edite pelo código`);
  return finish(d, assertOthersUnchanged(d, withScript(d, next), new Set([t.selector])));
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
    if (next === script) throw new SequenceEditError("não consegui remover o dissolve: edite pelo código");
    return finish(d, assertOthersUnchanged(d, withScript(d, next), new Set([e.selector])));
  }
  if (!(Number.isFinite(duration) && duration > 0)) throw new SequenceEditError("a duração do dissolve precisa ser maior que zero");
  const end = e.duration === null ? d.model.composition.duration : e.start + e.duration;
  if (end === null) throw new SequenceEditError(`o elemento "${id}" não tem duração definida`);
  if (duration > end - e.start + EPS) throw new SequenceEditError("o dissolve é mais longo que o elemento");
  assertNoUnresolved(d, "opacity");
  const others = tweensOn(e, "opacity");
  if (others.length) throw new SequenceEditError(`o elemento "${id}" já anima a opacidade: ajuste os keyframes de opacidade`);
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
