/**
 * Variables of HyperFrames compositions, per clip.
 *
 * A composition declares its variables in `data-composition-variables` (on
 * `<html>` or on its root element) and binds them with `data-var-text`,
 * `data-var-src` or `var(--id)` in CSS. A clip of the project can give its
 * own values (`clip.variables`): the live preview injects them into the page,
 * the render passes them to the HyperFrames CLI (`--variables-file`), and the
 * render cache keeps one WebM per set of values.
 *
 * Browser-safe (no Node imports): the inspector, the preview engine, the
 * server and the render all use it.
 */
import { hashString, stableJson } from "./content-key.js";

export type VariableValue = string | number | boolean;
export type VariableValues = Record<string, VariableValue>;

/** One declared variable (HyperFrames format; extra fields kept as they are). */
export interface VariableDecl {
  id: string;
  /** "string" | "number" | "color" | "boolean" | "enum" (others are shown as text). */
  type: string;
  label?: string;
  default?: unknown;
  /** enum */
  options?: { value: string; label?: string }[];
  /** number */
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** string */
  placeholder?: string;
  maxLength?: number;
}

/** A variable id: usable as `data-var-text`, a JSON key and a CSS custom property (`--id`). */
export const VARIABLE_ID = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** The declarations of a `data-composition-variables` value (invalid entries are skipped). */
export function parseDeclarations(json: string | null | undefined): VariableDecl[] {
  if (!json) return [];
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: VariableDecl[] = [];
  const seen = new Set<string>();
  for (const x of list) {
    if (!x || typeof x !== "object" || Array.isArray(x)) continue;
    const r = x as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    const d: VariableDecl = { id: r.id, type: typeof r.type === "string" ? r.type : "string" };
    if (r.label !== undefined) d.label = String(r.label);
    if ("default" in r) d.default = r.default;
    if (Array.isArray(r.options))
      d.options = r.options
        .map((o) => (o && typeof o === "object" ? { value: String((o as Record<string, unknown>).value ?? ""), label: (o as Record<string, unknown>).label === undefined ? undefined : String((o as Record<string, unknown>).label) } : { value: String(o) }))
        .filter((o) => o.value !== "");
    for (const k of ["min", "max", "step", "maxLength"] as const) if (typeof r[k] === "number") d[k] = r[k] as number;
    for (const k of ["unit", "placeholder"] as const) if (typeof r[k] === "string") d[k] = r[k] as string;
    out.push(d);
  }
  return out;
}

const ENTITIES: Record<string, string> = { quot: '"', apos: "'", amp: "&", lt: "<", gt: ">", "#39": "'", "#34": '"' };
const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k in ENTITIES) return ENTITIES[k];
    if (k.startsWith("#x")) return String.fromCodePoint(parseInt(k.slice(2), 16));
    if (k.startsWith("#")) return String.fromCodePoint(Number(k.slice(1)));
    return m;
  });

/** Opening tags of an HTML text (quoted attribute values may contain `>`). */
function openingTags(html: string): string[] {
  const out: string[] = [];
  const re = /<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) out.push(m[0]);
  return out;
}
function tagAttr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? "") : null;
}

/**
 * The composition's own declarations: on `<html>`, else on its root element
 * (the one with data-composition-id and a size), as the HyperFrames runtime
 * reads them for the top-level composition.
 */
export function declaredVariables(html: string): VariableDecl[] {
  // Without comments and script/style bodies: a `<` in them is not a tag.
  const clean = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b([^>]*)>[\s\S]*?<\/\1\s*>/gi, "<$1$2></$1>");
  const tags = openingTags(clean);
  const htmlTag = tags.find((t) => /^<html[\s>]/i.test(t));
  const onHtml = htmlTag ? tagAttr(htmlTag, "data-composition-variables") : null;
  if (onHtml) return parseDeclarations(onHtml);
  const roots = tags.filter((t) => tagAttr(t, "data-composition-id") !== null);
  const root = roots.find((t) => tagAttr(t, "data-width") && tagAttr(t, "data-height")) ?? roots[0];
  return root ? parseDeclarations(tagAttr(root, "data-composition-variables")) : [];
}

/** The value a declaration takes for `v` (null: not a valid value of its type). */
export function coerceValue(d: Pick<VariableDecl, "type" | "options">, v: unknown): VariableValue | null {
  switch (d.type) {
    case "number": {
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.replace(",", ".")) : NaN;
      return Number.isFinite(n) ? n : null;
    }
    case "boolean":
      return typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : null;
    case "color":
      return typeof v === "string" && v.trim() ? v.trim() : null;
    case "enum":
      return typeof v === "string" && (!d.options?.length || d.options.some((o) => o.value === v)) ? v : null;
    default:
      return typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null;
  }
}

const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);

/**
 * The values of a clip that differ from the composition's defaults: only
 * declared ids (when the declarations are known), valid for their type and
 * not equal to the default. Undefined when nothing is custom: the clip then
 * shows (and renders) exactly like the composition.
 */
export function customValues(values: Record<string, unknown> | undefined, decls?: VariableDecl[]): VariableValues | undefined {
  if (!values) return undefined;
  const out: VariableValues = {};
  for (const id of Object.keys(values).sort()) {
    const v = values[id];
    if (v === undefined || v === null) continue;
    if (decls) {
      const d = decls.find((x) => x.id === id);
      if (!d) continue;
      const c = coerceValue(d, v);
      if (c === null || ("default" in d && same(c, d.default))) continue;
      out[id] = c;
    } else if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[id] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Short key of a set of values (part of the render cache's file name). */
export function valuesKey(values: VariableValues): string {
  return hashString(stableJson(values));
}
