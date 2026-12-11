/**
 * The sequence view of a Remotion animation (read-only): its <Sequence>s,
 * <Audio>s, <Video>s… as tracks and its interpolate()/spring() calls as
 * keyframes, built from what the probe saw while seeking through every frame
 * (src/remotion-page/runtime.ts). Runs in the browser too: no Node modules.
 */
import type { SequenceElement, SequenceElementKind, SequenceKeyframe, SequenceModel, SequenceOp, SequenceTween } from "./hf-edit.js";
import { t } from "../i18n/index.js";
import { CROP_MAX, CROP_VARS, isCropVar, type CropVar } from "./crop-css.js";
import type { SequenceProp, SequenceValues } from "./hf-edit.js";
import {
  addInterpolatePoint,
  callArgsAt,
  type CodeVars,
  isSequenceTag,
  solveNames,
  withCodeVars,
  editInterpolate,
  type InterpolateCall,
  jsxTagAt,
  offsetOf,
  placeOf,
  readInterpolate,
  readJsxNumber,
  readSequenceStyle,
  RemotionEditError,
  type SequenceStyle,
  type SequenceStyleWrite,
  setJsxNumber,
  shiftStyleInputs,
  slotOf,
  type StyleNum,
  type StyleSlot,
  audioVolumeCode,
  jsxElementSpan,
  readJsxStyle,
  setJsxStyle,
  jsxTextCode,
  jsxTextNodes,
  type JsxTextNode,
  literalCode,
  readAudioVolume,
  readSpring,
  setJsxObject,
  setSpring,
  setAudioVolume,
  swapJsxSiblings,
  writeSequenceStyle,
} from "./remotion-codemod.js";

/** One sequence the probe saw (the runtime's ProbeSequence). */
/** Remotion tags that play sound (a `muted` prop silences them). */
const MEDIA_TAG = /^(Audio|Video|OffthreadVideo|Html5Audio|Html5Video|AudioForPreview)$|\.(Audio|Video)$/;

export interface RemotionProbeSequence {
  key: string;
  type: string;
  name: string;
  from: number;
  duration: number;
  parent: string | null;
  showInTimeline: boolean;
  src?: string;
  startMediaFrom?: number;
  playbackRate?: number;
  order: number;
  loc?: string;
  /** Where its JSX is (file relative to the folder, 1-based line, 0-based column). */
  source?: RemotionSource;
}

export interface RemotionSource {
  file: string;
  line: number;
  column: number;
}

/** One interpolate()/spring() call (the runtime's ProbeCall), with its place in the source when known. */
export interface RemotionProbeCall {
  kind: "interpolate" | "spring";
  loc: string;
  inputRange?: (number | string)[];
  outputRange?: (number | string)[];
  easing?: boolean;
  delay?: number;
  frames?: number;
  from?: number;
  to?: number;
  offset: number | null;
  first: number;
  last: number;
  /** File (relative to the animation's folder, "/" separators), 1-based line, and the name it is assigned to. */
  source?: RemotionSource & { prop: string };
}

export interface RemotionSequenceInput {
  id: string;
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  sequences?: RemotionProbeSequence[];
  calls?: RemotionProbeCall[];
  /** The composition's props as variables (remotion-props.ts). */
  variables?: { id: string; type: string; label?: string; default?: unknown }[];
}

export const REMOTION_ROOT_ID = "root";

/** The props a <Sequence>'s style animates (CSS translate x/y, scale, rotate, opacity). */
export const STYLE_PROPS = ["x", "y", "scale", "rotation", "opacity"] as const satisfies readonly SequenceProp[];
export type StyleProp = (typeof STYLE_PROPS)[number];
/** Everything the inspector writes in a <Sequence>'s style: the transform props and the crop variables. */
export const STYLE_VALUES = [...STYLE_PROPS, ...CROP_VARS] as const satisfies readonly SequenceProp[];
export type StyleValue = (typeof STYLE_VALUES)[number];
/** The value of one of them as the style has it. */
export const styleNumOf = (st: SequenceStyle, p: StyleValue): StyleNum => (isCropVar(p) ? st.crop[p] : st[p]);
const clampStyle = (p: StyleValue, v: number) => (p === "opacity" ? Math.min(1, Math.max(0, v)) : isCropVar(p) ? Math.min(CROP_MAX[p], Math.max(0, v)) : v);

/** True when every animatable value of the style is a literal or an interpolate() with literal ranges. */
export function styleEditable(st: SequenceStyle | null): st is SequenceStyle {
  return !!st && STYLE_PROPS.every((p) => st[p].kind !== "computed");
}

/** "public/x.mp3" for a staticFile() URL ("<base>/public/x.mp3"); undefined for remote or other URLs. */
export function remotionPublicSrc(src: string | undefined): string | undefined {
  if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src)) return undefined;
  const i = src.indexOf("/public/");
  if (i < 0) return undefined;
  try {
    return `public/${decodeURIComponent(src.slice(i + 8).split(/[?#]/)[0])}`;
  } catch {
    return undefined;
  }
}

const kindOf = (type: string): SequenceElementKind => (type === "audio" ? "audio" : type === "video" ? "video" : "visual");

const typeLabel = (type: string): string =>
  type === "audio" ? "Audio" : type === "video" ? "Video" : type === "image" ? "Img" : type === "sequence" ? "Sequence" : type;

