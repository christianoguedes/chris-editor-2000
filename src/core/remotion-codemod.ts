/**
 * Minimal edits to the code of a Remotion animation, at places the probe
 * found (a `<Sequence>`'s JSX, an `interpolate(...)` call): only the number
 * literal changes, everything else in the file stays as it was written.
 *
 * Not a parser: from a known position it scans the JSX opening tag or the
 * call's arguments, skipping strings, template literals, comments and nested
 * brackets, and only touches values that are plain numbers. Anything else
 * (a variable, an expression) is "computed" and refused with a reason.
 * Runs in the browser too: no Node modules.
 */
import { t } from "../i18n/index.js";
import { CROP_MASK_IMAGE, CROP_VARS, isCropVar, type CropVar } from "./crop-css.js";

/** An object key as code: bare when it is an identifier, quoted otherwise ("--crop-left"). */
const keyCode = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));

export class RemotionEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RemotionEditError";
  }
}

export interface CodePlace {
  /** 1-based line, 0-based column (what the sourcemap gives). */
  line: number;
  column: number;
}

interface Span {
  start: number;
  end: number;
}

/** Offset of a line/column in the text (null when out of range). */
export function offsetOf(text: string, p: CodePlace): number | null {
  let i = 0;
  for (let l = 1; l < p.line; l++) {
    const n = text.indexOf("\n", i);
    if (n < 0) return null;
    i = n + 1;
  }
  const end = text.indexOf("\n", i);
  const off = i + p.column;
  return off <= (end < 0 ? text.length : end) ? off : null;
}

/** Skips a string, template literal or comment starting at i; returns the index after it (or i when none). */
function skipToken(text: string, i: number): number {
  const c = text[i];
  if (c === "/" && text[i + 1] === "/") {
    const n = text.indexOf("\n", i);
    return n < 0 ? text.length : n;
  }
  if (c === "/" && text[i + 1] === "*") {
    const n = text.indexOf("*/", i + 2);
    return n < 0 ? text.length : n + 2;
  }
  if (c === '"' || c === "'") {
    for (let j = i + 1; j < text.length; j++) {
      if (text[j] === "\\") j++;
      else if (text[j] === c || text[j] === "\n") return j + 1;
    }
    return text.length;
  }
  if (c === "`") {
    for (let j = i + 1; j < text.length; j++) {
      if (text[j] === "\\") j++;
      else if (text[j] === "`") return j + 1;
      else if (text[j] === "$" && text[j + 1] === "{") j = matching(text, j + 1) - 1;
    }
    return text.length;
  }
  return i;
}

const CLOSE: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** Index after the bracket that closes the one at `open`. */
function matching(text: string, open: number): number {
  const stack = [CLOSE[text[open]]];
  for (let i = open + 1; i < text.length; ) {
    const skip = skipToken(text, i);
    if (skip !== i) {
      i = skip;
      continue;
    }
    const c = text[i];
    if (CLOSE[c]) stack.push(CLOSE[c]);
    else if (c === stack[stack.length - 1]) {
      stack.pop();
      if (!stack.length) return i + 1;
    }
    i++;
  }
  throw new RemotionEditError(t("remotionEdit.unreadable"));
}

const skipSpace = (text: string, i: number): number => {
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) i = skipToken(text, i);
    else return i;
  }
};

