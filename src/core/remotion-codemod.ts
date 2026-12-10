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

/** The items of an array literal made only of plain numbers (null when it is anything else). */
export function numberArray(text: string, span: Span): (Span & { value: number })[] | null {
  const a = skipSpace(text, span.start);
  if (text[a] !== "[") return null;
  const end = matching(text, a);
  if (text.slice(end, span.end).trim()) return null;
  const items: (Span & { value: number })[] = [];
  let start = a + 1;
  for (let i = start; i < end; i++) {
    if (text[i] === "," || i === end - 1) {
      const raw = text.slice(start, i);
      if (raw.trim()) {
        const v = plainNumber(raw.replace(/\/\*[\s\S]*?\*\//g, ""));
        if (v === null) return null;
        items.push({ start: skipSpace(text, start), end: start + raw.trimEnd().length, value: v });
      }
      start = i + 1;
    } else if (/[[({"'`]/.test(text[i])) return null;
  }
  return items;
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
export function editInterpolate(text: string, place: CodePlace, o: { input?: [number, number][]; output?: [number, number][]; remove?: number }): string {
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const args = callArgsAt(text, pos);
  const input = args.length >= 3 ? numberArray(text, args[1]) : null;
  const output = args.length >= 3 ? numberArray(text, args[2]) : null;
  if (!input || !output || input.length !== output.length) throw new RemotionEditError(t("remotionEdit.computedRange", { line: place.line }));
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
    for (const arr of [input, output]) {
      const span = k === 0 ? { start: arr[0].start, end: arr[1].start } : { start: arr[k - 1].end, end: arr[k].end };
      edits.push({ span, text: "" });
    }
    ins.splice(k, 1);
  } else {
    for (const [i] of o.input ?? []) edits.push({ span: input[i], text: formatNumber(ins[i]) });
    for (const [i, v] of o.output ?? []) {
      if (i < 0 || i >= output.length) throw new RemotionEditError(t("remotionEdit.notFound"));
      edits.push({ span: output[i], text: formatNumber(v) });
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
export function setJsxStyle(text: string, place: CodePlace, values: Record<string, string | null>): string {
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const tag = jsxTagAt(text, pos);
  const a = tag.attrs.find((x) => x.name === "style");
  const add = Object.entries(values).filter((e): e is [string, string] => e[1] !== null);
  if (!a) {
    if (tag.attrs.some((x) => x.name === "...")) throw new RemotionEditError(t("remotionEdit.computed", { name: "style", line: place.line }));
    if (!add.length) return text;
    return `${text.slice(0, tag.nameEnd)} style={{ ${add.map(([k, v]) => `${k}: ${v}`).join(", ")} }}${text.slice(tag.nameEnd)}`;
  }
  const obj = a.value?.kind === "expr" ? objectProps(text, a.value) : null;
  if (!obj || obj.props.some((p) => p.key === null)) throw new RemotionEditError(t("remotionEdit.computed", { name: "style", line: place.line }));
  const edits: { span: Span; text: string }[] = [];
  const missing: [string, string][] = [];
  for (const [k, v] of Object.entries(values)) {
    const p = obj.props.find((x) => x.key === k);
    if (p && (!p.value || literalValue(text.slice(p.value.start, p.value.end)) === null)) throw new RemotionEditError(t("remotionEdit.computed", { name: k, line: place.line }));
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
    const ins = missing.map(([k, v]) => `${k}: ${v}`).join(", ");
    if (last) edits.push({ span: { start: last.span.end, end: last.span.end }, text: `, ${ins}` });
    else edits.push({ span: { start: obj.open + 1, end: obj.close }, text: ` ${ins} ` });
  }
  edits.sort((x, y) => y.span.start - x.span.start);
  let out = text;
  for (const e of edits) out = out.slice(0, e.span.start) + e.text + out.slice(e.span.end);
  return out;
}

/** Adds a keyframe (input, output) to the interpolate() at `place`, in order of input. */
export function addInterpolatePoint(text: string, place: CodePlace, input: number, output: number): string {
  const pos = offsetOf(text, place);
  if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
  const args = callArgsAt(text, pos);
  const ins = args.length >= 3 ? numberArray(text, args[1]) : null;
  const outs = args.length >= 3 ? numberArray(text, args[2]) : null;
  if (!ins || !outs || ins.length !== outs.length || !ins.length) throw new RemotionEditError(t("remotionEdit.computedRange", { line: place.line }));
  if (ins.some((x) => x.value === input)) throw new RemotionEditError(t("remotionEdit.kfExists"));
  const k = ins.findIndex((x) => x.value > input);
  const at = (arr: (Span & { value: number })[], v: number) =>
    k < 0 ? { pos: arr[arr.length - 1].end, text: `, ${formatNumber(v)}` } : { pos: arr[k].start, text: `${formatNumber(v)}, ` };
  const e1 = at(outs, output);
  const e2 = at(ins, input);
  // The output range comes after the input range: edit it first.
  let out = text.slice(0, e1.pos) + e1.text + text.slice(e1.pos);
  out = out.slice(0, e2.pos) + e2.text + out.slice(e2.pos);
  return out;
}
