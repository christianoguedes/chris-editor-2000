/**
 * The parameters of a Remotion composition as variables of the editor.
 *
 * A composition can declare a zod `schema` for its props (and always has
 * `defaultProps`). The editor shows flat props as fields in the inspector
 * ("Textos / Variáveis"), the same fields HyperFrames variables use: a clip
 * gives its own values, the live page receives them as input props and the
 * render passes them to `renderMediaOnWeb`.
 *
 * Only top-level props of simple types become variables (string, number,
 * boolean, enum and colors: `zColor()` from `@remotion/zod-types`, or a
 * default that looks like a color). Without a schema the types come from
 * the default values.
 *
 * Browser-safe and dependency free: it reads zod's own structure (zod 4,
 * `_zod.def`, with a fallback to zod 3's `_def`), so it runs in the probe
 * page with whatever zod the animation bundles.
 */
import { VARIABLE_ID, type VariableDecl } from "./hf-variables.js";

type Obj = Record<string, unknown>;

const COLOR_BRAND = "__remotion-color";
const TEXTAREA_BRAND = "__remotion-textarea";
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** Most variables one composition shows. */
const MAX_VARIABLES = 64;

interface Node {
  type: string;
  def: Obj;
  schema: Obj;
}

/** zod 4 (`_zod.def.type`) or zod 3 (`_def.typeName`, "ZodString" → "string"). */
function node(s: unknown): Node | null {
  if (!s || (typeof s !== "object" && typeof s !== "function")) return null;
  const o = s as Obj;
  const z4 = (o._zod as Obj | undefined)?.def as Obj | undefined;
  if (z4 && typeof z4.type === "string") return { type: z4.type, def: z4, schema: o };
  const z3 = o._def as Obj | undefined;
  if (z3 && typeof z3.typeName === "string") return { type: z3.typeName.replace(/^Zod/, "").toLowerCase(), def: z3, schema: o };
  return null;
}

const describe = (n: Node): string | undefined => {
  const d = n.schema.description ?? n.def.description;
  return typeof d === "string" && d ? d : undefined;
};

const defaultOf = (n: Node): unknown => {
  const v = n.def.defaultValue;
  return typeof v === "function" ? (v as () => unknown)() : v;
};

/** The zod object's shape (zod 4 `def.shape`, zod 3 `def.shape()`). */
function shapeOf(n: Node): Obj | null {
  const sh = n.def.shape;
  const v = typeof sh === "function" ? (sh as () => unknown)() : sh;
  return v && typeof v === "object" ? (v as Obj) : null;
}

/** One prop's declaration from its zod schema, or null when it is not a simple type. */
function fromSchema(id: string, s: unknown, fallback: unknown): VariableDecl | null {
  let n = node(s);
  let def: unknown = fallback;
  const descs: string[] = [];
  // Unwrap default/optional/nullable/readonly/catch, keeping the default and the descriptions.
  for (let i = 0; n && i < 8; i++) {
    const d = describe(n);
    if (d) descs.push(d);
    if (n.type === "default" || n.type === "prefault") {
      if (def === undefined) def = defaultOf(n);
      n = node(n.def.innerType);
    } else if (["optional", "nullable", "readonly", "catch", "nonoptional"].includes(n.type)) n = node(n.def.innerType);
    else if (n.type === "effects" || n.type === "pipe") n = node(n.def.schema ?? n.def.in);
    else break;
  }
  if (!n) return null;
  const brand = descs.find((d) => d === COLOR_BRAND || d === TEXTAREA_BRAND);
  const label = descs.find((d) => d !== COLOR_BRAND && d !== TEXTAREA_BRAND);
  const out: VariableDecl = { id, type: "string" };
  if (label) out.label = label.slice(0, 80);
  if (n.type === "string") {
    out.type = brand === COLOR_BRAND ? "color" : "string";
    const max = n.schema.maxLength;
    if (typeof max === "number" && Number.isFinite(max)) out.maxLength = max;
    if (typeof def === "string") out.default = def;
  } else if (n.type === "number") {
    out.type = "number";
    for (const [k, v] of [["min", n.schema.minValue], ["max", n.schema.maxValue]] as const) if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    if (typeof def === "number") out.default = def;
  } else if (n.type === "boolean") {
    out.type = "boolean";
    if (typeof def === "boolean") out.default = def;
  } else if (n.type === "enum" || n.type === "nativeenum") {
    const e = n.def.entries ?? n.def.values;
    const values = (Array.isArray(e) ? e : e && typeof e === "object" ? Object.values(e as Obj) : []).filter((v): v is string => typeof v === "string");
    if (!values.length) return null;
    out.type = "enum";
    out.options = values.map((value) => ({ value }));
    if (typeof def === "string") out.default = def;
  } else if (n.type === "literal") {
    return null;
  } else return null;
  return out;
}

/** One prop's declaration from its default value alone. */
function fromValue(id: string, v: unknown): VariableDecl | null {
  if (typeof v === "string") return { id, type: HEX.test(v) ? "color" : "string", default: v };
  if (typeof v === "number" && Number.isFinite(v)) return { id, type: "number", default: v };
  if (typeof v === "boolean") return { id, type: "boolean", default: v };
  return null;
}

/**
 * The variables of a composition: from its zod schema when it has one (an
 * object schema), else from its default props. Props that are objects,
 * arrays, functions or have ids unusable as variable ids are left out.
 */
export function remotionVariables(schema: unknown, defaultProps: Obj | null | undefined): VariableDecl[] {
  const defaults = defaultProps && typeof defaultProps === "object" ? defaultProps : {};
  const out: VariableDecl[] = [];
  const seen = new Set<string>();
  const push = (d: VariableDecl | null) => {
    if (!d || seen.has(d.id) || !VARIABLE_ID.test(d.id) || out.length >= MAX_VARIABLES) return;
    seen.add(d.id);
    out.push(d);
  };
  const n = node(schema);
  const shape = n && n.type === "object" ? shapeOf(n) : null;
  if (shape) {
    for (const [id, s] of Object.entries(shape)) push(fromSchema(id, s, defaults[id]));
    return out;
  }
  for (const [id, v] of Object.entries(defaults)) push(fromValue(id, v));
  return out;
}