/** A plain number (optionally negative) and nothing else, e.g. "-360", "0.5", " 10 ". */
function plainNumber(src: string): number | null {
  const m = src.trim().match(/^-?\s*(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i);
  if (!m) return null;
  const v = Number(src.replace(/\s+/g, ""));
  return Number.isFinite(v) ? v : null;
}

/** How a number is written back: at most 3 decimals, no trailing zeros. */
export function formatNumber(v: number): string {
  const r = Math.round(v * 1000) / 1000;
  return String(Object.is(r, -0) ? 0 : r);
}

// ------------------------------------------------------------------ JSX

interface JsxAttr {
  name: string;
  /** The whole attribute (name to end of value). */
  span: Span;
  /** The value without braces/quotes (null for a bare attribute). */
  value: (Span & { kind: "expr" | "string" }) | null;
}
export interface JsxTag {
  name: string;
  nameEnd: number;
  attrs: JsxAttr[];
  /** Index after the tag's ">" (or "/>"). */
  end: number;
  selfClosing: boolean;
}

/** The JSX opening tag that starts at `pos` (a "<"). */
export function jsxTagAt(text: string, pos: number): JsxTag {
  if (text[pos] !== "<") throw new RemotionEditError(t("remotionEdit.notFound"));
  let i = pos + 1;
  const nm = text.slice(i).match(/^[A-Za-z_$][\w$.:-]*/);
  if (!nm) throw new RemotionEditError(t("remotionEdit.notFound"));
  i += nm[0].length;
  const tag: JsxTag = { name: nm[0], nameEnd: i, attrs: [], end: i, selfClosing: false };
  for (;;) {
    i = skipSpace(text, i);
    const c = text[i];
    if (c === undefined) throw new RemotionEditError(t("remotionEdit.unreadable"));
    if (c === ">") return { ...tag, end: i + 1 };
    if (c === "/" && text[i + 1] === ">") return { ...tag, end: i + 2, selfClosing: true };
    if (c === "{") {
      // {...spread}: kept as an unnamed attribute (it may set any prop).
      const end = matching(text, i);
      tag.attrs.push({ name: "...", span: { start: i, end }, value: { start: i + 1, end: end - 1, kind: "expr" } });
      i = end;
      continue;
    }
    const an = text.slice(i).match(/^[A-Za-z_$][\w$.:-]*/);
    if (!an) throw new RemotionEditError(t("remotionEdit.unreadable"));
    const start = i;
    i += an[0].length;
    const j = skipSpace(text, i);
    if (text[j] !== "=") {
      tag.attrs.push({ name: an[0], span: { start, end: i }, value: null });
      continue;
    }
    const v = skipSpace(text, j + 1);
    if (text[v] === "{") {
      const end = matching(text, v);
      tag.attrs.push({ name: an[0], span: { start, end }, value: { start: v + 1, end: end - 1, kind: "expr" } });
      i = end;
    } else if (text[v] === '"' || text[v] === "'") {
      const end = skipToken(text, v);
      tag.attrs.push({ name: an[0], span: { start, end }, value: { start: v + 1, end: end - 1, kind: "string" } });
      i = end;
    } else throw new RemotionEditError(t("remotionEdit.unreadable"));
  }
}

/** A number prop of the tag: its value, undefined when absent, "computed" when not a plain number. */
export function readJsxNumber(text: string, tag: JsxTag, name: string): number | undefined | "computed" {
  const a = tag.attrs.find((x) => x.name === name);
  if (!a) return tag.attrs.some((x) => x.name === "...") ? "computed" : undefined;
  if (!a.value || a.value.kind !== "expr") return "computed";
  return plainNumber(text.slice(a.value.start, a.value.end)) ?? "computed";
}

/** Sets (or adds, or with null removes) a number prop on the JSX tag at `place`. */
export function setJsxNumber(text: string, place: CodePlace, name: string, value: number | null): string {
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const tag = jsxTagAt(text, pos);
  const cur = readJsxNumber(text, tag, name);
  if (cur === "computed") throw new RemotionEditError(t("remotionEdit.computed", { name, line: place.line }));
  const a = tag.attrs.find((x) => x.name === name);
  if (value === null) {
    if (!a) return text;
    let s = a.span.start;
    while (s > 0 && (text[s - 1] === " " || text[s - 1] === "\t")) s--;
    return text.slice(0, s) + text.slice(a.span.end);
  }
  if (a) return text.slice(0, a.value!.start) + formatNumber(value) + text.slice(a.value!.end);
  return `${text.slice(0, tag.nameEnd)} ${name}={${formatNumber(value)}}${text.slice(tag.nameEnd)}`;
}

// ------------------------------------------------------------------ calls

/** The argument spans of the call whose callee starts at `pos` (`interpolate(` or `Remotion.interpolate(`). */
export function callArgsAt(text: string, pos: number): Span[] {
  const nm = text.slice(pos).match(/^[A-Za-z_$][\w$.]*/);
  if (!nm) throw new RemotionEditError(t("remotionEdit.notFound"));
  let i = skipSpace(text, pos + nm[0].length);
  if (text[i] === "<") throw new RemotionEditError(t("remotionEdit.unreadable"));
  if (text[i] !== "(") throw new RemotionEditError(t("remotionEdit.notFound"));
  const close = matching(text, i) - 1;
  const args: Span[] = [];
  let start = i + 1;
  for (i = start; i < close; ) {
    const skip = skipToken(text, i);
    if (skip !== i) {
      i = skip;
      continue;
    }
    const c = text[i];
    if (CLOSE[c]) i = matching(text, i);
    else if (c === ",") {
      args.push({ start, end: i });
      start = ++i;
    } else i++;
  }
  if (text.slice(start, close).trim()) args.push({ start, end: close });
  return args;
}

/**
 * Values of the names the code may use in frame ranges (`fps`,
 * `durationInFrames`…), known from the probe. Set around a read or an edit
 * with withCodeVars(); empty otherwise (then only plain numbers count).
 */
export type CodeVars = Record<string, number>;
let codeVars: CodeVars = {};

/** Runs `f` with the values of `vars` known (a range item like `0.5 * fps` or `durationInFrames - 15` is then a number). */
export function withCodeVars<T>(vars: CodeVars | undefined, f: () => T): T {
  const prev = codeVars;
  codeVars = vars ?? {};
  try {
    return f();
  } finally {
    codeVars = prev;
  }
}

/** One term of a linear item: `2`, `fps`, `0.5 * fps`, `fps * 2`, `fps / 2` (sign kept apart). */
export interface LinearTerm {
  sign: 1 | -1;
  coef: number;
  name: string | null;
  /** How it is written (without its sign). */
  code: string;
  /** "name * coef" when the name comes first. */
  nameFirst: boolean;
}

/** The terms of `src` when it is a sum of numbers and number × name (null when it is anything else). */
export function linearTerms(src: string): LinearTerm[] | null {
  const toks = src.match(/\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+|[A-Za-z_$][\w$]*|[-+*/]|\S/gi);
  if (!toks) return null;
  const terms: LinearTerm[] = [];
  let i = 0;
  let sign: 1 | -1 = 1;
  if (toks[0] === "-" || toks[0] === "+") sign = toks[i++] === "-" ? -1 : 1;
  for (;;) {
    let coef = 1;
    let name: string | null = null;
    let nameFirst = false;
    const parts: string[] = [];
    let op = "*";
    for (;;) {
      const tok = toks[i++];
      if (tok === undefined) return null;
      parts.push(tok);
      if (/^(\d|\.\d)/.test(tok)) {
        const v = Number(tok);
        if (!Number.isFinite(v)) return null;
        if (op === "*") coef *= v;
        else if (v) coef /= v;
        else return null;
      } else if (/^[A-Za-z_$]/.test(tok)) {
        if (name !== null || op === "/") return null;
        name = tok;
        nameFirst = parts.length === 1;
      } else return null;
      if (toks[i] === "*" || toks[i] === "/") {
        op = toks[i++];
        parts.push(op);
      } else break;
    }
    terms.push({ sign, coef, name, code: parts.join(" ").replace(/ ([*/]) /g, " $1 "), nameFirst });
    if (i >= toks.length) return terms;
    if (toks[i] !== "+" && toks[i] !== "-") return null;
    sign = toks[i++] === "-" ? -1 : 1;
  }
}

const termsValue = (terms: LinearTerm[], vars: CodeVars): number | null => {
  let v = 0;
  for (const tm of terms) {
    const n = tm.name === null ? 1 : vars[tm.name];
    if (n === undefined) return null;
    v += tm.sign * tm.coef * n;
  }
  return v;
};

/** An item of a number array: a plain number, or (with withCodeVars) a sum like `durationInFrames - 0.5 * fps`. */
export type NumberItem = Span & { value: number; terms?: LinearTerm[] };

/** The items of an array literal made only of numbers (null when it is anything else). */
export function numberArray(text: string, span: Span): NumberItem[] | null {
  const a = skipSpace(text, span.start);
  if (text[a] !== "[") return null;
  const end = matching(text, a);
  if (text.slice(end, span.end).trim()) return null;
  const items: NumberItem[] = [];
  let start = a + 1;
  for (let i = start; i < end; i++) {
    if (text[i] === "," || i === end - 1) {
      const raw = text.slice(start, i);
      if (raw.trim()) {
        const clean = raw.replace(/\/\*[\s\S]*?\*\//g, "");
        const v = plainNumber(clean);
        const span = { start: skipSpace(text, start), end: start + raw.trimEnd().length };
        if (v !== null) items.push({ ...span, value: v });
        else {
          const terms = clean === raw ? linearTerms(raw) : null;
          const lv = terms && terms.some((x) => x.name !== null) ? termsValue(terms, codeVars) : null;
          if (lv === null) return null;
          items.push({ ...span, value: lv, terms: terms! });
        }
      }
      start = i + 1;
    } else if (/[[({"'`]/.test(text[i])) return null;
  }
  return items;
}

/**
 * How an item is written with a new value: a plain number as a number; a sum
 * keeps its names and changes its number (or the factor of `fps`).
 */
export function itemCode(item: NumberItem, value: number): string {
  if (!item.terms) return formatNumber(value);
  const d = value - item.value;
  if (Math.abs(d) < 1e-9) return item.terms.map((x, i) => (i ? (x.sign < 0 ? " - " : " + ") : x.sign < 0 ? "-" : "") + x.code).join("");
  const terms = item.terms.map((x) => ({ ...x }));
  const num = terms.find((x) => x.name === null);
  const fps = codeVars.fps;
  const perFps = terms.find((x) => x.name === "fps");
  const nice = (v: number) => Math.abs(Math.round(v * 1000) / 1000 - v) < 1e-9;
  if (num) {
    const v = num.sign * num.coef + d;
    num.sign = v < 0 ? -1 : 1;
    num.coef = Math.abs(v);
    num.code = formatNumber(num.coef);
  } else if (perFps && fps && nice(perFps.coef + (perFps.sign * d) / fps)) {
    const c = perFps.coef + (perFps.sign * d) / fps;
    perFps.coef = Math.abs(c);
    if (c < 0) perFps.sign = perFps.sign < 0 ? 1 : -1;
    perFps.code = perFps.coef === 1 ? "fps" : perFps.nameFirst ? `fps * ${formatNumber(perFps.coef)}` : `${formatNumber(perFps.coef)} * fps`;
  } else terms.push({ sign: d < 0 ? -1 : 1, coef: Math.abs(d), name: null, code: formatNumber(Math.abs(d)), nameFirst: false });
  const kept = terms.filter((x) => x.name !== null || x.coef !== 0);
  if (!kept.length) return "0";
  return kept.map((x, i) => (i ? (x.sign < 0 ? " - " : " + ") : x.sign < 0 ? "-" : "") + x.code).join("");
}

/**
 * Values of the names in an item, solved from the value the probe saw: one
 * unknown name per item (e.g. `durationInFrames - 15` seen as 75 gives 90).
 */
export function solveNames(text: string, span: Span, seen: number[], known: CodeVars): CodeVars | null {
  const a = skipSpace(text, span.start);
  if (text[a] !== "[") return null;
  const end = matching(text, a);
  const raws: string[] = [];
  let depth = 0;
  let start = a + 1;
  for (let i = start; i < end; i++) {
    if (/[[({]/.test(text[i])) depth++;
    else if (/[\])}]/.test(text[i])) depth--;
    if ((text[i] === "," && depth === 0) || i === end - 1) {
      if (text.slice(start, i).trim()) raws.push(text.slice(start, i));
      start = i + 1;
    }
  }
  if (raws.length !== seen.length) return null;
  const out: CodeVars = {};
  raws.forEach((raw, k) => {
    const terms = linearTerms(raw);
    if (!terms) return;
    const unknown = [...new Set(terms.filter((x) => x.name !== null && known[x.name] === undefined).map((x) => x.name!))];
    if (unknown.length !== 1) return;
    let rest = 0;
    let c = 0;
    for (const tm of terms) {
      if (tm.name === unknown[0]) c += tm.sign * tm.coef;
      else rest += tm.sign * tm.coef * (tm.name === null ? 1 : known[tm.name]);
    }
    if (c) out[unknown[0]] = (seen[k] - rest) / c;
  });
  return out;
}

/**
 * The output items of a call: numbers, or (`slot` given) the number at that
 * place inside CSS strings like "-600px 0px" (`whole`: each string).
 */
function outputItems(text: string, span: Span, slot?: { unit: string; slot: number }): { items: NumberItem[]; whole: Span[]; strings?: UnitString[] } | null {
  const nums = numberArray(text, span);
  if (nums) return { items: nums, whole: nums };
  if (!slot) return null;
  const strs = unitArray(text, span, slot.unit);
  if (!strs || !strs.every((x) => x.parts.length > slot.slot)) return null;
  return { items: strs.map((x) => x.parts[slot.slot]), whole: strs, strings: strs };
}

/** A CSS string of numbers with a unit: "-600px 0px", "20deg" (`parts`: where each number is). */
export interface UnitString extends Span {
  quote: string;
  parts: NumberItem[];
}

/** The items of an array of CSS strings with `unit` ("px", "deg"), all with as many numbers (null when anything else). */
export function unitArray(text: string, span: Span, unit: string): UnitString[] | null {
  const a = skipSpace(text, span.start);
  if (text[a] !== "[") return null;
  const end = matching(text, a);
  if (text.slice(end, span.end).trim()) return null;
  const out: UnitString[] = [];
  let i = skipSpace(text, a + 1);
  while (i < end - 1) {
    const q = text[i];
    if (q !== '"' && q !== "'") return null;
    const close = skipToken(text, i);
    const body = text.slice(i + 1, close - 1);
    if (/[\\\n]/.test(body)) return null;
    const parts: NumberItem[] = [];
    const re = /\S+/g;
    for (let m = re.exec(body); m; m = re.exec(body)) {
      const mm = m[0].match(new RegExp(`^(-?(?:\\d+\\.?\\d*|\\.\\d+))(${unit})?$`));
      if (!mm || (!mm[2] && Number(mm[1]) !== 0)) return null;
      const s0 = i + 1 + m.index;
      parts.push({ start: s0, end: s0 + mm[1].length, value: Number(mm[1]) });
    }
    if (!parts.length || (out.length && parts.length !== out[0].parts.length)) return null;
    out.push({ start: i, end: close, quote: q, parts });
    i = skipSpace(text, close);
    if (text[i] === ",") i = skipSpace(text, i + 1);
    else if (i !== end - 1) return null;
  }
  return out.length ? out : null;
}

/** The literal input and output ranges of the interpolate() at `place` (null when either is computed). */
export function readInterpolate(text: string, place: CodePlace): { input: number[]; output: number[] } | null {
  try {
    const pos = offsetOf(text, place);
    if (pos === null) return null;
    const args = callArgsAt(text, pos);
    if (args.length < 3) return null;
    const input = numberArray(text, args[1]);
    const output = numberArray(text, args[2]);
    if (!input || !output || input.length !== output.length || input.length < 2) return null;
    return { input: input.map((x) => x.value), output: output.map((x) => x.value) };
  } catch {
    return null;
  }
}

/**
 * Changes the interpolate() at `place`: `set` gives new input/output values by
 * index; `remove` takes a keyframe out of both ranges. The input range must
 * stay strictly increasing.
 */
export function editInterpolate(
  text: string,
  place: CodePlace,
  o: { input?: [number, number][]; output?: [number, number][]; remove?: number; slot?: { unit: string; slot: number } },
): string {
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const args = callArgsAt(text, pos);
  const input = args.length >= 3 ? numberArray(text, args[1]) : null;
  const outs = args.length >= 3 ? outputItems(text, args[2], o.slot) : null;
  const output = outs?.items;
  if (!input || !outs || !output || input.length !== output.length) throw new RemotionEditError(t("remotionEdit.computedRange", { line: place.line }));
  const ins = input.map((x) => x.value);
  for (const [i, v] of o.input ?? []) {
    if (i < 0 || i >= ins.length) throw new RemotionEditError(t("remotionEdit.notFound"));
    ins[i] = v;
  }
  const edits: { span: Span; text: string }[] = [];
  if (o.remove !== undefined) {
    const k = o.remove;
    if (k < 0 || k >= ins.length) throw new RemotionEditError(t("remotionEdit.notFound"));
    if (ins.length <= 2) throw new RemotionEditError(t("remotionEdit.twoKeyframes"));
    // The item and the comma before it (after it, for the first one).
    for (const arr of [input, outs.whole]) {
      const span = k === 0 ? { start: arr[0].start, end: arr[1].start } : { start: arr[k - 1].end, end: arr[k].end };
      edits.push({ span, text: "" });
    }
    ins.splice(k, 1);
  } else {
    for (const [i] of o.input ?? []) edits.push({ span: input[i], text: itemCode(input[i], ins[i]) });
    for (const [i, v] of o.output ?? []) {
      if (i < 0 || i >= output.length) throw new RemotionEditError(t("remotionEdit.notFound"));
      edits.push({ span: output[i], text: outs.strings ? formatNumber(v) : itemCode(output[i], v) });
    }
  }
  for (let i = 1; i < ins.length; i++) if (!(ins[i] > ins[i - 1])) throw new RemotionEditError(t("remotionEdit.order"));
  edits.sort((a, b) => b.span.start - a.span.start);
  let out = text;
  for (const e of edits) out = out.slice(0, e.span.start) + e.text + out.slice(e.span.end);
  return out;
}

/** The whole JSX element that starts at `pos` (opening tag to its closing tag). */
export function jsxElementSpan(text: string, pos: number): Span {
  if (text.startsWith("<>", pos)) return { start: pos, end: jsxChildrenEnd(text, pos + 2, "") };
  const tag = jsxTagAt(text, pos);
  if (tag.selfClosing) return { start: pos, end: tag.end };
  return { start: pos, end: jsxChildrenEnd(text, tag.end, tag.name) };
}

/** Scans JSX children from `i` to the closing tag of `name` ("" for a fragment); returns the index after it. */
function jsxChildrenEnd(text: string, i: number, name: string): number {
  while (i < text.length) {
    const c = text[i];
    if (c === "{") i = matching(text, i);
    else if (c === "<" && text[i + 1] === "/") {
      const m = text.slice(i).match(/^<\/\s*([A-Za-z_$][\w$.:-]*)?\s*>/);
      if (!m || (m[1] ?? "") !== name) throw new RemotionEditError(t("remotionEdit.unreadable"));
      return i + m[0].length;
    } else if (c === "<") i = jsxElementSpan(text, i).end;
    else i++;
  }
  throw new RemotionEditError(t("remotionEdit.unreadable"));
}

/**
 * Swaps two sibling JSX elements (each given by where it starts) when only
 * whitespace separates them, in either order.
 */
export function swapJsxSiblings(text: string, a: CodePlace, b: CodePlace): string {
  const pa = offsetOf(text, a);
  const pb = offsetOf(text, b);
  if (pa === null || pb === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const [x, y] = [jsxElementSpan(text, Math.min(pa, pb)), jsxElementSpan(text, Math.max(pa, pb))];
  if (text.slice(x.end, y.start).trim()) throw new RemotionEditError(t("remotionEdit.notAdjacent"));
  return text.slice(0, x.start) + text.slice(y.start, y.end) + text.slice(x.end, y.start) + text.slice(x.start, x.end) + text.slice(y.end);
}

// ------------------------------------------------------------------ style

interface ObjProp {
  key: string | null;
  span: Span;
  value: Span | null;
}

/** Top-level properties of the object literal at `span` (null when it is not a plain object literal). */
function objectProps(text: string, span: Span): { props: ObjProp[]; open: number; close: number } | null {
  const o = skipSpace(text, span.start);
  if (text[o] !== "{") return null;
  const close = matching(text, o) - 1;
  if (text.slice(close + 1, span.end).trim()) return null;
  const props: ObjProp[] = [];
  let i = o + 1;
  while (i < close) {
    i = skipSpace(text, i);
    if (i >= close) break;
    const start = i;
    let key: string | null = null;
    const id = text.slice(i).match(/^([A-Za-z_$][\w$]*)/);
    if (id) {
      key = id[1];
      i += id[0].length;
    } else if (text[i] === '"' || text[i] === "'") {
      const e = skipToken(text, i);
      key = text.slice(i + 1, e - 1);
      i = e;
    } else if (text.startsWith("...", i)) key = null;
    // The value runs to the next comma at this depth.
    let j = skipSpace(text, i);
    let value: Span | null = null;
    if (key !== null && text[j] === ":") {
      j = skipSpace(text, j + 1);
      const vs = j;
      while (j < close && text[j] !== ",") {
        const sk = skipToken(text, j);
        if (sk !== j) j = sk;
        else if (CLOSE[text[j]]) j = matching(text, j);
        else j++;
      }
      let ve = j;
      while (ve > vs && /\s/.test(text[ve - 1])) ve--;
      value = { start: vs, end: ve };
    } else {
      // Shorthand, spread or method: the key's value is not written here.
      while (j < close && text[j] !== ",") {
        const sk = skipToken(text, j);
        if (sk !== j) j = sk;
        else if (CLOSE[text[j]]) j = matching(text, j);
        else j++;
      }
      if (key !== null && !text.slice(i, j).trim()) value = null;
      else if (text.startsWith("...", start)) key = null;
    }
    let end = j;
    while (end > start && /\s/.test(text[end - 1])) end--;
    props.push({ key, span: { start, end }, value });
    i = j + 1;
  }
  return { props, open: o, close };
}

/** A style value written as a literal: a number, or a string without interpolation. */
function literalValue(src: string): number | string | null {
  const n = plainNumber(src);
  if (n !== null) return n;
  const m = src.trim().match(/^(["'])([^"'\\\n]*)\1$/);
  return m ? m[2] : null;
}

/** The literal values of the `style={{…}}` of a JSX tag ("computed" for each key that is not a literal; null: no editable style). */
export function readJsxStyle(text: string, tag: JsxTag): Record<string, number | string | "computed"> | null {
  const a = tag.attrs.find((x) => x.name === "style");
  if (!a) return tag.attrs.some((x) => x.name === "...") ? null : {};
  if (!a.value || a.value.kind !== "expr") return null;
  const obj = objectProps(text, a.value);
  if (!obj || obj.props.some((p) => p.key === null)) return null;
  const out: Record<string, number | string | "computed"> = {};
  for (const p of obj.props) out[p.key!] = p.value ? (literalValue(text.slice(p.value.start, p.value.end)) ?? "computed") : "computed";
  return out;
}

/**
 * Sets style keys of the JSX tag at `place` (`values`: the literal source text
 * of each value, null to remove the key), creating `style={{…}}` when absent.
 */
export function setJsxStyle(text: string, place: CodePlace, values: Record<string, string | null>, replaceComputed = false): string {
  return setJsxObject(text, place, "style", values, replaceComputed);
}

/** Like setJsxStyle, for any attribute written as an object literal (`defaultProps={{…}}`). */
export function setJsxObject(text: string, place: CodePlace, attr: string, values: Record<string, string | null>, replaceComputed = false): string {
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const tag = jsxTagAt(text, pos);
  const a = tag.attrs.find((x) => x.name === attr);
  const add = Object.entries(values).filter((e): e is [string, string] => e[1] !== null);
  if (!a) {
    if (tag.attrs.some((x) => x.name === "...")) throw new RemotionEditError(t("remotionEdit.computed", { name: attr, line: place.line }));
    if (!add.length) return text;
    return `${text.slice(0, tag.nameEnd)} ${attr}={{ ${add.map(([k, v]) => `${keyCode(k)}: ${v}`).join(", ")} }}${text.slice(tag.nameEnd)}`;
  }
  const obj = a.value?.kind === "expr" ? objectProps(text, a.value) : null;
  if (!obj || obj.props.some((p) => p.key === null)) throw new RemotionEditError(t("remotionEdit.computed", { name: attr, line: place.line }));
  return editObject(text, obj, values, replaceComputed, place.line);
}

/** Sets keys of a parsed object literal (null removes one; a key that is not a literal is refused unless `replaceComputed`). */
function editObject(text: string, obj: NonNullable<ReturnType<typeof objectProps>>, values: Record<string, string | null>, replaceComputed: boolean, line: number): string {
  const place = { line };
  const edits: { span: Span; text: string }[] = [];
  const missing: [string, string][] = [];
  for (const [k, v] of Object.entries(values)) {
    const p = obj.props.find((x) => x.key === k);
    if (p && (!p.value || (!replaceComputed && literalValue(text.slice(p.value.start, p.value.end)) === null))) throw new RemotionEditError(t("remotionEdit.computed", { name: k, line: place.line }));
    if (p && v !== null) edits.push({ span: p.value!, text: v });
    else if (p) {
      // The property and its comma (the one after it, or before it for the last one).
      const i = obj.props.indexOf(p);
      const next = obj.props[i + 1];
      const prev = obj.props[i - 1];
      const span = next ? { start: p.span.start, end: next.span.start } : prev ? { start: prev.span.end, end: p.span.end } : { start: obj.open + 1, end: obj.close };
      edits.push({ span, text: next || prev ? "" : " " });
    } else if (v !== null) missing.push([k, v]);
  }
  if (missing.length) {
    const last = obj.props[obj.props.length - 1];
    const ins = missing.map(([k, v]) => `${keyCode(k)}: ${v}`).join(", ");
    if (last) edits.push({ span: { start: last.span.end, end: last.span.end }, text: `, ${ins}` });
    else edits.push({ span: { start: obj.open + 1, end: obj.close }, text: ` ${ins} ` });
  }
  edits.sort((x, y) => y.span.start - x.span.start);
  let out = text;
  for (const e of edits) out = out.slice(0, e.span.start) + e.text + out.slice(e.span.end);
  return out;
}

/** Adds a keyframe (input, output) to the interpolate() at `place`, in order of input. */
export function addInterpolatePoint(text: string, place: CodePlace, input: number, output: number, slot?: { unit: string; slot: number }): string {
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const args = callArgsAt(text, pos);
  const ins = args.length >= 3 ? numberArray(text, args[1]) : null;
  const o = args.length >= 3 ? outputItems(text, args[2], slot) : null;
  if (!ins || !o || ins.length !== o.items.length || !ins.length) throw new RemotionEditError(t("remotionEdit.computedRange", { line: place.line }));
  if (ins.some((x) => x.value === input)) throw new RemotionEditError(t("remotionEdit.kfExists"));
  const k = ins.findIndex((x) => x.value > input);
  const at = (arr: Span[], code: string) => (k < 0 ? { pos: arr[arr.length - 1].end, text: `, ${code}` } : { pos: arr[k].start, text: `${code}, ` });
  let code = formatNumber(output);
  if (o.strings && slot) {
    // A new CSS string: this number in its place, the others as they are at that frame (linear between keyframes).
    const n = o.strings[0].parts.length;
    const xs = ins.map((x) => x.value);
    const parts = Array.from({ length: n }, (_, p) => {
      if (p === slot.slot) return output;
      const ys = o.strings!.map((st) => st.parts[p].value);
      if (input <= xs[0]) return ys[0];
      for (let i = 1; i < xs.length; i++) if (input <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (input - xs[i - 1])) / (xs[i] - xs[i - 1]);
      return ys[ys.length - 1];
    });
    const q = o.strings[0].quote;
    code = q + parts.map((v) => formatNumber(v) + slot.unit).join(" ") + q;
  }
  const e1 = at(o.whole, code);
  const e2 = at(ins, formatNumber(input));
  // The output range comes after the input range: edit it first.
  let out = text.slice(0, e1.pos) + e1.text + text.slice(e1.pos);
  out = out.slice(0, e2.pos) + e2.text + out.slice(e2.pos);
  return out;
}

// ------------------------------------------------------------------ animated style

/** Text edits on the original text (non-overlapping), applied from the end. */
export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

export function applyEdits(text: string, edits: TextEdit[]): string {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.start - a.start || b.end - a.end)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/** The smallest edit that turns `a` into `b`. */
export function diffEdit(a: string, b: string): TextEdit | null {
  if (a === b) return null;
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  return { start: s, end: ea, text: b.slice(s, eb) };
}

/** 1-based line and 0-based column of an offset. */
export function placeOf(text: string, offset: number): CodePlace {
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset; i++)
    if (text.charCodeAt(i) === 10) {
      line++;
      last = i;
    }
  return { line, column: offset - last - 1 };
}

/** An interpolate() call written with literal ranges (`at`: where its callee starts; `span`: the whole call). */
export interface InterpolateCall {
  at: number;
  span: Span;
  input: number[];
  output: number[];
  /** Outputs are CSS strings ("-600px 0px"): this call's numbers are the ones at `slot`. */
  unit?: { unit: string; slot: number };
}

/** A number style value: a literal, an interpolate() with literal ranges, or something else. */
export type StyleNum = { kind: "static"; value: number } | ({ kind: "anim" } & InterpolateCall) | { kind: "computed" };

/** The animatable part of a <Sequence>'s style: the CSS translate (x, y), scale, rotate and opacity, plus the dissolves in the opacity. */
export interface SequenceStyle {
  x: StyleNum;
  y: StyleNum;
  scale: StyleNum;
  rotation: StyleNum;
  opacity: StyleNum;
  fadeIn?: InterpolateCall;
  fadeOut?: InterpolateCall;
  /** Crop variables (src/core/crop-css.ts): "--crop-left": 20 or an interpolate(); 0 when not written. */
  crop: Record<CropVar, StyleNum>;
  /** The style already has the mask that reads the crop variables. */
  cropMask: boolean;
}

const FADE_IN = "/* dissolve in */";
const FADE_OUT = "/* dissolve out */";

/** The interpolate() call that is exactly `span` (nothing before or after it), else null. */
function interpolateIn(text: string, span: Span): InterpolateCall | null {
  const calls = interpolateCalls(text, span);
  return calls && !calls[0].unit ? calls[0] : null;
}

/**
 * The interpolate() call that is exactly `span`: one call with number
 * outputs, or (`unit` given) one per number of CSS string outputs, like
 * interpolate(frame, [0, 15], ["-600px 0px", "0px 0px"]) for x and y.
 */
function interpolateCalls(text: string, span: Span, unit?: { unit: string; max: number }): InterpolateCall[] | null {
  const s = skipSpace(text, span.start);
  const m = text.slice(s, span.end).match(/^(?:[A-Za-z_$][\w$]*\.)?interpolate\s*\(/);
  if (!m) return null;
  try {
    const open = s + m[0].length - 1;
    const end = matching(text, open);
    if (text.slice(end, span.end).trim()) return null;
    const args = callArgsAt(text, s);
    if (args.length < 3) return null;
    const ins = numberArray(text, args[1]);
    if (!ins || ins.length < 2) return null;
    const input = ins.map((x) => x.value);
    const outs = numberArray(text, args[2]);
    if (outs) return outs.length === ins.length ? [{ at: s, span: { start: s, end }, input, output: outs.map((x) => x.value) }] : null;
    const strs = unit ? unitArray(text, args[2], unit.unit) : null;
    if (!unit || !strs || strs.length !== ins.length || strs[0].parts.length > unit.max) return null;
    return strs[0].parts.map((_, slot) => ({ at: s, span: { start: s, end }, input, output: strs.map((x) => x.parts[slot].value), unit: { unit: unit.unit, slot } }));
  } catch {
    return null;
  }
}

function styleNum(text: string, span: Span): StyleNum {
  const raw = text.slice(span.start, span.end);
  const n = plainNumber(raw);
  if (n !== null) return { kind: "static", value: n };
  const lit = literalValue(raw);
  if (typeof lit === "string" && plainNumber(lit) !== null) return { kind: "static", value: plainNumber(lit)! };
  const call = interpolateIn(text, span);
  return call ? { kind: "anim", ...call } : { kind: "computed" };
}

/**
 * Slots of a CSS value with a unit, written as a string ("10px 0px") or a
 * template literal (`${interpolate(…)}px 0px`). null when it is anything else.
 */
function unitSlots(text: string, span: Span, unit: string, max: number): StyleNum[] | null {
  const raw = text.slice(span.start, span.end).trim();
  const num = plainNumber(raw);
  if (num !== null) return num === 0 ? [{ kind: "static", value: 0 }] : null;
  const lit = literalValue(raw);
  const slotsOf = (pattern: string, exprs: Span[]): StyleNum[] | null => {
    const parts = pattern.trim().split(/\s+/);
    if (!parts.length || parts.length > max) return null;
    const out: StyleNum[] = [];
    for (const p of parts) {
      const m = p.match(new RegExp(`^(?:(-?(?:\\d+\\.?\\d*|\\.\\d+))|\\u0000(\\d+))${unit}$`));
      if (!m) return null;
      out.push(m[1] !== undefined ? { kind: "static", value: Number(m[1]) } : styleNum(text, exprs[Number(m[2])]));
    }
    return out.some((x) => x.kind === "computed") ? null : out;
  };
  if (typeof lit === "string") return slotsOf(lit, []);
  const s = skipSpace(text, span.start);
  if (text[s] !== "`" || skipToken(text, s) !== span.end) return null;
  let pattern = "";
  const exprs: Span[] = [];
  for (let j = s + 1; j < span.end - 1; ) {
    if (text[j] === "$" && text[j + 1] === "{") {
      const close = matching(text, j + 1);
      pattern += `\u0000${exprs.length}`;
      exprs.push({ start: j + 2, end: close - 1 });
      j = close;
    } else if (text[j] === "\\") return null;
    else pattern += text[j++];
  }
  return slotsOf(pattern, exprs);
}

/** Splits an expression at its top-level "*" (strings, comments and brackets skipped). */
function factors(text: string, span: Span): Span[] {
  const out: Span[] = [];
  let start = span.start;
  for (let i = span.start; i < span.end; ) {
    const sk = skipToken(text, i);
    if (sk !== i) i = sk;
    else if (CLOSE[text[i]]) i = matching(text, i);
    else if (text[i] === "*") {
      out.push({ start, end: i });
      start = ++i;
    } else i++;
  }
  out.push({ start, end: span.end });
  return out;
}

/**
 * A tag the editor treats as a <Sequence>: one, or an element of Remotion's
 * Interactive (<Interactive.Div>, <Interactive.Svg>…), which is a <Sequence>
 * around its HTML/SVG element (from, durationInFrames and style on the tag).
 */
export function isSequenceTag(name: string): boolean {
  return name === "Sequence" || /^Interactive\.[A-Z]\w*$/.test(name);
}

/** The style of a <Sequence> for the editor (null when the style is not a plain object, has a spread, or the tag lays out on its own). */
export function readSequenceStyle(text: string, tag: JsxTag): SequenceStyle | null {
  if (!isSequenceTag(tag.name) || tag.attrs.some((a) => a.name === "layout")) return null;
  const st: SequenceStyle = {
    x: { kind: "static", value: 0 },
    y: { kind: "static", value: 0 },
    scale: { kind: "static", value: 1 },
    rotation: { kind: "static", value: 0 },
    opacity: { kind: "static", value: 1 },
    crop: Object.fromEntries(CROP_VARS.map((k) => [k, { kind: "static", value: 0 }])) as Record<CropVar, StyleNum>,
    cropMask: false,
  };
  const a = tag.attrs.find((x) => x.name === "style");
  if (!a) return tag.attrs.some((x) => x.name === "...") ? null : st;
  if (!a.value || a.value.kind !== "expr") return null;
  const obj = objectProps(text, a.value);
  if (!obj || obj.props.some((p) => p.key === null)) return null;
  const C: StyleNum = { kind: "computed" };
  for (const p of obj.props) {
    const v = p.value;
    if (p.key === "translate") {
      const sl = v ? (unitSlots(text, v, "px", 2) ?? interpolateCalls(text, v, { unit: "px", max: 2 })?.map((c): StyleNum => ({ kind: "anim", ...c }))) : null;
      st.x = sl ? sl[0] : C;
      st.y = sl ? (sl[1] ?? { kind: "static", value: 0 }) : C;
    } else if (p.key === "rotate") {
      const sl = v ? (unitSlots(text, v, "deg", 1) ?? interpolateCalls(text, v, { unit: "deg", max: 1 })?.map((c): StyleNum => ({ kind: "anim", ...c }))) : null;
      st.rotation = sl ? sl[0] : C;
    } else if (p.key === "scale") st.scale = v ? styleNum(text, v) : C;
    else if (p.key && isCropVar(p.key)) st.crop[p.key] = v ? styleNum(text, v) : C;
    else if (p.key === "maskImage" || p.key === "WebkitMaskImage") st.cropMask = !!v && text.slice(v.start, v.end).includes("--crop-");
    else if (p.key === "opacity") {
      if (!v) {
        st.opacity = C;
        continue;
      }
      let base: StyleNum | null = null;
      for (const f of factors(text, v)) {
        const src = text.slice(f.start, f.end);
        const fade = src.includes(FADE_IN) ? "in" : src.includes(FADE_OUT) ? "out" : null;
        const clean = { start: f.start, end: f.start + src.replace(FADE_IN, "").replace(FADE_OUT, "").trimEnd().length };
        if (fade) {
          const call = interpolateIn(text, clean);
          if (!call || st[fade === "in" ? "fadeIn" : "fadeOut"]) {
            base = C;
            break;
          }
          st[fade === "in" ? "fadeIn" : "fadeOut"] = call;
        } else if (base) base = C;
        else base = styleNum(text, f);
      }
      st.opacity = base ?? { kind: "static", value: 1 };
    }
  }
  return st;
}

/** How a style value is written: a number, the code of an existing call, or a new interpolate(). */
export type StyleSlot =
  | { static: number }
  | { code: string }
  | { anim: { input: number[]; output: number[]; frameCode?: string; inputCode?: string; restCode?: string } };

/** The new style values of a <Sequence> (only the keys given are written; null removes the key). */
export interface SequenceStyleWrite {
  translate?: [StyleSlot, StyleSlot] | null;
  rotate?: StyleSlot | null;
  scale?: StyleSlot | null;
  opacity?: { base: StyleSlot; fadeIn?: StyleSlot; fadeOut?: StyleSlot } | null;
  /** Crop variables; the mask that reads them is added with the first one. */
  crop?: Partial<Record<CropVar, StyleSlot | null>>;
}

/** The slot of an existing value (keeps its code as written). */
export function slotOf(text: string, v: StyleNum | InterpolateCall): StyleSlot {
  if ("kind" in v && v.kind === "static") return { static: v.value };
  if ("span" in v && v.unit) {
    // One number of CSS string outputs: its own call with number outputs (same frame, range and options).
    const args = callArgsAt(text, v.at);
    const code = (a: Span) => text.slice(a.start, a.end).trim();
    const rest = args.length > 3 ? text.slice(args[3].start, args[args.length - 1].end).trim() : undefined;
    return { anim: { input: v.input, output: v.output, frameCode: code(args[0]), inputCode: code(args[1]), ...(rest ? { restCode: rest } : {}) } };
  }
  if ("span" in v) return { code: text.slice(v.span.start, v.span.end) };
  throw new RemotionEditError(t("remotionEdit.notEditable"));
}

const CLAMP = '{ extrapolateLeft: "clamp", extrapolateRight: "clamp" }';

/**
 * Writes style values of the <Sequence> at `place`. New interpolate() calls use
 * the frame of the component (`const frame = useCurrentFrame()`, added when
 * missing) and the imports from "remotion" are completed.
 */
export function writeSequenceStyle(text: string, place: CodePlace, w: SequenceStyleWrite): string {
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const slots: StyleSlot[] = [...(w.translate ?? []), w.rotate, w.scale, w.opacity?.base, w.opacity?.fadeIn, w.opacity?.fadeOut, ...Object.values(w.crop ?? {})].filter((x): x is StyleSlot => !!x);
  const needsFrame = slots.some((x) => "anim" in x && !x.anim.frameCode);
  const frame = needsFrame ? frameAt(text, pos) : null;
  const slot = (s: StyleSlot): { code: string; anim: boolean } => {
    if ("static" in s) return { code: formatNumber(s.static), anim: false };
    if ("code" in s) return { code: s.code, anim: true };
    const a = s.anim;
    return { code: `interpolate(${a.frameCode ?? frame!.name}, ${a.inputCode ?? `[${a.input.map(formatNumber).join(", ")}]`}, [${a.output.map(formatNumber).join(", ")}], ${a.restCode ?? CLAMP})`, anim: true };
  };
  const unit = (slots: StyleSlot[], u: string): string => {
    const xs = slots.map(slot);
    if (!xs.some((x) => x.anim)) return `"${xs.map((x) => `${x.code}${u}`).join(" ")}"`;
    return `\`${xs.map((x) => (x.anim ? `\${${x.code}}${u}` : `${x.code}${u}`)).join(" ")}\``;
  };
  const values: Record<string, string | null> = {};
  if (w.translate !== undefined) values.translate = w.translate && unit(w.translate, "px");
  if (w.rotate !== undefined) values.rotate = w.rotate && unit([w.rotate], "deg");
  if (w.scale !== undefined) values.scale = w.scale && slot(w.scale).code;
  if (w.opacity !== undefined) {
    const o = w.opacity;
    if (!o) values.opacity = null;
    else {
      const parts: string[] = [];
      const fades = [o.fadeIn && `${slot(o.fadeIn).code} ${FADE_IN}`, o.fadeOut && `${slot(o.fadeOut).code} ${FADE_OUT}`].filter((x): x is string => !!x);
      if (!("static" in o.base) || o.base.static !== 1 || !fades.length) parts.push(slot(o.base).code);
      parts.push(...fades);
      values.opacity = parts.length === 1 && parts[0] === "1" ? null : parts.join(" * ");
    }
  }
  for (const [k, sl] of Object.entries(w.crop ?? {})) values[k] = sl ? slot(sl).code : null;
  if (Object.values(w.crop ?? {}).some(Boolean)) {
    const tag = jsxTagAt(text, pos);
    const cur = readSequenceStyle(text, tag);
    if (!cur?.cropMask) {
      values.maskImage = JSON.stringify(CROP_MASK_IMAGE);
      values.maskComposite = '"intersect"';
      values.maskRepeat = '"no-repeat"';
    }
  }
  const styled = diffEdit(text, setJsxStyle(text, place, values, true));
  const edits: TextEdit[] = [...(styled ? [styled] : []), ...(frame?.edits ?? [])];
  const uses = Object.values(values).join(" ");
  edits.push(...remotionImports(text, [...(/\binterpolate\(/.test(uses) ? ["interpolate"] : []), ...(frame?.edits.length ? ["useCurrentFrame"] : [])]));
  return applyEdits(text, edits);
}

/** Imports from "remotion" that are missing (edits at the top of the file). */
export function remotionImports(text: string, names: string[]): TextEdit[] {
  if (!names.length) return [];
  const re = /import\s*\{([^}]*)\}\s*from\s*["']remotion["']/;
  const m = re.exec(text);
  if (m) {
    const have = m[1].split(",").map((x) => x.trim().split(/\s+as\s+/).pop()!.trim()).filter(Boolean);
    const add = names.filter((n) => !have.includes(n));
    if (!add.length) return [];
    const close = m.index + m[0].indexOf("}");
    const inner = m[1].replace(/\s+$/, "");
    const at = m.index + m[0].indexOf("{") + 1 + inner.length;
    const comma = inner.trim() === "" ? " " : inner.trim().endsWith(",") ? " " : ", ";
    return [{ start: at, end: close, text: `${comma}${add.join(", ")}${m[1].slice(inner.length) || " "}` }];
  }
  if (names.every((n) => new RegExp(`\\b${n}\\b`).test(text.replace(/\/\/.*$/gm, "")) && new RegExp(`import[^;]*\\b${n}\\b`).test(text))) return [];
  let at = 0;
  const imp = /^import[\s\S]*?from\s*["'][^"']+["'];?[^\n]*\n/gm;
  for (let x = imp.exec(text); x; x = imp.exec(text)) at = x.index + x[0].length;
  return [{ start: at, end: at, text: `import { ${names.join(", ")} } from "remotion";\n` }];
}

/** Brackets open at `pos` (outermost first), scanning the file from the start. */
function openBrackets(text: string, pos: number): { ch: string; at: number }[] {
  const stack: { ch: string; at: number }[] = [];
  for (let i = 0; i < pos; ) {
    const sk = skipToken(text, i);
    if (sk !== i) {
      i = sk;
      continue;
    }
    const c = text[i];
    if (CLOSE[c]) stack.push({ ch: c, at: i });
    else if (c === ")" || c === "]" || c === "}") {
      if (stack.length && CLOSE[stack[stack.length - 1].ch] === c) stack.pop();
    }
    i++;
  }
  return stack;
}

const NOT_FUNCTION = new Set(["if", "for", "while", "switch", "catch", "with", "return", "typeof"]);

/** The functions around `pos` (outermost first): a block body ("{") or an arrow's expression body ("("). */
function functionsAt(text: string, pos: number): { kind: "block" | "expr"; open: number }[] {
  const out: { kind: "block" | "expr"; open: number }[] = [];
  for (const b of openBrackets(text, pos)) {
    const before = text.slice(Math.max(0, b.at - 400), b.at);
    if (/=>\s*$/.test(before)) out.push({ kind: b.ch === "{" ? "block" : "expr", open: b.at });
    else if (b.ch === "{") {
      const m = before.match(/\)\s*(?::[^{}()=;]*)?\s*$/);
      if (!m) continue;
      const close = b.at - m[0].length;
      // The "(" that the ")" closes: the name before it says whether this is a function.
      let depth = 0;
      let open = -1;
      for (let i = close; i >= 0; i--) {
        if (text[i] === ")") depth++;
        else if (text[i] === "(" && --depth === 0) {
          open = i;
          break;
        }
      }
      const head = open > 0 ? text.slice(Math.max(0, open - 200), open) : "";
      const word = head.match(/([A-Za-z_$][\w$]*)\s*(?:<[^<>]*>)?\s*$/)?.[1];
      if (/function\s*\*?\s*[\w$]*\s*(?:<[^<>]*>)?\s*$/.test(head) || (word && !NOT_FUNCTION.has(word))) out.push({ kind: "block", open: b.at });
    }
  }
  return out;
}

/** True when `at` is at the top level of the block that opens at `open`. */
function topLevel(text: string, open: number, at: number): boolean {
  let depth = 0;
  for (let i = open + 1; i < at; ) {
    const sk = skipToken(text, i);
    if (sk !== i) {
      i = sk;
      continue;
    }
    if (CLOSE[text[i]]) depth++;
    else if (text[i] === ")" || text[i] === "]" || text[i] === "}") depth--;
    if (depth < 0) return false;
    i++;
  }
  return depth === 0;
}

/**
 * The name of the component's frame at `pos` (a `const x = useCurrentFrame()`
 * in a function around it), with the edits that declare it when there is none.
 */
export function frameAt(text: string, pos: number): { name: string; edits: TextEdit[] } {
  const fns = functionsAt(text, pos);
  if (!fns.length) throw new RemotionEditError(t("remotionEdit.noComponent"));
  for (const f of [...fns].reverse()) {
    if (f.kind !== "block") continue;
    const re = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*useCurrentFrame\s*\(\s*\)/g;
    re.lastIndex = f.open;
    for (let m = re.exec(text); m && m.index < pos; m = re.exec(text)) if (topLevel(text, f.open, m.index)) return { name: m[1], edits: [] };
  }
  const f = fns[0];
  const region = f.kind === "block" ? text.slice(f.open, matching(text, f.open)) : text.slice(f.open, matching(text, f.open));
  const name = /\b(const|let|var)\s+frame\b|\bframe\s*[,)=:]/.test(region) ? "chrisFrame" : "frame";
  const lineStart = text.lastIndexOf("\n", f.open) + 1;
  const indent = text.slice(lineStart).match(/^[ \t]*/)![0];
  if (f.kind === "block") return { name, edits: [{ start: f.open + 1, end: f.open + 1, text: `\n${indent}  const ${name} = useCurrentFrame();` }] };
  const close = matching(text, f.open);
  return {
    name,
    edits: [
      { start: f.open, end: f.open, text: `{\n${indent}  const ${name} = useCurrentFrame();\n${indent}  return ` },
      { start: close, end: close, text: `;\n${indent}}` },
    ],
  };
}

/** Shifts by `d` the inputs of every interpolate() with literal ranges inside the style of the tag at `place` (`only`: those starting at these offsets). */
export function shiftStyleInputs(text: string, place: CodePlace, d: number, only?: (call: InterpolateCall) => boolean): string {
  if (!d) return text;
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const tag = jsxTagAt(text, pos);
  const a = tag.attrs.find((x) => x.name === "style");
  if (!a?.value) return text;
  const edits: TextEdit[] = [];
  const re = /(?:[A-Za-z_$][\w$]*\.)?interpolate\s*\(/g;
  re.lastIndex = a.value.start;
  for (let m = re.exec(text); m && m.index < a.value.end; m = re.exec(text)) {
    if (m.index > 0 && /[\w$]/.test(text[m.index - 1])) continue;
    const span = { start: m.index, end: matching(text, m.index + m[0].length - 1) };
    const call = interpolateIn(text, span) ?? interpolateCalls(text, span, { unit: "px", max: 2 })?.[0] ?? interpolateCalls(text, span, { unit: "deg", max: 1 })?.[0];
    if (!call || (only && !only(call))) continue;
    const ins = numberArray(text, callArgsAt(text, m.index)[1])!;
    for (const it of ins) edits.push({ start: it.start, end: it.end, text: itemCode(it, it.value + d) });
  }
  return applyEdits(text, edits);
}

// ------------------------------------------------------------------ audio volume

/**
 * The `volume` of an <Audio>: a number, or a callback with a linear fade
 * `(f) => interpolate(f, [0, 15, 75, 90], [0, 0.8, 0.8, 0], …)` (frames of the
 * audio). null when it is something else.
 */
export function readAudioVolume(text: string, tag: JsxTag): { volume: number; fadeIn: number; fadeOut: number } | null {
  const a = tag.attrs.find((x) => x.name === "volume");
  if (!a) return tag.attrs.some((x) => x.name === "...") ? null : { volume: 1, fadeIn: 0, fadeOut: 0 };
  if (!a.value || a.value.kind !== "expr") return null;
  const raw = text.slice(a.value.start, a.value.end);
  const n = plainNumber(raw);
  if (n !== null) return { volume: n, fadeIn: 0, fadeOut: 0 };
  const m = raw.match(/^\s*\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>\s*/);
  if (!m) return null;
  const body = { start: a.value.start + m[0].length, end: a.value.end };
  const call = interpolateIn(text, body);
  if (!call) return null;
  // The callback's parameter must be what it interpolates.
  const first = callArgsAt(text, call.at)[0];
  if (text.slice(first.start, first.end).trim() !== m[1]) return null;
  const { input: i, output: o } = call;
  const level = Math.max(...o);
  const n0 = i.length;
  if (n0 === 2 && o[0] === 0 && i[0] === 0) return { volume: o[1], fadeIn: i[1], fadeOut: 0 };
  if (n0 === 2 && o[1] === 0) return { volume: o[0], fadeIn: 0, fadeOut: i[1] - i[0] };
  if (n0 === 4 && i[0] === 0 && o[0] === 0 && o[3] === 0 && o[1] === o[2]) return { volume: level, fadeIn: i[1], fadeOut: i[3] - i[2] };
  return null;
}

/** The code of a volume with fades (frames; `length`: frames the audio plays), for `volume={…}`; null for 1 without fades. */
export function audioVolumeCode(volume: number, fadeIn: number, fadeOut: number, length: number): string | null {
  const v = formatNumber(volume);
  if (!fadeIn && !fadeOut) return volume === 1 ? null : v;
  if (fadeIn + fadeOut > length) throw new RemotionEditError(t("remotionEdit.fadesLong"));
  const ins: number[] = [];
  const outs: string[] = [];
  if (fadeIn) ins.push(0, fadeIn), outs.push("0", v);
  if (fadeOut) ins.push(length - fadeOut, length), outs.push(v, "0");
  return `(f) => interpolate(f, [${ins.map(formatNumber).join(", ")}], [${outs.join(", ")}], ${CLAMP})`;
}

/** Sets the volume (and fades) of the <Audio> at `place`, completing the imports. */
export function setAudioVolume(text: string, place: CodePlace, code: string | null): string {
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const tag = jsxTagAt(text, pos);
  if (!readAudioVolume(text, tag)) throw new RemotionEditError(t("remotionEdit.computed", { name: "volume", line: place.line }));
  const a = tag.attrs.find((x) => x.name === "volume");
  const edits: TextEdit[] = [];
  if (code === null) {
    if (a) {
      let s = a.span.start;
      while (s > 0 && (text[s - 1] === " " || text[s - 1] === "\t")) s--;
      edits.push({ start: s, end: a.span.end, text: "" });
    }
  } else if (a) edits.push({ start: a.value!.start, end: a.value!.end, text: code });
  else edits.push({ start: tag.nameEnd, end: tag.nameEnd, text: ` volume={${code}}` });
  if (code?.includes("interpolate(")) edits.push(...remotionImports(text, ["interpolate"]));
  return applyEdits(text, edits);
}

// ------------------------------------------------------------------ text

/** A text child of JSX: literal text (or a string in braces), or another expression in braces. */
export type JsxTextNode = { kind: "text"; start: number; end: number; value: string } | { kind: "expr"; start: number; end: number; code: string };

/** The text children of the JSX element at `pos` and of the elements inside it (attributes aside). */
export function jsxTextNodes(text: string, pos: number): JsxTextNode[] {
  const out: JsxTextNode[] = [];
  const walk = (at: number): number => {
    if (text.startsWith("<>", at)) return children(at + 2, "");
    const tag = jsxTagAt(text, at);
    return tag.selfClosing ? tag.end : children(tag.end, tag.name);
  };
  const children = (i: number, name: string): number => {
    let runStart = i;
    const flush = (end: number) => {
      const raw = text.slice(runStart, end);
      if (raw.trim()) {
        const lead = raw.length - raw.trimStart().length;
        out.push({ kind: "text", start: runStart + lead, end: runStart + raw.trimEnd().length, value: raw.trim().replace(/\s*\n\s*/g, " ") });
      }
    };
    while (i < text.length) {
      const c = text[i];
      if (c === "{") {
        flush(i);
        const end = matching(text, i);
        const code = text.slice(i + 1, end - 1).trim();
        if (!code.startsWith("/*")) {
          const str = code.match(/^(["'])((?:\\.|(?!\1)[^\\\n])*)\1$/);
          if (str) {
            let value: string;
            try {
              value = str[1] === '"' ? (JSON.parse(code) as string) : (JSON.parse(`"${str[2].replace(/"/g, '\\"').replace(/\\'/g, "'")}"`) as string);
            } catch {
              value = str[2];
            }
            out.push({ kind: "text", start: i, end, value });
          } else if (code) out.push({ kind: "expr", start: i, end, code });
        }
        i = runStart = end;
      } else if (c === "<" && text[i + 1] === "/") {
        flush(i);
        const m = text.slice(i).match(/^<\/\s*([A-Za-z_$][\w$.:-]*)?\s*>/);
        if (!m || (m[1] ?? "") !== name) throw new RemotionEditError(t("remotionEdit.unreadable"));
        return i + m[0].length;
      } else if (c === "<") {
        flush(i);
        i = runStart = walk(i);
      } else i++;
    }
    throw new RemotionEditError(t("remotionEdit.unreadable"));
  };
  walk(pos);
  return out;
}

/** The code of a JSX text: as written when it is plain, else a string in braces. */
export function jsxTextCode(value: string): string {
  return /^[^{}<>\n]+$/.test(value) && value.trim() === value && value !== "" ? value : `{${JSON.stringify(value)}}`;
}

/** A literal for a value of defaultProps (string, number, boolean). */
export function literalCode(v: unknown): string {
  if (typeof v === "number" && Number.isFinite(v)) return formatNumber(v);
  if (typeof v === "boolean") return String(v);
  return JSON.stringify(String(v ?? ""));
}

// ------------------------------------------------------------------ spring()

const SPRING_KEYS = ["delay", "durationInFrames", "from", "to"] as const;
export type SpringValues = Partial<Record<(typeof SPRING_KEYS)[number], number>>;

/** The literal timing of the spring({…}) at `place` (absent keys left out); null when its config is not a plain object or one of them is computed. */
export function readSpring(text: string, place: CodePlace): SpringValues | null {
  try {
    const pos = offsetOf(text, place);
    if (pos === null) return null;
    const args = callArgsAt(text, pos);
    const obj = args[0] ? objectProps(text, args[0]) : null;
    if (!obj || obj.props.some((p) => p.key === null)) return null;
    const out: SpringValues = {};
    for (const k of SPRING_KEYS) {
      const p = obj.props.find((x) => x.key === k);
      if (!p) continue;
      const v = p.value ? plainNumber(text.slice(p.value.start, p.value.end)) : null;
      if (v === null) return null;
      out[k] = v;
    }
    return out;
  } catch {
    return null;
  }
}

/** Sets (null: removes) timing keys of the spring({…}) at `place`. */
export function setSpring(text: string, place: CodePlace, values: SpringValues | Record<string, number | null>): string {
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const args = callArgsAt(text, pos);
  const obj = args[0] ? objectProps(text, args[0]) : null;
  if (!obj || obj.props.some((p) => p.key === null)) throw new RemotionEditError(t("remotionEdit.computedRange", { line: place.line }));
  const code: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(values)) code[k] = v === null || v === undefined ? null : formatNumber(v);
  return editObject(text, obj, code, false, place.line);
}