/** The sequence model of a probed Remotion composition. Every part is read-only. */
export function remotionSequenceModel(p: RemotionSequenceInput): SequenceModel {
  const fps = p.fps > 0 ? p.fps : 30;
  const total = p.durationInFrames / fps;
  const sec = (f: number) => f / fps;
  const base = (): Pick<SequenceElement, "base" | "tweens" | "dissolve" | "cssAnimations"> => ({ base: {}, tweens: [], dissolve: {}, cssAnimations: [] });
  const root: SequenceElement = {
    id: REMOTION_ROOT_ID,
    idSource: "computed",
    selector: "",
    tag: "Composition",
    kind: "composition",
    timed: true,
    track: 0,
    start: 0,
    duration: total,
    label: p.id,
    ...base(),
    readOnly: t("remotionSeq.readOnly"),
  };
  const elements: SequenceElement[] = [root];
  // Sequences hidden from the timeline (showInTimeline={false}) pass their children to their own parent.
  const byKey = new Map((p.sequences ?? []).map((s) => [s.key, s]));
  const idOf = new Map<string, string>();
  const shown = (p.sequences ?? []).filter((s) => s.showInTimeline).sort((a, b) => a.order - b.order);
  shown.forEach((s, i) => idOf.set(s.key, `s${i + 1}`));
  const visibleParent = (key: string | null): string => {
    let k = key;
    while (k) {
      const id = idOf.get(k);
      if (id) return id;
      k = byKey.get(k)?.parent ?? null;
    }
    return REMOTION_ROOT_ID;
  };
  const depth = new Map<string, number>([[REMOTION_ROOT_ID, 0]]);
  shown.forEach((s, i) => {
    const id = idOf.get(s.key)!;
    const parent = visibleParent(s.parent);
    depth.set(id, (depth.get(parent) ?? 0) + 1);
    const src = remotionPublicSrc(s.src);
    elements.push({
      id,
      idSource: "computed",
      selector: "",
      tag: typeLabel(s.type),
      kind: kindOf(s.type),
      parent,
      timed: true,
      // Later siblings draw over earlier ones: higher track, shown higher.
      track: i + 1,
      start: sec(s.from),
      duration: sec(s.duration),
      label: s.name || typeLabel(s.type),
      ...(src ? { src } : {}),
      ...(src && s.startMediaFrom ? { mediaStart: sec(s.startMediaFrom) } : {}),
      ...(s.source ? { code: { file: s.source.file, line: s.source.line, column: s.source.column } } : {}),
      ...(s.type === "sequence" && s.loc && /^\d+:\d+$/.test(s.loc) ? { pageNode: `.chris-seq-${s.loc.replace(":", "-")}` } : {}),
      ...base(),
      readOnly: t("remotionSeq.readOnly"),
    });
  });
  const els = new Map(elements.map((e) => [e.id, e]));
  const frameOf = (e: SequenceElement) => Math.round(e.start * fps);
  /** The deepest shown sequence that starts at the call's offset and is on screen whenever the call ran. */
  const ownerOf = (c: RemotionProbeCall): SequenceElement => {
    if (c.offset === null) return root;
    let best = root;
    for (const e of elements) {
      if (e === root) continue;
      const from = frameOf(e);
      const to = from + Math.round((e.duration ?? 0) * fps);
      if (Math.abs(from - c.offset) > 1e-3 || c.first < from || c.last >= to) continue;
      if ((depth.get(e.id) ?? 0) > (depth.get(best.id) ?? 0)) best = e;
    }
    return best;
  };
  const otherTweens: SequenceTween[] = [];
  (p.calls ?? []).forEach((c, i) => {
    const owner = ownerOf(c);
    const prop = c.source?.prop || (c.kind === "spring" ? "spring" : t("remotionSeq.value"));
    const where = c.source ? `${c.source.file}:${c.source.line}` : "";
    const reason = where ? t("remotionSeq.callAt", { where }) : t("remotionSeq.callUnknown");
    const keyframes: SequenceKeyframe[] = [];
    let start: number | null = null;
    let duration: number | null = null;
    let from: number | string | undefined;
    let to: number | string | undefined;
    if (c.kind === "interpolate") {
      const ins = c.inputRange ?? [];
      const outs = c.outputRange ?? [];
      from = outs[0];
      to = outs[outs.length - 1];
      if (c.offset !== null && ins.length && ins.length === outs.length && ins.every((x) => typeof x === "number" && Number.isFinite(x))) {
        const off = c.offset;
        ins.forEach((x, k) => keyframes.push({ time: sec(off + (x as number)), values: { [prop]: outs[k] } }));
        start = keyframes[0].time;
        duration = sec((ins[ins.length - 1] as number) - (ins[0] as number));
      }
    } else {
      from = c.from ?? 0;
      to = c.to ?? 1;
      if (c.offset !== null && typeof c.frames === "number") {
        start = sec(c.offset + (c.delay ?? 0));
        duration = sec(c.frames);
        keyframes.push({ time: start, values: { [prop]: from } }, { time: sec(c.offset + (c.delay ?? 0) + c.frames), values: { [prop]: to } });
      }
    }
    const tw: SequenceTween = {
      id: `rm${i}`,
      selector: "",
      method: c.kind,
      start,
      duration,
      position: null,
      ...(c.kind === "interpolate" ? (c.easing ? { ease: "easing" } : {}) : { ease: "spring" }),
      props: [prop],
      properties: to === undefined ? {} : { [prop]: to },
      ...(from === undefined ? {} : { fromProperties: { [prop]: from } }),
      keyframes,
      format: "flat",
      global: false,
      targets: [owner.id],
      editable: false,
      reason,
      ...(c.source ? { code: { file: c.source.file, line: c.source.line, column: c.source.column } } : {}),
      ...(c.kind === "interpolate" && c.inputRange?.every((x) => typeof x === "number" && Number.isFinite(x)) ? { codeInput: c.inputRange as number[] } : {}),
    };
    els.get(owner.id)!.tweens.push(tw);
  });
  return {
    composition: { id: p.id, width: p.width, height: p.height, duration: total, fps },
    elements,
    otherTweens,
    variables: (p.variables ?? []).map((v) => ({ id: v.id, type: v.type, ...(v.label ? { label: v.label } : {}), default: v.default })),
    warnings: [t("remotionSeq.warning")],
  };
}

/**
 * Unlocks what the sequence can write back to the code (`read`: a file of the
 * animation's folder, null when it cannot be read): a <Sequence> whose `from`
 * and `durationInFrames` are plain numbers (or absent) can be moved and
 * trimmed, an <Audio> with a plain `volume` gets its volume, an interpolate()
 * with literal ranges gets its keyframes. Everything else stays locked.
 */
export function markRemotionEditable(m: SequenceModel, read: (file: string) => string | null, sourceFiles: string[] = []): SequenceModel {
  const vars = codeVarsOf(m, read);
  m.composition.codeVars = vars;
  return withCodeVars(vars, () => markEditable(m, read, sourceFiles));
}

