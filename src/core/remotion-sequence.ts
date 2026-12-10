/**
 * The sequence view of a Remotion animation (read-only): its <Sequence>s,
 * <Audio>s, <Video>s… as tracks and its interpolate()/spring() calls as
 * keyframes, built from what the probe saw while seeking through every frame
 * (src/remotion-page/runtime.ts). Runs in the browser too: no Node modules.
 */
import type { SequenceElement, SequenceElementKind, SequenceKeyframe, SequenceModel, SequenceOp, SequenceTween } from "./hf-edit.js";
import { t } from "../i18n/index.js";
import type { SequenceValues } from "./hf-edit.js";
import {
  addInterpolatePoint,
  editInterpolate,
  formatNumber,
  jsxTagAt,
  type JsxTag,
  offsetOf,
  readInterpolate,
  readJsxNumber,
  readJsxStyle,
  RemotionEditError,
  setJsxNumber,
  setJsxStyle,
  swapJsxSiblings,
} from "./remotion-codemod.js";

/** One sequence the probe saw (the runtime's ProbeSequence). */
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
}

export const REMOTION_ROOT_ID = "root";

/** x/y/scale/rotation/opacity of a <Sequence>'s style (CSS translate, scale, rotate, opacity); null when one of them is not a plain literal. */
export function remotionStyleValues(text: string, tag: JsxTag): Required<Pick<SequenceValues, "x" | "y" | "scale" | "rotation" | "opacity">> | null {
  if (tag.name !== "Sequence" || tag.attrs.some((a) => a.name === "layout")) return null;
  const st = readJsxStyle(text, tag);
  if (!st) return null;
  const num = (v: unknown, unit: string): number | null => {
    if (typeof v === "number") return unit ? (v === 0 ? 0 : null) : v;
    if (typeof v !== "string") return null;
    const m = v.trim().match(new RegExp(`^(-?\\d*\\.?\\d+)${unit}$`));
    return m ? Number(m[1]) : null;
  };
  let x = 0;
  let y = 0;
  if (st.translate !== undefined) {
    const parts = typeof st.translate === "string" ? st.translate.trim().split(/\s+/) : [st.translate];
    const xs = parts.map((p) => num(p, "px"));
    if (parts.length > 2 || xs.some((v) => v === null)) return null;
    x = xs[0]!;
    y = xs[1] ?? 0;
  }
  const one = (k: string, unit: string, def: number) => (st[k] === undefined ? def : num(st[k], unit));
  const scale = one("scale", "", 1);
  const rotation = one("rotate", "deg", 0);
  const opacity = one("opacity", "", 1);
  if (scale === null || rotation === null || opacity === null) return null;
  return { x, y, scale, rotation, opacity };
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
    };
    els.get(owner.id)!.tweens.push(tw);
  });
  return {
    composition: { id: p.id, width: p.width, height: p.height, duration: total, fps },
    elements,
    otherTweens,
    variables: [],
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
export function markRemotionEditable(m: SequenceModel, read: (file: string) => string | null): SequenceModel {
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
      const ok =
        tag.name === "Sequence"
          ? readJsxNumber(src, tag, "from") !== "computed" && readJsxNumber(src, tag, "durationInFrames") !== "computed"
          : e.kind === "audio" && readJsxNumber(src, tag, "volume") !== "computed";
      if (ok) delete e.readOnly;
      const st = ok ? remotionStyleValues(src, tag) : null;
      if (st) {
        e.codeStyle = true;
        e.base = { ...e.base, ...st };
      }
      const vol = e.kind === "audio" ? readJsxNumber(src, tag, "volume") : undefined;
      if (typeof vol === "number") e.volume = vol;
    } catch {
      /* stays locked */
    }
  }
  for (const e of m.elements)
    for (const tw of e.tweens) {
      if (tw.method !== "interpolate" || tw.start === null || !tw.code || !tw.keyframes.length) continue;
      const src = text(tw.code.file);
      const r = src === null ? null : readInterpolate(src, tw.code);
      if (!r || r.input.length !== tw.keyframes.length || r.output.some((v) => typeof v !== "number")) continue;
      tw.editable = true;
      delete tw.reason;
    }
  return m;
}

/**
 * The code change of a sequence edit on a Remotion animation: the new text of
 * each file it touches (`read` gives the current text). Throws
 * RemotionEditError (with the reason for the user) when it cannot be written.
 */
