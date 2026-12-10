/**
 * The sequence view of a Remotion animation (read-only): its <Sequence>s,
 * <Audio>s, <Video>s… as tracks and its interpolate()/spring() calls as
 * keyframes, built from what the probe saw while seeking through every frame
 * (src/remotion-page/runtime.ts). Runs in the browser too: no Node modules.
 */
import type { SequenceElement, SequenceElementKind, SequenceKeyframe, SequenceModel, SequenceTween } from "./hf-edit.js";
import { t } from "../i18n/index.js";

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
  source?: { file: string; line: number; prop: string };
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