/**
 * Values of the names the frame ranges use: `fps` (the composition's), and
 * each other name (durationInFrames…) solved from what the probe saw. A
 * name seen with two values is left out (its ranges stay locked).
 */
function codeVarsOf(m: SequenceModel, read: (file: string) => string | null): CodeVars {
  const known: CodeVars = { fps: m.composition.fps || 30 };
  const found = new Map<string, number | null>();
  const files = new Map<string, string | null>();
  for (const tw of [...m.elements.flatMap((e) => e.tweens), ...m.otherTweens]) {
    if (tw.method !== "interpolate" || !tw.code || !tw.codeInput) continue;
    if (!files.has(tw.code.file)) files.set(tw.code.file, read(tw.code.file));
    const src = files.get(tw.code.file);
    if (!src) continue;
    try {
      const pos = offsetOf(src, tw.code);
      if (pos === null) continue;
      const args = callArgsAt(src, pos);
      const got = args.length >= 3 ? solveNames(src, args[1], tw.codeInput, known) : null;
      for (const [k, v] of Object.entries(got ?? {})) {
        const prev = found.get(k);
        found.set(k, prev === undefined || (prev !== null && Math.abs(prev - v) < 1e-6) ? v : null);
      }
    } catch {
      /* not readable */
    }
  }
  for (const [k, v] of found) if (v !== null && Number.isFinite(v)) known[k] = Math.round(v * 1000) / 1000;
  return known;
}

function markEditable(m: SequenceModel, read: (file: string) => string | null, sourceFiles: string[]): SequenceModel {
  const fps = m.composition.fps || 30;
  const styleTweens: { e: SequenceElement; src: string; st: SequenceStyle; offset: number }[] = [];
  const files = new Map<string, string | null>();
  const text = (file: string) => {
    if (!files.has(file)) files.set(file, read(file));
    return files.get(file) ?? null;
  };
  for (const e of m.elements) {
    if (e.id === REMOTION_ROOT_ID || !e.code) continue;
    const src = text(e.code.file);
    if (src === null) continue;
    try {
      const pos = offsetOf(src, e.code);
      if (pos === null) continue;
      const tag = jsxTagAt(src, pos);
      if (readJsxStyle(src, tag)?.display === "none") e.hidden = true;
      if (MEDIA_TAG.test(tag.name) && tag.attrs.some((a) => a.name === "muted" && (!a.value || src.slice(a.value.start, a.value.end).trim() === "true"))) e.muted = true;
      const ok =
        isSequenceTag(tag.name)
          ? readJsxNumber(src, tag, "from") !== "computed" && readJsxNumber(src, tag, "durationInFrames") !== "computed"
          : e.kind === "audio" && readAudioVolume(src, tag) !== null;
      if (ok) delete e.readOnly;
      const st = ok ? readSequenceStyle(src, tag) : null;
      if (styleEditable(st)) {
        e.codeStyle = true;
        const from = readJsxNumber(src, tag, "from");
        styleTweens.push({ e, src, st, offset: Math.round(e.start * fps) - (typeof from === "number" ? from : 0) });
      }
      const vol = e.kind === "audio" ? readAudioVolume(src, tag) : null;
      if (vol) {
        e.volume = vol.volume;
        if (vol.fadeIn) e.fadeIn = vol.fadeIn / fps;
        if (vol.fadeOut) e.fadeOut = vol.fadeOut / fps;
      }
      const trim = e.kind === "audio" ? readJsxNumber(src, tag, "trimBefore") : undefined;
      if (typeof trim === "number") e.mediaStart = trim / fps;
    } catch {
      /* stays locked */
    }
  }
  // Text: the one literal text inside an element (child elements keep theirs), or a prop shown as {name}.
  for (const e of m.elements) {
    if (e.id === REMOTION_ROOT_ID || !e.code) continue;
    const src = text(e.code.file);
    if (src === null) continue;
    try {
      const nodes = textNodesOf(m, e, src);
      const lit = nodes.filter((n) => n.kind === "text");
      const expr = nodes.filter((n): n is Extract<JsxTextNode, { kind: "expr" }> => n.kind === "expr");
      if (lit.length === 1) e.text = (lit[0] as Extract<JsxTextNode, { kind: "text" }>).value;
      else if (!lit.length && expr.length === 1 && m.variables.some((v) => v.id === expr[0].code)) e.variable = expr[0].code;
    } catch {
      /* no text */
    }
  }
  // Where the <Composition> is declared (its defaultProps are the variables' defaults).
  for (const f of sourceFiles) {
    const src = text(f);
    if (!src || !src.includes("<Composition")) continue;
    const re = /<Composition\b/g;
    for (let mm = re.exec(src); mm; mm = re.exec(src)) {
      try {
        const tag = jsxTagAt(src, mm.index);
        const id = tag.attrs.find((a) => a.name === "id");
        if (id?.value?.kind === "string" && src.slice(id.value.start, id.value.end) === m.composition.id) m.composition.code = { file: f, ...placeOf(src, mm.index) };
      } catch {
        /* not this one */
      }
    }
  }
  // The style's values and animations come from the code itself (the probe's calls at the same place are replaced).
  for (const { e, src, st, offset } of styleTweens) {
    const file = e.code!.file;
    const drop = (call: InterpolateCall) => {
      const at = placeOf(src, call.at);
      // Only the probe's (x and y can share one call: both stay).
      for (const x of m.elements) x.tweens = x.tweens.filter((tw) => tw.id.startsWith("st-") || !(tw.code && tw.code.file === file && tw.code.line === at.line && tw.code.column === at.column));
      return at;
    };
    const tween = (id: string, prop: StyleValue, call: InterpolateCall, dissolve?: "in" | "out"): SequenceTween => {
      const at = drop(call);
      const keyframes = call.input.map((x, k) => ({ time: (offset + x) / fps, values: { [prop]: call.output[k] } }));
      return {
        id,
        selector: "",
        method: "interpolate",
        start: keyframes[0].time,
        duration: keyframes[keyframes.length - 1].time - keyframes[0].time,
        position: null,
        props: [prop],
        properties: { [prop]: call.output[call.output.length - 1] },
        fromProperties: { [prop]: call.output[0] },
        keyframes,
        format: "flat",
        global: false,
        targets: [e.id],
        editable: true,
        ...(dissolve ? { dissolve } : {}),
        code: { file, line: at.line, column: at.column },
      };
    };
    for (const p of STYLE_VALUES) {
      const v = styleNumOf(st, p);
      if (v.kind === "static") e.base[p] = v.value;
      else if (v.kind === "anim") {
        // tween() replaces the tween lists: make it before reading e.tweens.
        const tw = tween(`st-${e.id}-${p}`, p, v);
        e.tweens.push(tw);
      }
    }
    for (const edge of ["in", "out"] as const) {
      const call = edge === "in" ? st.fadeIn : st.fadeOut;
      if (!call) continue;
      const tw = tween(`st-${e.id}-${edge}`, "opacity", call, edge);
      e.tweens.push(tw);
      e.dissolve[edge] = { duration: tw.duration ?? 0, tween: tw.id };
    }
  }
  for (const e of m.elements)
    for (const tw of e.tweens) {
      if (tw.id.startsWith("st-")) continue;
      if (tw.method === "spring" && tw.start !== null && tw.code && tw.keyframes.length === 2) {
        // spring({ delay, durationInFrames, from, to }) written as numbers (or left out).
        const src = text(tw.code.file);
        if (src !== null && readSpring(src, tw.code)) {
          tw.editable = true;
          delete tw.reason;
        }
        continue;
      }
      if (tw.method !== "interpolate" || tw.start === null || !tw.code || !tw.keyframes.length) continue;
      const src = text(tw.code.file);
      const r = src === null ? null : readInterpolate(src, tw.code);
      if (!r || r.input.length !== tw.keyframes.length || r.output.some((v) => typeof v !== "number")) continue;
      // The range the code gives must be the one the probe saw (a name with another value there stays locked).
      if (tw.codeInput && (tw.codeInput.length !== r.input.length || tw.codeInput.some((x, k) => Math.abs(x - r.input[k]) > 1e-6))) continue;
      tw.editable = true;
      delete tw.reason;
    }
  return m;
}