export function remotionEdit(m: SequenceModel, op: SequenceOp, read: (file: string) => string | null): Map<string, string> {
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
  /** Editable interpolate() calls of an element with a keyframe at `time` (with its index). */
  const at = (e: SequenceElement, time: number) => {
    const list = e.tweens.flatMap((tw) => {
      const k = tw.keyframes.findIndex((kf) => near(kf.time, time));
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
  switch (op.op) {
    case "timing": {
      const e = el(op.element);
      const src = textOf(e.code.file);
      const pos = offsetOf(src, e.code);
      const tag = pos === null ? null : jsxTagAt(src, pos);
      if (!tag || tag.name !== "Sequence") throw new RemotionEditError(t("remotionEdit.onlySequence"));
      let text = src;
      if (op.start !== undefined) {
        const cur = readJsxNumber(src, tag, "from");
        if (cur === "computed") throw new RemotionEditError(t("remotionEdit.computed", { name: "from", line: e.code.line }));
        const from = (cur ?? 0) + Math.round(op.start * fps) - Math.round(e.start * fps);
        text = setJsxNumber(text, e.code, "from", from === 0 && cur === undefined ? null : from);
      }
      if (op.duration !== undefined) text = setJsxNumber(text, e.code, "durationInFrames", Math.max(1, Math.round(op.duration * fps)));
      out.set(e.code.file, text);
      return out;
    }
    case "media": {
      const e = el(op.element);
      if (op.volume === undefined || op.mediaStart !== undefined || op.fadeIn !== undefined || op.fadeOut !== undefined) throw new RemotionEditError(t("remotionEdit.notEditable"));
      const v = op.volume === null || op.volume === 1 ? null : Math.max(0, op.volume);
      out.set(e.code.file, setJsxNumber(textOf(e.code.file), e.code, "volume", v));
      return out;
    }
    case "move-keyframe": {
      const e = m.elements.find((x) => x.id === op.element);
      if (!e) throw new RemotionEditError(t("remotionEdit.notEditable"));
      for (const { tw, k } of at(e, op.from)) {
        const { offset } = offsetOfTween(tw);
        out.set(tw.code.file, editInterpolate(textOf(tw.code.file), tw.code, { input: [[k, Math.round(op.to * fps) - offset]] }));
      }
      return out;
    }
    case "remove-keyframe": {
      const e = m.elements.find((x) => x.id === op.element);
      if (!e) throw new RemotionEditError(t("remotionEdit.notEditable"));
      for (const { tw, k } of at(e, op.time)) out.set(tw.code.file, editInterpolate(textOf(tw.code.file), tw.code, { remove: k }));
      return out;
    }
    case "code-value": {
      const tw = m.elements.flatMap((e) => e.tweens).find((x) => x.id === op.tween);
      if (!tw?.editable || !tw.code) throw new RemotionEditError(t("remotionEdit.notEditable"));
      out.set(tw.code.file, editInterpolate(textOf(tw.code.file), tw.code, { output: [[op.index, op.value]] }));
      return out;
    }
    case "code-keyframe": {
      const tw = m.elements.flatMap((e) => e.tweens).find((x) => x.id === op.tween) as (SequenceTween & { code: NonNullable<SequenceTween["code"]> }) | undefined;
      if (!tw?.editable || !tw.code) throw new RemotionEditError(t("remotionEdit.notEditable"));
      const { offset } = offsetOfTween(tw);
      const v = keyframeValueAt(tw, op.time);
      out.set(tw.code.file, addInterpolatePoint(textOf(tw.code.file), tw.code, Math.round(op.time * fps) - offset, Math.round(v * 1000) / 1000));
      return out;
    }
    case "base": {
      const e = el(op.element);
      if (!e.codeStyle) throw new RemotionEditError(t("remotionEdit.computed", { name: "style", line: e.code.line }));
      const src = textOf(e.code.file);
      const pos = offsetOf(src, e.code);
      const cur = pos === null ? null : remotionStyleValues(src, jsxTagAt(src, pos));
      if (!cur) throw new RemotionEditError(t("remotionEdit.computed", { name: "style", line: e.code.line }));
      const v = { ...cur, ...op.values };
      const f = formatNumber;
      const set: Record<string, string> = {};
      if (op.values.x !== undefined || op.values.y !== undefined) set.translate = `"${f(v.x)}px ${f(v.y)}px"`;
      if (op.values.scale !== undefined) set.scale = f(v.scale);
      if (op.values.rotation !== undefined) set.rotate = `"${f(v.rotation)}deg"`;
      if (op.values.opacity !== undefined) set.opacity = f(Math.min(1, Math.max(0, v.opacity)));
      if (!Object.keys(set).length) throw new RemotionEditError(t("remotionEdit.notEditable"));
      out.set(e.code.file, setJsxStyle(src, e.code, set));
      return out;
    }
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
function keyframeValueAt(tw: SequenceTween, time: number): number {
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
      if (e && op.volume !== undefined) e.volume = op.volume ?? undefined;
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
      if (e) e.base = { ...e.base, ...op.values };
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
