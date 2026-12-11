/**
 * The page side of a Remotion animation: runs in the browser (the editor's
 * live preview, or the headless Chrome of a render), never in Node.
 *
 * The editor bundles this file together with React and Remotion (the shared
 * "vendor" modules of an import map), and the animation's own code as a
 * separate module that imports them. `boot()` loads that module (its
 * `registerRoot()` call, or an exported root), reads the compositions it
 * declares and then:
 *
 * - live: shows one composition in a <Player> with no controls and a
 *   transparent background, and exposes the contract the live layer of the
 *   preview already uses for HyperFrames: `window.__player.seek(t)` (seconds,
 *   synchronous) and `window.__playerReady`; `__chrisSetVariables(values)`
 *   changes the input props without a reload.
 * - probe: `window.__chrisProbe` gives size, fps, duration and default props
 *   (after `calculateMetadata`), the props the inspector shows as fields
 *   (`src/core/remotion-props.ts`) and the sounds (<Audio> elements, found by
 *   seeking through every frame with the sequence registry turned on).
 * - render: `window.__chrisRender(options)` renders the composition with
 *   `renderMediaOnWeb` (WebM VP9 with transparency, no sound: the editor
 *   mixes the sounds itself) and hands the file back in base64 chunks.
 */
import { createElement as h, createRef, Fragment, useEffect, useState, type ComponentType } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Internals } from "remotion";
import { Player, type PlayerRef } from "@remotion/player";
import { remotionVariables } from "../core/remotion-props.js";
import type { VariableDecl } from "../core/hf-variables.js";

type Props = Record<string, unknown>;

export interface BootOptions {
  mode: "live" | "probe" | "render";
  /** URL of the animation's module. */
  bundle: string;
  /** Composition id (empty: the first one). */
  composition: string;
  /** URL prefix of the folder's public/ files (staticFile()). */
  staticBase: string;
  /** Input props over the defaults. */
  props?: Props;
}

export interface ProbeSound {
  src: string;
  /** Composition frame where it starts. */
  from: number;
  /** Frames it plays. */
  duration: number;
  /** Frame of the media file at its start. */
  startMediaFrom: number;
  volume: number;
  /** Frames of the linear fade from silence at its start / to silence at its end (read from the volume per frame). */
  fadeIn: number;
  fadeOut: number;
  playbackRate: number;
}

/**
 * Volume and fades from the volume an <Audio> had at each of its frames:
 * the level it holds, and the ramps from/to silence at its edges.
 */
export function fitVolume(v: number[]): { volume: number; fadeIn: number; fadeOut: number } {
  const xs = v.filter((x) => Number.isFinite(x));
  if (!xs.length) return { volume: 1, fadeIn: 0, fadeOut: 0 };
  const level = Math.max(...xs);
  if (level <= 0) return { volume: 0, fadeIn: 0, fadeOut: 0 };
  const near = (x: number) => Math.abs(x - level) < 1e-3;
  const first = v.findIndex(near);
  let last = v.length - 1;
  while (last > 0 && !near(v[last])) last--;
  // A ramp counts when it starts from silence; it ends where the level is reached.
  const fadeIn = first > 0 && v[0] < level * 0.2 ? first : 0;
  // The ramp to silence ends one frame after the last one (silence is reached as the sound ends).
  const fadeOut = last < v.length - 1 && v[v.length - 1] < level * 0.2 ? v.length - last : 0;
  return { volume: Math.round(level * 1000) / 1000, fadeIn, fadeOut };
}

/** One <Sequence>, <Audio>, <Video>, <Img>… the composition showed (deduplicated across remounts). */
export interface ProbeSequence {
  key: string;
  type: string;
  name: string;
  /** Composition frame where it starts, and its length in frames. */
  from: number;
  duration: number;
  parent: string | null;
  showInTimeline: boolean;
  src?: string;
  startMediaFrom?: number;
  playbackRate?: number;
  /** Order in which it was first seen (siblings in JSX order). */
  order: number;
  /** "line:col" of its JSX in the compiled module (mapped to the source in Node). */
  loc?: string;
}

/** One place in the code that called interpolate() or spring(), as seen while seeking. */
export interface ProbeCall {
  kind: "interpolate" | "spring";
  /** "line:col" of the call in the compiled module (mapped to the source in Node). */
  loc: string;
  inputRange?: (number | string)[];
  outputRange?: (number | string)[];
  easing?: boolean;
  /** spring(): start delay, frames it lasts, from → to. */
  delay?: number;
  frames?: number;
  from?: number;
  to?: number;
  /** Composition frame minus the input frame, when it was the same on every call (the input is a frame). */
  offset: number | null;
  first: number;
  last: number;
}