/** The text children of an element's JSX, without those of the elements inside it that are elements of the model. */
function textNodesOf(m: SequenceModel, e: SequenceElement, src: string): JsxTextNode[] {
  const pos = offsetOf(src, e.code!);
  if (pos === null) return [];
  const span = jsxElementSpan(src, pos);
  const inner = m.elements
    .filter((x) => x !== e && x.code && x.code.file === e.code!.file)
    .map((x) => offsetOf(src, x.code!))
    .filter((p): p is number => p !== null && p > span.start && p < span.end)
    .map((p) => jsxElementSpan(src, p));
  return jsxTextNodes(src, pos).filter((n) => !inner.some((s) => n.start >= s.start && n.end <= s.end));
}

/**
 * The code change of a sequence edit on a Remotion animation: the new text of
 * each file it touches (`read` gives the current text). Throws
 * RemotionEditError (with the reason for the user) when it cannot be written.
 */
export function remotionEdit(m: SequenceModel, op: SequenceOp, read: (file: string) => string | null): Map<string, string> {
  return withCodeVars(m.composition.codeVars ?? { fps: m.composition.fps || 30 }, () => editCode(m, op, read));
}

function editCode(m: SequenceModel, op: SequenceOp, read: (file: string) => string | null): Map<string, string> {
  const fps = m.composition.fps || 30;
  const out = new Map<string, string>();
  const textOf = (file: string): string => {
    const cur = out.get(file) ?? read(file);
    if (cur === null) throw new RemotionEditError(t("remotionEdit.notFound"));
    return cur;
  };
  const el = (id: string) => {
    const e = m.elements.find((x) => x.id === id);
    if (!e || e.readOnly || !e.code) throw new RemotionEditError(t("remotionEdit.notEditable"));
    return e as SequenceElement & { code: NonNullable<SequenceElement["code"]> };
  };
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5 / fps;
  /** Editable interpolate() calls of an element with a keyframe at `time` (with its index), dissolves aside; `props` narrows them. */
  const at = (e: SequenceElement, time: number, props?: string[]) => {
    const list = e.tweens.flatMap((tw) => {
      const k = tw.keyframes.findIndex((kf) => near(kf.time, time));
      if (tw.dissolve || (props?.length && !tw.props.some((p) => props.includes(p)))) return [];
      return tw.editable && tw.code && k >= 0 ? [{ tw: tw as SequenceTween & { code: NonNullable<SequenceTween["code"]> }, k }] : [];
    });
    if (!list.length) throw new RemotionEditError(t("remotionEdit.noKeyframe"));
    return list;
  };
  /** Frame offset of a tween: the composition frame of its first keyframe minus its first input. */
  const offsetOfTween = (tw: SequenceTween & { code: NonNullable<SequenceTween["code"]> }) => {
    const r = readInterpolate(textOf(tw.code.file), tw.code);
    if (!r) throw new RemotionEditError(t("remotionEdit.computedRange", { line: tw.code.line }));
    return { r, offset: Math.round(tw.keyframes[0].time * fps) - r.input[0] };
  };
  /** The <Sequence> of an element with its style as the code has it now, and the frame its style counts in. */
  const styled = (id: string) => {
    const e = el(id);
    if (!e.codeStyle) throw new RemotionEditError(t("remotionEdit.computed", { name: "style", line: e.code.line }));
    const src = textOf(e.code.file);
    const pos = offsetOf(src, e.code);
    const tag = pos === null ? null : jsxTagAt(src, pos);
    const st = tag ? readSequenceStyle(src, tag) : null;
    if (!tag || !styleEditable(st)) throw new RemotionEditError(t("remotionEdit.computed", { name: "style", line: e.code.line }));
    const from = readJsxNumber(src, tag, "from");
    const dur = readJsxNumber(src, tag, "durationInFrames");
    const f0 = typeof from === "number" ? from : 0;
    // The style is evaluated by the parent: its frame 0 is where the parent starts.
    const offset = Math.round(e.start * fps) - f0;
    const end = f0 + (typeof dur === "number" ? dur : Math.round((e.duration ?? 0) * fps));
    return { e, src, tag, st, from: f0, end, offset };
  };
  /** Writes a change of some style props (the others keep their code). */
  const writeStyle = (s: ReturnType<typeof styled>, change: Partial<Record<StyleValue, StyleSlot>>, fades?: { in?: StyleSlot | null; out?: StyleSlot | null }) => {
    const slot = (p: StyleProp): StyleSlot => change[p] ?? slotOf(s.src, s.st[p]);
    const w: SequenceStyleWrite = {};
    for (const p of CROP_VARS) if (change[p]) (w.crop ??= {})[p] = change[p];
    if (change.x || change.y) w.translate = [slot("x"), slot("y")];
    if (change.rotation) w.rotate = slot("rotation");
    if (change.scale) w.scale = slot("scale");
    if (change.opacity || fades) {
      const fade = (edge: "in" | "out") => {
        const given = fades?.[edge];
        if (given !== undefined) return given ?? undefined;
        const cur = edge === "in" ? s.st.fadeIn : s.st.fadeOut;
        return cur ? slotOf(s.src, cur) : undefined;
      };
      w.opacity = { base: slot("opacity"), fadeIn: fade("in"), fadeOut: fade("out") };
    }
    return writeSequenceStyle(s.src, s.e.code, w);
  };
  /** Sets the value of an animated style prop at a frame (of the parent): the keyframe there, or a new one. */
  const setStyleKey = (s: ReturnType<typeof styled>, p: StyleValue, frame: number, v: number): string => {
    const call = styleNumOf(s.st, p) as Extract<StyleNum, { kind: "anim" }>;
    const place = placeOf(s.src, call.at);
    const k = call.input.indexOf(frame);
    return k >= 0 ? editInterpolate(s.src, place, { output: [[k, v]], slot: call.unit }) : addInterpolatePoint(s.src, place, frame, v, call.unit);
  };
  /** Inspector values at a time: keyframes where a prop is animated (`create`: animate the static ones too), else the static value. */
  const styleValues = (id: string, time: number, values: SequenceValues, create: boolean) => {
    let file = "";
    for (const [k, v] of Object.entries(values)) {
      if (!(STYLE_VALUES as readonly string[]).includes(k) || typeof v !== "number") throw new RemotionEditError(t("remotionEdit.notEditable"));
      const p = k as StyleValue;
      const s = styled(id);
      file = s.e.code.file;
      const frame = Math.round(time * fps) - s.offset;
      const val = clampStyle(p, v);
      const cur = styleNumOf(s.st, p);
      let next: string;
      if (cur.kind === "computed") throw new RemotionEditError(t("remotionEdit.computed", { name: p, line: s.e.code.line }));
      if (cur.kind === "anim") next = setStyleKey(s, p, frame, val);
      else if (!create) next = writeStyle(s, { [p]: { static: val } });
      else {
        // A new animation: this keyframe and one at the other end of the <Sequence>, same value.
        const input = frame < s.end - 1 ? [frame, s.end] : frame > s.from ? [s.from, frame] : [frame, frame + 1];
        next = writeStyle(s, { [p]: { anim: { input, output: [val, val] } } });
      }
      out.set(file, next);
    }
    return out;
  };
  switch (op.op) {
    case "text": {
      const e = m.elements.find((x) => x.id === op.element);
      if (!e?.code || e.text === undefined) throw new RemotionEditError(t("remotionEdit.noText"));
      const src = textOf(e.code.file);
      const lit = textNodesOf(m, e, src).filter((n) => n.kind === "text");
      if (lit.length !== 1) throw new RemotionEditError(t("remotionEdit.noText"));
      const n = lit[0];
      // A string in braces stays one; plain text stays plain when it can.
      const code = src[n.start] === "{" ? `{${JSON.stringify(op.text)}}` : jsxTextCode(op.text);
      out.set(e.code.file, src.slice(0, n.start) + code + src.slice(n.end));
      return out;
    }
    case "variable": {
      const c = m.composition.code;
      if (!c) throw new RemotionEditError(t("remotionEdit.noDefaults"));
      out.set(c.file, setJsxObject(textOf(c.file), c, "defaultProps", { [op.id]: literalCode(op.value) }));
      return out;
    }
    case "props":
      return styleValues(op.element, op.time, op.values, false);
    case "keyframe":
      return styleValues(op.element, op.time, op.values, true);
    case "dissolve": {
      const s = styled(op.element);
      const len = s.end - s.from;
      let slot: StyleSlot | null = null;
      if (op.duration !== null) {
        const d = Math.round(op.duration * fps);
        if (!(d > 0)) throw new RemotionEditError(t("hfEdit.dissolvePositive"));
        if (d > len) throw new RemotionEditError(t("hfEdit.dissolveLong"));
        slot = op.edge === "in" ? { anim: { input: [s.from, s.from + d], output: [0, 1] } } : { anim: { input: [s.end - d, s.end], output: [1, 0] } };
      }
      out.set(s.e.code.file, writeStyle(s, {}, { [op.edge]: slot }));
      return out;
    }
    case "timing": {
      const e = el(op.element);
      const src = textOf(e.code.file);
      const pos = offsetOf(src, e.code);
      const tag = pos === null ? null : jsxTagAt(src, pos);
      if (!tag || !isSequenceTag(tag.name)) throw new RemotionEditError(t("remotionEdit.onlySequence"));
      let text = src;
      const st = readSequenceStyle(src, tag);
      if (op.start !== undefined) {
        const cur = readJsxNumber(src, tag, "from");
        if (cur === "computed") throw new RemotionEditError(t("remotionEdit.computed", { name: "from", line: e.code.line }));
        const d = Math.round(op.start * fps) - Math.round(e.start * fps);
        const from = (cur ?? 0) + d;
        text = setJsxNumber(text, e.code, "from", from === 0 && cur === undefined ? null : from);
        // The style's animations count in the parent's frames: they move with the <Sequence>.
        if (st) text = shiftStyleInputs(text, e.code, d);
      }
      if (op.duration !== undefined) {
        const before = Math.round((e.duration ?? 0) * fps);
        const frames = Math.max(1, Math.round(op.duration * fps));
        text = setJsxNumber(text, e.code, "durationInFrames", frames);
        // The dissolve out follows the end.
        const p2 = st?.fadeOut ? offsetOf(text, e.code) : null;
        const fo = p2 !== null ? readSequenceStyle(text, jsxTagAt(text, p2))?.fadeOut : undefined;
        if (fo) text = shiftStyleInputs(text, e.code, frames - before, (c) => c.at === fo.at);
      }
      out.set(e.code.file, text);
      return out;
    }
    case "media": {
      const e = el(op.element);
      const src = textOf(e.code.file);
      const pos = offsetOf(src, e.code);
      const tag = pos === null ? null : jsxTagAt(src, pos);
      const cur = tag ? readAudioVolume(src, tag) : null;
      if (!tag || !cur) throw new RemotionEditError(t("remotionEdit.computed", { name: "volume", line: e.code.line }));
      let text = src;
      if (op.volume !== undefined || op.fadeIn !== undefined || op.fadeOut !== undefined) {
        const v = op.volume === undefined ? cur.volume : op.volume === null ? 1 : Math.max(0, op.volume);
        const fi = op.fadeIn === undefined ? cur.fadeIn : Math.max(0, Math.round((op.fadeIn ?? 0) * fps));
        const fo = op.fadeOut === undefined ? cur.fadeOut : Math.max(0, Math.round((op.fadeOut ?? 0) * fps));
        text = setAudioVolume(text, e.code, audioVolumeCode(v, fi, fo, Math.max(1, Math.round((e.duration ?? 0) * fps))));
      }
      if (op.mediaStart !== undefined) {
        // Where the file starts playing: trimBefore (frames), or the older startFrom when the code uses it.
        const t2 = jsxTagAt(text, offsetOf(text, e.code)!);
        const name = t2.attrs.some((a) => a.name === "startFrom") ? "startFrom" : "trimBefore";
        const frames = Math.max(0, Math.round((op.mediaStart ?? 0) * fps));
        text = setJsxNumber(text, e.code, name, frames || null);
      }
      out.set(e.code.file, text);
      return out;
    }
    case "move-keyframe": {
      const e = m.elements.find((x) => x.id === op.element);
      if (!e) throw new RemotionEditError(t("remotionEdit.notEditable"));
      for (const { tw, k } of at(e, op.from, op.props)) {
        if (tw.id.startsWith("st-")) {
          // Style calls are found again in the current text (an earlier edit of this op may have moved them).
          const s = styled(e.id);
          const call = styleNumOf(s.st, tw.props[0] as StyleValue) as Extract<StyleNum, { kind: "anim" }>;
          out.set(tw.code.file, editInterpolate(s.src, placeOf(s.src, call.at), { input: [[k, Math.round(op.to * fps) - s.offset]], slot: call.unit }));
          continue;
        }
        if (tw.method === "spring") {
          const src = textOf(tw.code.file);
          const cur = readSpring(src, tw.code);
          if (!cur) throw new RemotionEditError(t("remotionEdit.computedRange", { line: tw.code.line }));
          const start = Math.round(tw.keyframes[0].time * fps);
          const end = Math.round(tw.keyframes[1].time * fps);
          const to = Math.round(op.to * fps);
          const base = start - (cur.delay ?? 0);
          if (k === 0) {
            // The start is the delay; with a written duration the end stays where it is.
            const delay = to - base;
            const v: Record<string, number | null> = { delay: delay === 0 && cur.delay === undefined ? null : delay };
            if (cur.durationInFrames !== undefined) v.durationInFrames = Math.max(1, end - to);
            out.set(tw.code.file, setSpring(src, tw.code, v));
          } else out.set(tw.code.file, setSpring(src, tw.code, { durationInFrames: Math.max(1, to - start) }));
          continue;
        }
        const { offset } = offsetOfTween(tw);
        out.set(tw.code.file, editInterpolate(textOf(tw.code.file), tw.code, { input: [[k, Math.round(op.to * fps) - offset]] }));
      }
      return out;
    }
    case "remove-keyframe": {
      const e = m.elements.find((x) => x.id === op.element);
      if (!e) throw new RemotionEditError(t("remotionEdit.notEditable"));
      for (const { tw, k } of at(e, op.time, op.props)) {
        if (tw.method === "spring") throw new RemotionEditError(t("remotionEdit.twoKeyframes"));
        if (tw.id.startsWith("st-") && tw.keyframes.length === 2) {
          // The last two keyframes of a style animation: what stays is the other one, as a fixed value.
          const s = styled(e.id);
          const p = tw.props[0] as StyleValue;
          out.set(tw.code.file, writeStyle(s, { [p]: { static: Number(tw.keyframes[1 - k].values[p]) } }));
        } else if (tw.id.startsWith("st-")) {
          const s = styled(e.id);
          const call = styleNumOf(s.st, tw.props[0] as StyleValue) as Extract<StyleNum, { kind: "anim" }>;
          out.set(tw.code.file, editInterpolate(s.src, placeOf(s.src, call.at), { remove: k, slot: call.unit }));
        } else out.set(tw.code.file, editInterpolate(textOf(tw.code.file), tw.code, { remove: k }));
      }
      return out;
    }
    case "code-value": {
      const tw = m.elements.flatMap((e) => e.tweens).find((x) => x.id === op.tween);
      if (!tw?.editable || !tw.code) throw new RemotionEditError(t("remotionEdit.notEditable"));
      if (tw.method === "spring") {
        out.set(tw.code.file, setSpring(textOf(tw.code.file), tw.code, { [op.index === 0 ? "from" : "to"]: op.value }));
        return out;
      }
      out.set(tw.code.file, editInterpolate(textOf(tw.code.file), tw.code, { output: [[op.index, op.value]] }));
      return out;
    }
    case "code-keyframe": {
      const tw = m.elements.flatMap((e) => e.tweens).find((x) => x.id === op.tween) as (SequenceTween & { code: NonNullable<SequenceTween["code"]> }) | undefined;
      if (!tw?.editable || !tw.code) throw new RemotionEditError(t("remotionEdit.notEditable"));
      if (tw.method === "spring") throw new RemotionEditError(t("remotionEdit.springTwo"));
      const { offset } = offsetOfTween(tw);
      const v = keyframeValueAt(tw, op.time);
      out.set(tw.code.file, addInterpolatePoint(textOf(tw.code.file), tw.code, Math.round(op.time * fps) - offset, Math.round(v * 1000) / 1000));
      return out;
    }
    case "base": {
      const s = styled(op.element);
      const change: Partial<Record<StyleValue, StyleSlot>> = {};
      for (const [k, v] of Object.entries(op.values)) {
        if (!(STYLE_VALUES as readonly string[]).includes(k) || typeof v !== "number") throw new RemotionEditError(t("remotionEdit.notEditable"));
        change[k as StyleValue] = { static: clampStyle(k as StyleValue, v) };
      }
      if (!Object.keys(change).length) throw new RemotionEditError(t("remotionEdit.notEditable"));
      out.set(s.e.code.file, writeStyle(s, change));
      return out;
    }
    case "delete":
    case "duplicate": {
      const e = m.elements.find((x) => x.id === op.element);
      if (!e?.code || e.id === REMOTION_ROOT_ID) throw new RemotionEditError(t("remotionEdit.notEditable"));
      const src = textOf(e.code.file);
      const pos = offsetOf(src, e.code);
      if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
      const span = jsxElementSpan(src, pos);
      const ls = src.lastIndexOf("\n", span.start - 1) + 1;
      const nl = src.indexOf("\n", span.end);
      const le = nl < 0 ? src.length : nl + 1;
      const alone = /^[ \t]*$/.test(src.slice(ls, span.start)) && /^[ \t]*\r?\n?$/.test(src.slice(span.end, le));
      if (op.op === "duplicate") {
        const copy = src.slice(span.start, span.end);
        out.set(e.code.file, alone ? src.slice(0, le) + src.slice(ls, span.start) + copy + "\n" + src.slice(le) : src.slice(0, span.end) + copy + src.slice(span.end));
        return out;
      }
      // The only thing a `( … )` returns: it becomes null, so the code still compiles.
      const before = src.slice(0, span.start).replace(/\s*$/, "");
      const after = src.slice(span.end).replace(/^\s*/, "");
      if (before.endsWith("(") && after.startsWith(")")) out.set(e.code.file, src.slice(0, span.start) + "null" + src.slice(span.end));
      else if (before.endsWith("=>")) out.set(e.code.file, src.slice(0, span.start) + "null" + src.slice(span.end));
      else out.set(e.code.file, alone ? src.slice(0, ls) + src.slice(le) : src.slice(0, span.start) + src.slice(span.end));
      return out;
    }
    case "hide": {
      const e = m.elements.find((x) => x.id === op.element);
      if (!e?.code || e.id === REMOTION_ROOT_ID) throw new RemotionEditError(t("remotionEdit.notEditable"));
      const src = textOf(e.code.file);
      const pos = offsetOf(src, e.code);
      if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
      if (!isSequenceTag(jsxTagAt(src, pos).name)) throw new RemotionEditError(t("remotionEdit.hideSequence"));
      let next = setJsxStyle(src, e.code, { display: op.hidden ? '"none"' : null });
      if (!op.hidden) {
        // Showing again leaves no empty style={{ }} behind (the one hiding added).
        const tag = jsxTagAt(next, pos);
        const a = tag.attrs.find((x) => x.name === "style");
        if (a?.value && /^\{\s*\}$/.test(next.slice(a.value.start, a.value.end).trim())) {
          let st = a.span.start;
          while (st > 0 && (next[st - 1] === " " || next[st - 1] === "\t")) st--;
          next = next.slice(0, st) + next.slice(a.span.end);
        }
      }
      out.set(e.code.file, next);
      return out;
    }
    case "mute": {
      const e = m.elements.find((x) => x.id === op.element);
      if (!e?.code) throw new RemotionEditError(t("remotionEdit.notEditable"));
      const src = textOf(e.code.file);
      const pos = offsetOf(src, e.code);
      if (pos === null) throw new RemotionEditError(t("remotionEdit.notFound"));
      const tag = jsxTagAt(src, pos);
      if (!MEDIA_TAG.test(tag.name)) throw new RemotionEditError(t("remotionEdit.muteMedia"));
      const a = tag.attrs.find((x) => x.name === "muted");
      if (op.muted && !a) out.set(e.code.file, `${src.slice(0, tag.nameEnd)} muted${src.slice(tag.nameEnd)}`);
      else if (!op.muted && a) {
        let s = a.span.start;
        while (s > 0 && (src[s - 1] === " " || src[s - 1] === "\t")) s--;
        out.set(e.code.file, src.slice(0, s) + src.slice(a.span.end));
      } else out.set(e.code.file, src);
      return out;
    }
    case "split":
      throw new RemotionEditError(t("remotionEdit.noSplit"));
    case "layer-order":
      throw new RemotionEditError(t("remotionEdit.notEditable"));
    case "track": {
      const e = m.elements.find((x) => x.id === op.element);
      if (!e?.code || e.id === REMOTION_ROOT_ID) throw new RemotionEditError(t("remotionEdit.notEditable"));
      const sibs = m.elements.filter((x) => x.parent === e.parent && x.id !== REMOTION_ROOT_ID).sort((a, b) => a.track - b.track);
      const other = sibs[sibs.indexOf(e) + (op.track > e.track ? 1 : -1)];
      if (!other) throw new RemotionEditError(t("remotionEdit.noLayer"));
      if (!other.code || other.code.file !== e.code.file) throw new RemotionEditError(t("remotionEdit.notAdjacent"));
      out.set(e.code.file, swapJsxSiblings(textOf(e.code.file), e.code, other.code));
      return out;
    }
    default:
      throw new RemotionEditError(t("remotionEdit.notEditable"));
  }
}