export interface ProbeResult {
  id: string;
  ids: string[];
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  defaultProps: Props;
  /** The props shown as fields in the inspector (from the zod schema, or the defaults). */
  variables: VariableDecl[];
  sounds: ProbeSound[];
  sequences: ProbeSequence[];
  calls: ProbeCall[];
}

interface Resolved {
  id: string;
  ids: string[];
  component: ComponentType<Props>;
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  defaultProps: Props;
  props: Props;
  composition: Record<string, unknown>;
}

declare global {
  interface Window {
    __player?: { seek(t: number): void; renderSeek?(t: number): void; getDuration(): number; play?(): void; pause?(): void; getTime?(): number; isPlaying?(): boolean };
    __playerReady?: boolean;
    __chrisSetVariables?: (v: Props) => boolean;
    __chrisProbe?: ProbeResult;
    __chrisError?: string;
    __chrisRender?: (o: RenderOptions) => Promise<{ chunks: number; size: number }>;
    __chrisChunk?: (i: number) => string;
    __chrisRoot?: ComponentType;
    /** Live page: loads a new version of the module and swaps the component, keeping the frame (false: reload instead). */
    __chrisHotSwap?: (bundle: string) => Promise<boolean>;
    __chrisCall?: (kind: string, stack: string, args: Record<string, unknown>, measureSpring: (o: Record<string, unknown>) => number) => void;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The compositions the root declares: rendered once, out of the page, inside Remotion's composition manager. */
async function compositions(root: ComponentType): Promise<Record<string, unknown>[]> {
  const box = document.createElement("div");
  box.style.display = "none";
  document.body.appendChild(box);
  const r = createRoot(box);
  const Manager = Internals.CompositionManagerProvider as unknown as ComponentType<Record<string, unknown>>;
  r.render(h(Manager, { onlyRenderComposition: null, currentCompositionMetadata: null, initialCompositions: [], initialCanvasContent: null }, h(root)));
  const until = performance.now() + 5000;
  for (;;) {
    const list = (Internals.compositionsRef.current?.getCompositions() ?? []) as unknown as Record<string, unknown>[];
    if (list.length) {
      r.unmount();
      box.remove();
      return list;
    }
    if (performance.now() > until) throw new Error("noComposition");
    await sleep(10);
  }
}

async function resolve(o: BootOptions): Promise<Resolved> {
  if (o.staticBase) (window as { remotion_staticBase?: string }).remotion_staticBase = o.staticBase.replace(/\/$/, "");
  const mod = (await import(o.bundle)) as Record<string, unknown>;
  const root = (window.__chrisRoot ?? Internals.getRoot() ?? mod.RemotionRoot ?? mod.Root ?? mod.default) as ComponentType | null;
  if (typeof root !== "function" && typeof root !== "object") throw new Error("noRoot");
  const list = await compositions(root as ComponentType);
  const comp = (o.composition ? list.find((c) => c.id === o.composition) : list[0]) as Record<string, unknown> | undefined;
  if (!comp) throw new Error(`compNotFound|${o.composition}|${list.map((c) => c.id).join(", ")}`);
  const defaultProps = { ...((comp.defaultProps as Props) ?? {}) };
  let props: Props = { ...defaultProps, ...(o.props ?? {}) };
  let meta = { width: comp.width as number, height: comp.height as number, fps: comp.fps as number, durationInFrames: comp.durationInFrames as number };
  const calc = comp.calculateMetadata as ((a: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>) | null;
  if (typeof calc === "function") {
    const out = (await calc({ defaultProps, props, abortSignal: new AbortController().signal, compositionId: comp.id, isRendering: o.mode === "render" })) ?? {};
    meta = { ...meta, ...Object.fromEntries(Object.entries(out).filter(([k, v]) => v != null && k in meta)) };
    if (out.props) props = out.props as Props;
  }
  for (const [k, v] of Object.entries(meta)) if (!(typeof v === "number" && v > 0)) throw new Error(`noMeta|${k}`);
  return {
    id: comp.id as string,
    ids: list.map((c) => c.id as string),
    component: comp.component as ComponentType<Props>,
    ...meta,
    defaultProps,
    props,
    composition: comp,
  };
}

/** A <Player> filling the page: no controls, transparent, paused. */
function mountPlayer(
  c: Resolved,
  component: ComponentType<Props>,
  ref: React.RefObject<PlayerRef | null>,
  props: Props,
  setter?: (fn: (p: Props) => void) => void,
  swapper?: (fn: (comp: ComponentType<Props>) => void) => void,
) {
  const root = createRoot(document.getElementById("root")!);
  const App = () => {
    const [p, setP] = useState(props);
    // A function in state must be wrapped (React would call it as an updater).
    const [comp, setComp] = useState(() => component);
    setter?.((np) => flushSync(() => setP(np)));
    swapper?.((nc) => flushSync(() => setComp(() => nc)));
    return h(Player, {
      ref,
      component: comp,
      inputProps: p,
      durationInFrames: c.durationInFrames,
      fps: c.fps,
      compositionWidth: c.width,
      compositionHeight: c.height,
      style: { width: "100%", height: "100%", background: "transparent" },
      controls: false,
      clickToPlay: false,
      doubleClickToFullscreen: false,
      spaceKeyToPlayOrPause: false,
      acknowledgeRemotionLicense: true,
    } as never);
  };
  flushSync(() => root.render(h(App)));
}

async function live(c: Resolved, o: BootOptions): Promise<void> {
  const ref = createRef<PlayerRef>();
  let setProps: ((p: Props) => void) | null = null;
  let setComp: ((comp: ComponentType<Props>) => void) | null = null;
  let values: Props = {};
  mountPlayer(
    c,
    c.component,
    ref,
    c.props,
    (fn) => (setProps = fn),
    (fn) => (setComp = fn),
  );
  window.__chrisHotSwap = async (bundle) => {
    try {
      const next = await resolve({ ...o, bundle, props: { ...(o.props ?? {}), ...values } });
      // Size, fps or length changed: the Player must be made again.
      if (next.width !== c.width || next.height !== c.height || next.fps !== c.fps || next.durationInFrames !== c.durationInFrames || !setComp) return false;
      const frame = ref.current?.getCurrentFrame() ?? 0;
      c.defaultProps = next.defaultProps;
      setComp(next.component);
      setProps?.({ ...next.defaultProps, ...(o.props ?? {}), ...values });
      flushSync(() => ref.current?.seekTo(frame));
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  };
  const frameAt = (t: number) => Math.max(0, Math.min(c.durationInFrames - 1, Math.floor(t * c.fps + 1e-6)));
  window.__player = {
    seek: (t) => flushSync(() => ref.current?.seekTo(frameAt(t))),
    getDuration: () => c.durationInFrames / c.fps,
    // Playing (the sequence editor): muted, the editor plays the sounds on its own clock.
    play: () => {
      ref.current?.mute();
      ref.current?.play();
    },
    pause: () => ref.current?.pause(),
    getTime: () => (ref.current?.getCurrentFrame() ?? 0) / c.fps,
    isPlaying: () => ref.current?.isPlaying() ?? false,
  };
  window.__chrisSetVariables = (v) => {
    if (!setProps) return false;
    values = v;
    setProps({ ...c.defaultProps, ...v });
    return true;
  };
  window.__player.seek(0);
  await sleep(0);
  window.__playerReady = true;
}

interface RegisteredSequence {
  id: string;
  type: string;
  from: number;
  duration: number;
  parent: string | null;
  displayName?: string;
  showInTimeline?: boolean;
  singleChildComponent?: { displayName?: string; name?: string } | null;
  getStack?: () => string | null;
  src?: string;
  volume?: number;
  startMediaFrom?: number;
  playbackRate?: number;
  sequencePlaybackRate?: number;
}

/** Seeks through every frame with the sequence registry on, collecting the <Audio> elements. */
async function probe(c: Resolved): Promise<void> {
  const seen = new Map<string, ProbeSound>();
  const volumes = new Map<string, number[]>();
  const all = new Map<string, RegisteredSequence>();
  const Collect = () => {
    const seqs = (Internals as unknown as { useSequenceManagerSequences(): RegisteredSequence[] }).useSequenceManagerSequences() ?? [];
    useEffect(() => {
      for (const s of seqs) all.set(s.id, s);
    });
    return null;
  };
  const SeqProvider = Internals.SequenceManagerProvider as unknown as ComponentType<{ children?: React.ReactNode }>;
  const Registration = (Internals as unknown as { SequenceRegistrationContext: React.Context<boolean> }).SequenceRegistrationContext;
  const Inner = c.component;
  // Interactivity on (as in the Studio): Remotion's components keep where their JSX was written (getStack).
  const Interactive = ((Internals as unknown as { EnableInteractivityProvider?: ComponentType<{ children?: React.ReactNode }> }).EnableInteractivityProvider ?? Fragment) as ComponentType<{ children?: React.ReactNode }>;
  const Wrapped: ComponentType<Props> = (p) => h(SeqProvider, null, h(Registration.Provider, { value: true }, h(Interactive, null, h(Inner, p)), h(Collect)));
  const ref = createRef<PlayerRef>();
  mountPlayer(c, Wrapped, ref, c.props);
  const absFrom = (s: RegisteredSequence): number => {
    let f = s.from;
    let p = s.parent ? all.get(s.parent) : undefined;
    while (p) {
      f += p.from;
      p = p.parent ? all.get(p.parent) : undefined;
    }
    return f;
  };
  // interpolate()/spring() calls of the animation's module (the probe page's "remotion" reports them).
  let frame = 0;
  const calls = new Map<string, ProbeCall>();
  window.__chrisCall = (kind, stack, args, measureSpring) => {
    const loc = stack.match(/\/b\/bundle\.js[^\s)]*?:(\d+):(\d+)/);
    if (!loc) return;
    const key = `${kind}|${loc[1]}:${loc[2]}`;
    const input = kind === "interpolate" ? args.input : args.frame;
    const off = typeof input === "number" && Number.isFinite(input) ? Math.round((frame - input) * 1000) / 1000 : NaN;
    const known = calls.get(key);
    if (known) {
      if (known.offset !== null && known.offset !== off) known.offset = null;
      known.first = Math.min(known.first, frame);
      known.last = Math.max(known.last, frame);
      return;
    }
    const list = (v: unknown) => (Array.isArray(v) && v.length <= 64 && v.every((x) => typeof x === "number" || typeof x === "string") ? (v as (number | string)[]) : undefined);
    const call: ProbeCall = { kind: kind as ProbeCall["kind"], loc: `${loc[1]}:${loc[2]}`, offset: Number.isNaN(off) ? null : off, first: frame, last: frame };
    if (kind === "interpolate") {
      call.inputRange = list(args.inputRange);
      call.outputRange = list(args.outputRange);
      call.easing = typeof (args.options as { easing?: unknown } | undefined)?.easing === "function";
    } else {
      const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
      call.delay = num(args.delay, 0);
      call.from = num(args.from, 0);
      call.to = num(args.to, 1);
      let frames = num(args.durationInFrames, NaN);
      if (Number.isNaN(frames))
        try {
          frames = measureSpring({ fps: args.fps, config: args.config ?? {} });
        } catch {
          frames = NaN;
        }
      call.frames = Number.isFinite(frames) ? frames : undefined;
    }
    calls.set(key, call);
  };
  for (let f = 0; f < c.durationInFrames; f++) {
    frame = f;
    flushSync(() => ref.current?.seekTo(f));
    await sleep(0);
    // The <audio> elements on screen now: Remotion sets each one's volume for this frame (number or callback).
    const tags = [...document.querySelectorAll("audio")];
    for (const s of all.values()) {
      if (s.type !== "audio" || !s.src) continue;
      if (!seen.has(s.id))
        seen.set(s.id, {
          src: s.src,
          from: absFrom(s),
          duration: Math.min(s.duration, c.durationInFrames - absFrom(s)),
          startMediaFrom: s.startMediaFrom ?? 0,
          volume: typeof s.volume === "number" ? s.volume : 1,
          fadeIn: 0,
          fadeOut: 0,
          playbackRate: (s.playbackRate ?? 1) * (s.sequencePlaybackRate ?? 1),
        });
      const snd = seen.get(s.id)!;
      const abs = new URL(s.src, location.href).href;
      const same = tags.filter((a) => a.src === abs);
      const k = f - snd.from;
      // Muted in the code (the speaker of its layer): silent.
      if (same.length === 1 && k >= 0 && k < snd.duration) (volumes.get(s.id) ?? volumes.set(s.id, []).get(s.id)!)[k] = same[0].muted ? 0 : same[0].volume;
    }
  }
  for (const [id, v] of volumes) {
    const snd = seen.get(id)!;
    Object.assign(snd, fitVolume(Array.from({ length: snd.duration }, (_, i) => v[i] ?? NaN)));
  }
  window.__chrisCall = undefined;
  // The structure: one entry per sequence, the same one again after a remount counted once.
  const keyOf = new Map<string, string>();
  const sequences = new Map<string, ProbeSequence>();
  const order = [...all.values()];
  const key = (s: RegisteredSequence): string => {
    const known = keyOf.get(s.id);
    if (known) return known;
    const parent = s.parent && all.has(s.parent) ? key(all.get(s.parent)!) : null;
    const child = s.singleChildComponent?.displayName ?? s.singleChildComponent?.name ?? "";
    let stack: string | null = null;
    try {
      stack = s.getStack?.() ?? null;
    } catch {
      /* no stack */
    }
    const m = typeof stack === "string" ? stack.match(/\/b\/bundle\.js[^\s)]*?:(\d+):(\d+)/) : null;
    const loc = m ? `${m[1]}:${m[2]}` : "";
    // Where it is written tells two identical copies apart (a remount is at the same place).
    const k = [s.type, s.displayName ?? "", absFrom(s), s.duration, s.src ?? "", child, parent ?? "", loc].join("|");
    keyOf.set(s.id, k);
    if (!sequences.has(k))
      sequences.set(k, {
        key: k,
        type: s.type,
        name: s.displayName || child,
        from: absFrom(s),
        duration: Math.min(s.duration, Math.max(1, c.durationInFrames - absFrom(s))),
        parent,
        showInTimeline: s.showInTimeline !== false,
        ...(s.src ? { src: s.src, startMediaFrom: s.startMediaFrom ?? 0, playbackRate: (s.playbackRate ?? 1) * (s.sequencePlaybackRate ?? 1) } : {}),
        order: sequences.size,
        ...(loc ? { loc } : {}),
      });
    return k;
  };
  // Effects run children first: walk in registration order, parents resolved on the way.
  for (const s of order) key(s);
  window.__chrisProbe = {
    id: c.id,
    ids: c.ids,
    width: c.width,
    height: c.height,
    fps: c.fps,
    durationInFrames: c.durationInFrames,
    defaultProps: JSON.parse(JSON.stringify(c.defaultProps)),
    variables: JSON.parse(JSON.stringify(remotionVariables(c.composition.schema, c.defaultProps))),
    sounds: [...seen.values()],
    sequences: [...sequences.values()],
    calls: [...calls.values()],
  };
}

export interface RenderOptions {
  licenseKey: string | null;
  /** First and last frame (inclusive); default the whole composition. */
  frameRange?: [number, number];
  scale?: number;
}

async function render(c: Resolved): Promise<void> {
  let file: Uint8Array | null = null;
  const CHUNK = 1 << 20;
  window.__chrisRender = async (o) => {
    const { renderMediaOnWeb } = await import("@remotion/web-renderer");
    const res = await renderMediaOnWeb({
      composition: { ...c.composition, id: c.id, component: c.component, width: c.width, height: c.height, fps: c.fps, durationInFrames: c.durationInFrames, defaultProps: c.defaultProps, calculateMetadata: null },
      inputProps: c.props,
      transparent: true,
      muted: true,
      container: "webm",
      videoCodec: "vp9",
      licenseKey: o.licenseKey,
      ...(o.frameRange ? { frameRange: o.frameRange } : {}),
      ...(o.scale ? { scale: o.scale } : {}),
    } as never);
    const blob = await (res as { getBlob(): Promise<Blob> }).getBlob();
    file = new Uint8Array(await blob.arrayBuffer());
    return { chunks: Math.ceil(file.length / CHUNK), size: file.length };
  };
  window.__chrisChunk = (i) => {
    const part = file!.subarray(i * CHUNK, (i + 1) * CHUNK);
    let s = "";
    for (let j = 0; j < part.length; j += 32768) s += String.fromCharCode(...part.subarray(j, j + 32768));
    return btoa(s);
  };
}

export async function boot(o: BootOptions): Promise<void> {
  try {
    const c = await resolve(o);
    if (o.mode === "live") await live(c, o);
    else if (o.mode === "probe") await probe(c);
    else await render(c);
  } catch (e) {
    window.__chrisError = (e as Error)?.message ?? String(e);
    console.error(e);
  }
}