/** The value of an interpolate() tween at `time`, linear between its keyframes (held before the first and after the last). */
export function keyframeValueAt(tw: SequenceTween, time: number): number {
  const p = tw.props[0];
  const kfs = tw.keyframes;
  const val = (i: number) => Number(kfs[i].values[p]);
  if (!kfs.length) return 0;
  if (time <= kfs[0].time) return val(0);
  for (let i = 1; i < kfs.length; i++)
    if (time <= kfs[i].time) {
      const a = kfs[i - 1].time;
      const b = kfs[i].time;
      return b > a ? val(i - 1) + ((val(i) - val(i - 1)) * (time - a)) / (b - a) : val(i);
    }
  return val(kfs.length - 1);
}

/**
 * The model as it will be once the edit is in the code (shown at once; the
 * next probe of the new code replaces it).
 */
export function remotionApplyToModel(m: SequenceModel, op: SequenceOp): SequenceModel {
  const c = structuredClone(m);
  const fps = c.composition.fps || 30;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5 / fps;
  const byId = new Map(c.elements.map((e) => [e.id, e]));
  const descendants = (id: string): SequenceElement[] => c.elements.filter((e) => e.parent === id).flatMap((e) => [e, ...descendants(e.id)]);
  const shift = (e: SequenceElement, d: number) => {
    e.start += d;
    for (const tw of e.tweens) {
      if (tw.start !== null) tw.start += d;
      for (const kf of tw.keyframes) kf.time += d;
    }
  };
  switch (op.op) {
    case "timing": {
      const e = byId.get(op.element);
      if (!e) break;
      if (op.start !== undefined) {
        const d = op.start - e.start;
        for (const x of [e, ...descendants(e.id)]) shift(x, d);
      }
      if (op.duration !== undefined) e.duration = op.duration;
      break;
    }
    case "media": {
      const e = byId.get(op.element);
      if (!e) break;
      if (op.volume !== undefined) e.volume = op.volume ?? undefined;
      if (op.fadeIn !== undefined) e.fadeIn = op.fadeIn || undefined;
      if (op.fadeOut !== undefined) e.fadeOut = op.fadeOut || undefined;
      if (op.mediaStart !== undefined) e.mediaStart = op.mediaStart || undefined;
      break;
    }
    case "move-keyframe":
    case "remove-keyframe": {
      const e = byId.get(op.element);
      const time = op.op === "move-keyframe" ? op.from : op.time;
      for (const tw of e?.tweens ?? []) {
        const k = tw.keyframes.findIndex((kf) => near(kf.time, time));
        if (!tw.editable || k < 0) continue;
        if (op.op === "move-keyframe") tw.keyframes[k].time = Math.round(op.to * fps) / fps;
        else tw.keyframes.splice(k, 1);
        tw.start = tw.keyframes[0]?.time ?? null;
        tw.duration = tw.keyframes.length ? tw.keyframes[tw.keyframes.length - 1].time - tw.keyframes[0].time : null;
      }
      break;
    }
    case "code-keyframe": {
      for (const e of c.elements)
        for (const tw of e.tweens) {
          if (tw.id !== op.tween) continue;
          const time = Math.round(op.time * fps) / fps;
          if (tw.keyframes.some((kf) => near(kf.time, time))) continue;
          const v = keyframeValueAt(tw, time);
          tw.keyframes.push({ time, values: { [tw.props[0]]: Math.round(v * 1000) / 1000 } });
          tw.keyframes.sort((a, b) => a.time - b.time);
          tw.start = tw.keyframes[0].time;
          tw.duration = tw.keyframes[tw.keyframes.length - 1].time - tw.start;
        }
      break;
    }
    case "base": {
      const e = byId.get(op.element);
      if (e) {
        e.base = { ...e.base, ...op.values };
        e.tweens = e.tweens.filter((tw) => !(tw.id.startsWith("st-") && !tw.dissolve && Object.keys(op.values).includes(tw.props[0])));
      }
      break;
    }
    case "props":
    case "keyframe": {
      const e = byId.get(op.element);
      if (!e) break;
      const time = Math.round(op.time * fps) / fps;
      for (const [p, v] of Object.entries(op.values)) {
        const tw = e.tweens.find((x) => x.id.startsWith("st-") && !x.dissolve && x.props[0] === p);
        if (!tw) {
          e.base[p] = v;
          continue;
        }
        const kf = tw.keyframes.find((k) => near(k.time, time));
        if (kf) kf.values = { [p]: v };
        else {
          tw.keyframes.push({ time, values: { [p]: v } });
          tw.keyframes.sort((a, b) => a.time - b.time);
        }
        tw.start = tw.keyframes[0].time;
        tw.duration = tw.keyframes[tw.keyframes.length - 1].time - tw.start;
      }
      break;
    }
    case "text": {
      const e = byId.get(op.element);
      if (e) e.text = op.text;
      break;
    }
    case "variable": {
      const v = c.variables.find((x) => x.id === op.id);
      if (v) v.default = op.value;
      break;
    }
    case "dissolve": {
      const e = byId.get(op.element);
      if (!e) break;
      if (op.duration === null) delete e.dissolve[op.edge];
      else e.dissolve[op.edge] = { duration: op.duration, tween: e.dissolve[op.edge]?.tween ?? `st-${e.id}-${op.edge}` };
      break;
    }
    case "hide": {
      const e = byId.get(op.element);
      if (e) e.hidden = op.hidden || undefined;
      break;
    }
    case "mute": {
      const e = byId.get(op.element);
      if (e) e.muted = op.muted || undefined;
      break;
    }
    case "delete": {
      const gone = new Set([op.element, ...descendants(op.element).map((x) => x.id)]);
      c.elements = c.elements.filter((x) => !gone.has(x.id));
      break;
    }
    case "track": {
      const e = byId.get(op.element);
      if (!e) break;
      const sibs = c.elements.filter((x) => x.parent === e.parent && x.id !== REMOTION_ROOT_ID).sort((a, b) => a.track - b.track);
      const other = sibs[sibs.indexOf(e) + (op.track > e.track ? 1 : -1)];
      if (other) [e.track, other.track] = [other.track, e.track];
      break;
    }
    case "code-value": {
      for (const e of c.elements)
        for (const tw of e.tweens) {
          if (tw.id !== op.tween || !tw.keyframes[op.index]) continue;
          const p = tw.props[0];
          tw.keyframes[op.index].values = { ...tw.keyframes[op.index].values, [p]: op.value };
          if (op.index === 0) tw.fromProperties = { [p]: op.value };
          if (op.index === tw.keyframes.length - 1) tw.properties = { [p]: op.value };
        }
      break;
    }
    default:
      break;
  }
  return c;
}
