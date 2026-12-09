/**
 * Sequence editor: a HyperFrames animation opened like a nested sequence in
 * Premiere (docs/PLANO-SEQUENCIAS.md, sections 4, 5, 6 and 12).
 *
 * Double click on an animation clip (or "Abrir sequência" in its menu) puts
 * the animation in the timeline area, with a breadcrumb "Projeto › <nome>"
 * (Esc or a click on "Projeto" goes back):
 *  - one lane per data-track-index; each timed element is a clip (visual,
 *    audio with its waveform, video, nested composition); under it, its GSAP
 *    tweens as bars with keyframe diamonds; read-only items show a lock;
 *  - the part of the animation the project clip does not use is shaded;
 *  - the preview shows the composition live (LiveComposition: a same-origin
 *    iframe sought to the sequence time, no render);
 *  - the inspector edits the selected element (position, size, rotation,
 *    opacity, dissolve, sound, text) and the declared variables.
 *
 * The HTML is the source of truth: every edit is an operation sent to
 * POST /api/sequence/:assetId/op with the hash of the text it was made on
 * (409: someone else changed the file → reload and tell; 422: the edit is
 * not possible → the server's Portuguese message). Each edit becomes one
 * step {file, before, after} in the project's undo history (EditorStore
 * external steps), replayed with PUT and the same hash check.
 * While a value is dragged, the edit is computed here (src/core/hf-edit.ts
 * runs in the browser) and the live page is updated without reload; the file
 * is written on release. The file is watched (polling its hash) so edits by
 * Claude or a code editor reload the sequence.
 *
 * Sound: the live page stays muted (the server injects that); the sounds of
 * the composition play in the editor's SoundPool on the sequence clock
 * (composition seconds), read from the HTML the live page shows right now,
 * so each edit (timing, track, volume, fades, media start, added or removed
 * <audio>) is heard at once. Files come from the /hf/ route (path kept inside
 * the animation's folder). The main preview's sounds are suspended meanwhile.
 */
import type { SequenceElement, SequenceModel, SequenceOp, SequenceProp, SequenceTween, SequenceVariable } from "../../../src/core/hf-edit.js";
import { lengthOf } from "../../../src/core/edit.js";
import type { Clip, Project } from "../../../src/schema/project.js";
import { compositionAudio, resolveSounds, soundGainAt, soundSourceTime, type CompositionSoundRef } from "../../../src/core/composition-audio.js";
import { LiveComposition } from "../engine/live-composition.js";
import { SoundPool, type PoolSound } from "../engine/sound-pool.js";
import type { EditorStore, ExternalStep } from "../state/store.js";
import { CodeEditor, type CodeSaveResult } from "./code-editor.js";
import { h } from "./dom.js";
import { iconButton, inlineIcon } from "./icons.js";
import { prow, scrubInput, section, type ScrubOptions } from "./inspector.js";
import { waveformCanvas } from "./waveform.js";

export interface SequenceEnv {
  message(text: string, kind?: "error" | "warn" | "info"): void;
  /** The sequence opened or closed (main.ts swaps the transport and the preview). */
  changed(open: boolean): void;
  /** Time display of the transport. */
  showTime(t: number, duration: number, fps: number): void;
  playState(playing: boolean): void;
}

interface Loaded {
  file: string;
  hash: string;
  text: string;
  model: SequenceModel;
}

type Sel = { element: string; kf?: { time: number; tween: string } } | null;

type Drag =
  | { kind: "el"; id: string; mode: "move" | "start" | "end"; x0: number; y0: number; start0: number; dur0: number; track0: number; moved: boolean; el: HTMLElement }
  | { kind: "kf"; element: string; tween: string; from: number; props?: SequenceProp[]; x0: number; moved: boolean; el: HTMLElement }
  | { kind: "scrub" };

const HEAD_W = 168;
const EL_H = 26;
const TW_H = 13;
const EDGE_PX = 7;
const TAIL_S = 1;
const POLL_MS = 2000;
const LOCK_TIP = "Peça ao Claude ou edite o código";
const PROP_LABEL: Record<SequenceProp, string> = { x: "X", y: "Y", scale: "Zoom", rotation: "Rotação", opacity: "Opacidade", width: "Largura", height: "Altura" };
const DEFAULTS: Record<SequenceProp, number> = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, width: 0, height: 0 };
const SEQ_PROPS = new Set<string>(["x", "y", "scale", "rotation", "opacity", "width", "height"]);

type HfModule = typeof import("../../../src/core/hf-edit.js");
let hfModule: Promise<HfModule> | null = null;
/** The HTML writer, loaded on the first live drag (it brings the HyperFrames parsers). */
const hf = () => (hfModule ??= import("../../../src/core/hf-edit.js"));

interface CallResult<T> {
  ok: boolean;
  status: number;
  data: T & { error?: string };
}
async function call<T>(method: string, url: string, body?: unknown): Promise<CallResult<T>> {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  return { ok: r.ok, status: r.status, data };
}

const div = (cls: string) => h("div", { class: cls });
const r3 = (v: number) => Math.round(v * 1000) / 1000;
/** A text typed as `$nome`: the element becomes the variable "nome". */
const VAR_TYPED = /^\s*\$([A-Za-z_][A-Za-z0-9_-]*)\s*$/;

/** A variable id from a text ("Nome do reitor" → "nome_do_reitor"), not among `taken`. */
function uniqueVarId(from: string, taken: string[]): string {
  let base = from
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24)
    .replace(/_+$/, "");
  if (!/^[a-z_]/.test(base)) base = base ? `t_${base}` : "texto";
  let id = base;
  for (let i = 2; taken.includes(id); i++) id = `${base}_${i}`;
  return id;
}

function fmtRuler(t: number, step: number): string {

  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const ss = step < 1 ? s.toFixed(1) : String(Math.round(s));
  return m ? `${m}:${ss.padStart(step < 1 ? 4 : 2, "0")}` : `${ss}s`;
}

export class SequenceEditor {
  private assetId: string | null = null;
  private clipId: string | null = null;
  private cur: Loaded | null = null;
  private time = 0;
  private playing = false;
  private shuttleRate = 0;
  private frame = 0;
  private sel: Sel = null;
  private pps = 0;
  private drag: Drag | null = null;
  /** Edits in flight: the watcher waits, and a new edit waits for the previous one. */
  private queue: Promise<unknown> = Promise.resolve();
  private busy = 0;
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  /** A live drag in progress: the latest edit to show, drawn once per frame. */
  private livePending: SequenceOp | null = null;
  private liveFrame = 0;
  private liveDragging = false;

  private root = h("div", { class: "tl seq" });
  private toolbar = div("tl-toolbar seq-bar");
  private shared = div("seq-shared");
  private heads = div("tl-heads");
  private scroll = div("tl-scroll");
  private content = div("tl-content");
  private playhead = div("tl-playhead");
  private stage = div("seq-stage");
  private frameBox = div("seq-frame");
  private live: LiveComposition;
  private sounds: SoundPool;
  private soundBox = h("div", { class: "seq-sounds", hidden: "" });
  /** The HTML the live page shows (the file, or a value being dragged): the sounds come from it. */
  private soundText = "";
  private soundRefs: { text: string; refs: CompositionSoundRef[] } | null = null;
  private soundFrame = 0;
  private insp = h("div", { class: "insp seq-insp" });
  /** "Código": the animation's files in a code editor next to the preview (ui/code-editor.ts). */
  readonly code: CodeEditor;

  constructor(
    private readonly store: EditorStore,
    private readonly hosts: { timeline: HTMLElement; stage: HTMLElement; inspector: HTMLElement },
    private readonly env: SequenceEnv,
  ) {
    const body = div("tl-body");
    this.scroll.appendChild(this.content);
    body.append(this.heads, this.scroll);
    this.root.append(this.toolbar, this.shared, body);
    this.root.hidden = true;
    this.stage.hidden = true;
    this.insp.hidden = true;
    this.stage.appendChild(this.frameBox);
    this.live = new LiveComposition(this.frameBox);
    document.body.appendChild(this.soundBox);
    this.sounds = new SoundPool(this.soundBox);
    this.live.onReady = () => this.renderInspector();
    this.live.onError = (m) => this.env.message(m, "warn");
    hosts.timeline.appendChild(this.root);
    hosts.stage.appendChild(this.stage);
    hosts.inspector.appendChild(this.insp);
    this.code = new CodeEditor(hosts.stage, {
      assetId: () => this.assetId,
      entry: () => this.cur,
      saveEntry: (text, base) => this.saveText(text, base),
      reloadLive: () => this.cur && void this.live.load(this.liveUrl(), this.cur.text, this.time),
      pushStep: (step) => this.store.pushExternal(step),
      message: (text, kind) => this.env.message(text, kind),
    });
    // The preview area itself (it narrows when the code panel opens).
    new ResizeObserver(() => this.isOpen && this.fitFrame()).observe(this.stage);
    new ResizeObserver(() => this.isOpen && this.renderTimeline()).observe(this.scroll);

    this.content.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    this.content.addEventListener("pointermove", (e) => this.onPointerMove(e));
    this.content.addEventListener("pointerup", (e) => this.onPointerUp(e));
    this.content.addEventListener("pointercancel", () => this.cancelDrag());
    this.scroll.addEventListener("scroll", () => (this.heads.scrollTop = this.scroll.scrollTop));
    this.scroll.addEventListener(
      "wheel",
      (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          this.zoom(e.deltaY < 0 ? 1.25 : 0.8);
        } else if (e.shiftKey || e.deltaX) {
          e.preventDefault();
          this.scroll.scrollLeft += e.deltaX || e.deltaY;
        }
      },
      { passive: false },
    );
    store.on((reason) => {
      if (!this.isOpen) return;
      if (reason === "project" || reason === "media") this.onProject();
    });
    document.addEventListener("visibilitychange", () => this.isOpen && !document.hidden && void this.poll());
  }

  get isOpen(): boolean {
    return this.assetId !== null;
  }
  /** Asset and clip being edited (tests and the chat context). */
  get state(): { assetId: string | null; clipId: string | null; time: number; selection: Sel; hash: string } {
    return { assetId: this.assetId, clipId: this.clipId, time: this.time, selection: this.sel, hash: this.cur?.hash ?? "" };
  }

  private get model(): SequenceModel | null {
    return this.cur?.model ?? null;
  }
  private get fps(): number {
    return this.model?.composition.fps || 30;
  }
  private get duration(): number {
    const m = this.model;
    if (!m) return 1;
    if (m.composition.duration) return m.composition.duration;
    let end = 0;
    for (const e of m.elements) if (e.timed) end = Math.max(end, e.start + (e.duration ?? 0));
    return Math.max(end, this.live.window?.__player?.getDuration?.() ?? 0, 1);
  }
  private clip(): Clip | undefined {
    return this.store.project.clips.find((c) => c.id === this.clipId);
  }
  private name(): string {
    const p = this.store.project;
    const c = this.clip();
    const a = p.assets.find((x) => x.id === this.assetId);
    return c?.name ?? a?.name ?? this.assetId ?? "";
  }

  // ------------------------------------------------------------ open / close

  /** Opens the animation of a clip. Captions are not sequences (they keep their text editing). */
  async open(clipId: string): Promise<boolean> {
    const p = this.store.project;
    const c = p.clips.find((x) => x.id === clipId);
    const asset = c && p.assets.find((a) => a.id === c.asset);
    if (!c || asset?.type !== "hyperframes") return false;
    const r = await call<Loaded>("GET", `/api/sequence/${encodeURIComponent(asset.id)}`);
    if (!r.ok) {
      this.env.message(`Não foi possível abrir a sequência: ${r.data.error ?? `HTTP ${r.status}`}`, "error");
      return false;
    }
    const wasOpen = this.isOpen;
    this.stopPlayback();
    this.assetId = asset.id;
    this.clipId = clipId;
    this.cur = r.data;
    this.sel = null;
    this.pps = 0;
    // Start at the part of the animation the clip shows.
    this.time = Math.min(c.in ?? 0, this.duration);
    this.root.hidden = false;
    this.stage.hidden = false;
    this.insp.hidden = false;
    document.body.classList.add("seq-open");
    void this.live.load(this.liveUrl(), r.data.text, this.time);
    this.soundText = r.data.text;
    this.soundRefs = null;
    this.startSounds();
    void hf().catch(() => {}); // the writer for live drags, ready before the first one
    this.fitFrame();
    this.render();
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => void this.poll(), POLL_MS);
    this.code.opened(asset.id);
    if (!wasOpen) this.env.changed(true);
    return true;
  }

  close(): void {
    if (!this.isOpen || !this.code.confirmDiscard()) return;
    this.code.closed();
    this.stopPlayback();
    this.cancelDrag();
    clearInterval(this.pollTimer);
    this.assetId = null;
    this.clipId = null;
    this.cur = null;
    this.sel = null;
    this.root.hidden = true;
    this.stage.hidden = true;
    this.insp.hidden = true;
    this.live.detach();
    this.stopSounds();
    document.body.classList.remove("seq-open");
    this.env.changed(false);
  }

  private liveUrl(): string {
    const file = this.cur?.file.split("/").pop() ?? "index.html";
    return `/hf/${encodeURIComponent(this.assetId!)}/${encodeURIComponent(file)}`;
  }

  /** The project changed (undo of "Separar", clip deleted, media info). */
  private onProject(): void {
    const c = this.clip();
    if (!c) return this.close();
    if (c.asset !== this.assetId) {
      void this.open(c.id);
      return;
    }
    this.renderShared();
    this.renderTimeline();
  }

  // ------------------------------------------------------------ transport

  toggle(): void {
    if (this.playing || this.shuttleRate) this.stopPlayback();
    else this.play();
  }

  play(): void {
    this.stopShuttle();
    if (this.time >= this.duration - 1 / this.fps) this.time = 0;
    this.playing = true;
    this.live.play(this.time);
    this.env.playState(true);
    const tick = () => {
      if (!this.playing) return;
      const t = this.live.time;
      this.setTime(t, false);
      if (t >= this.duration - 1e-3) return this.stopPlayback();
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  stopPlayback(): void {
    this.stopShuttle();
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.frame);
    this.live.pause();
    this.seek(Math.round(this.time * this.fps) / this.fps);
    this.env.playState(false);
  }

  private stopShuttle(): void {
    if (!this.shuttleRate) return;
    this.shuttleRate = 0;
    cancelAnimationFrame(this.frame);
    this.seek(Math.round(this.time * this.fps) / this.fps);
  }

  /** J / L: 1×, 2×, 4× (1× forward plays), the same backwards. */
  shuttle(dir: 1 | -1): void {
    const cur = this.shuttleRate || (this.playing ? 1 : 0);
    const next = Math.sign(cur) === dir ? Math.min(4, Math.abs(cur) * 2) * dir : dir;
    this.stopPlayback();
    if (next === 1) return this.play();
    this.shuttleRate = next;
    let last = performance.now();
    const tick = (now: number) => {
      if (!this.shuttleRate) return;
      const t = this.time + ((now - last) / 1000) * this.shuttleRate;
      last = now;
      this.seek(t);
      if (t <= 0 || t >= this.duration) return this.stopShuttle();
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  seek(t: number): void {
    this.setTime(t, true);
  }

  step(frames: number): void {
    this.stopPlayback();
    this.seek(Math.round((this.time + frames / this.fps) * this.fps) / this.fps);
  }

  private setTime(t: number, seekPage: boolean): void {
    this.time = Math.max(0, Math.min(this.duration, t));
    if (seekPage) this.live.seek(this.time);
    this.playhead.style.left = `${this.time * this.pps}px`;
    this.env.showTime(this.time, this.duration, this.fps);
    if (!this.playing && !this.shuttleRate) this.scheduleInspector();
  }

  private inspFrame = 0;
  private scheduleInspector(): void {
    cancelAnimationFrame(this.inspFrame);
    this.inspFrame = requestAnimationFrame(() => {
      const a = document.activeElement;
      if (a && this.insp.contains(a) && a.matches("input, textarea, select")) return;
      if (this.liveDragging) return;
      this.renderInspector();
    });
  }

  // ------------------------------------------------------------ sound

  /** Sounds of the composition, on its own clock, as the HTML the live page shows says. */
  private soundList(): PoolSound[] {
    const assetId = this.assetId;
    if (!assetId || !this.soundText) return [];
    if (this.soundRefs?.text !== this.soundText) this.soundRefs = { text: this.soundText, refs: compositionAudio(this.soundText) };
    const refs = this.soundRefs.refs;
    if (!refs.length) return [];
    const url = (src: string) => `/hf/${encodeURIComponent(assetId)}/${src.split("/").map(encodeURIComponent).join("/")}`;
    // File lengths: what the server measured, else what the browser read when it loaded the file;
    // unknown yet (a file just added) plays until its window ends, and the browser stops at the file's end.
    const probed = new Map((this.store.media[assetId]?.sounds ?? []).map((s) => [s.src, s.length]));
    const sounds = resolveSounds(refs, this.duration, (src) => probed.get(src) ?? this.sounds.lengthOf(url(src)) ?? 1e6);
    return sounds.map((s, i) => ({
      key: `${assetId}#${i}`,
      url: url(s.src),
      sound: s,
      start: s.start,
      end: s.start + s.duration,
      gainAt: (t) => soundGainAt(s, t),
      sourceTimeAt: (t) => soundSourceTime(s, t),
    }));
  }

  /** Keeps the composition's sounds in step with the sequence clock while it is open. */
  private startSounds(): void {
    cancelAnimationFrame(this.soundFrame);
    const tick = () => {
      if (!this.isOpen) return;
      this.sounds.syncSounds(this.soundList(), this.time, this.playing);
      this.soundFrame = requestAnimationFrame(tick);
    };
    tick();
  }

  private stopSounds(): void {
    cancelAnimationFrame(this.soundFrame);
    this.sounds.destroy();
    this.soundText = "";
    this.soundRefs = null;
  }

  // ------------------------------------------------------------ keys

  /** Keys while the sequence is open. Returns true when handled (the main timeline must not act). */
  handleKey(e: KeyboardEvent): boolean {
    if (!this.isOpen) return false;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    const code = e.code;
    if (mod) {
      // Undo/redo, save and the chat work as usual; nothing else may touch the hidden project timeline.
      if (code === "KeyS" && this.code.dirty) {
        e.preventDefault();
        void this.code.save();
        return true;
      }
      if (["KeyZ", "KeyY", "KeyS", "Period"].includes(code)) return false;
      e.preventDefault();
      return true;
    }
    const frames = e.shiftKey ? 5 : 1;
    if (k === " ") this.toggle();
    else if (code === "KeyL") this.shuttle(1);
    else if (code === "KeyJ") this.shuttle(-1);
    else if (code === "KeyK") this.stopPlayback();
    else if (k === "ArrowLeft") this.step(-frames);
    else if (k === "ArrowRight") this.step(frames);
    else if (k === "Home") (this.stopPlayback(), this.seek(0));
    else if (k === "End") (this.stopPlayback(), this.seek(this.duration));
    else if (k === "[") this.goToKeyframe(-1);
    else if (k === "]") this.goToKeyframe(1);
    else if (k === "=" || k === "+") this.zoom(1.25);
    else if (k === "-" || k === "_") this.zoom(0.8);
    else if (k === "\\") this.zoomFit();
    else if (code === "KeyE") this.code.toggle();
    else if (k === "Delete" || k === "Backspace") this.deleteSelected();
    else if (k === "Escape") {
      if (this.drag) this.cancelDrag();
      else if (this.sel) this.select(null);
      else this.close();
    } else if (k === "?") return false;
    else return true;
    e.preventDefault();
    return true;
  }

  private goToKeyframe(dir: -1 | 1): void {
    const e = this.selectedElement();
    if (!e) return;
    const half = 0.5 / this.fps;
    const times = [...new Set(e.tweens.flatMap((t) => t.keyframes.map((k) => k.time)))].sort((a, b) => a - b);
    const to = dir > 0 ? times.find((x) => x > this.time + half) : [...times].reverse().find((x) => x < this.time - half);
    if (to !== undefined) (this.stopPlayback(), this.seek(to));
  }

  private deleteSelected(): void {
    const s = this.sel;
    if (!s?.kf) return;
    const tw = this.selectedElement()?.tweens.find((t) => t.id === s.kf!.tween);
    if (tw && !tw.editable) return this.env.message(`${tw.reason ?? "Somente leitura"}. ${LOCK_TIP}.`, "info");
    const props = tw ? tw.props.filter((p): p is SequenceProp => SEQ_PROPS.has(p)) : undefined;
    void this.run([{ op: "remove-keyframe", element: s.element, time: s.kf.time, props: props?.length ? props : undefined }], "Remover keyframe", () => {
      this.sel = { element: s.element };
    });
  }

  // ------------------------------------------------------------ edits

  /**
   * Sends operations one after the other (each on the text the previous one
   * left) and records them as one undo step.
   */
  run(ops: SequenceOp[], label: string, after?: () => void): Promise<boolean> {
    const job = this.queue.then(() => this.runNow(ops, label, after));
    this.queue = job.catch(() => {});
    return job;
  }

  private async runNow(ops: SequenceOp[], label: string, after?: () => void): Promise<boolean> {
    if (!this.cur || !this.assetId || !ops.length) return false;
    const assetId = this.assetId;
    const file = this.cur.file;
    const startHash = this.cur.hash;
    const before = this.cur.text;
    this.busy++;
    try {
      let hash = startHash;
      let text = before;
      let model = this.cur.model;
      for (const op of ops) {
        const r = await call<{ hash: string; before: string; after: string; model: SequenceModel; text?: string }>(
          "POST",
          `/api/sequence/${encodeURIComponent(assetId)}/op`,
          { hash, op },
        );
        if (r.status === 409) {
          this.adopt({ file, hash: r.data.hash, text: r.data.text ?? text, model: r.data.model });
          this.env.message("A animação foi alterada por outro programa (por exemplo, o Claude) enquanto você editava. A sequência mostra a versão nova; refaça a alteração.", "warn");
          if (text !== before) this.pushStep(assetId, file, before, text, startHash, hash, label);
          return false;
        }
        if (!r.ok) {
          this.env.message(r.data.error ?? `Não foi possível editar (HTTP ${r.status})`, "error");
          // Earlier ops of this group were written: keep them (one undo step).
          if (text !== before) {
            this.pushStep(assetId, file, before, text, startHash, hash, label);
            this.adopt({ file, hash, text, model });
          } else this.adopt(this.cur!, true);
          return false;
        }
        hash = r.data.hash;
        text = r.data.after;
        model = r.data.model;
      }
      if (text !== before) this.pushStep(assetId, file, before, text, startHash, hash, label);
      after?.();
      if (this.assetId === assetId) this.adopt({ file, hash, text, model });
      return true;
    } catch (e) {
      this.env.message(`Não foi possível gravar a animação: ${(e as Error).message}`, "error");
      return false;
    } finally {
      this.busy--;
    }
  }

  /** Writes the whole HTML (the code editor's save) if the file is still `base`: one undo step. */
  saveText(text: string, base: { hash: string; text: string }): Promise<CodeSaveResult> {
    const job = this.queue.then(async (): Promise<CodeSaveResult> => {
      if (!this.cur || !this.assetId) return { ok: false, error: "a sequência foi fechada" };
      const assetId = this.assetId;
      const file = this.cur.file;
      this.busy++;
      try {
        const r = await call<{ hash: string; model: SequenceModel; text?: string }>("PUT", `/api/sequence/${encodeURIComponent(assetId)}`, { hash: base.hash, text });
        if (r.status === 409) return { ok: false, conflict: { hash: r.data.hash, text: r.data.text ?? "" } };
        if (!r.ok) return { ok: false, error: r.data.error ?? `HTTP ${r.status}` };
        if (text !== base.text) this.pushStep(assetId, file, base.text, text, base.hash, r.data.hash, "Editar código");
        if (this.assetId === assetId) this.adopt({ file, hash: r.data.hash, text, model: r.data.model });
        return { ok: true, hash: r.data.hash };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      } finally {
        this.busy--;
      }
    });
    this.queue = job.catch(() => {});
    return job;
  }

  /** One undo step {file, before, after}, replayed with PUT if the file is still what we left. */
  private pushStep(assetId: string, file: string, before: string, after: string, hashBefore: string, hashAfter: string, label: string): void {
    let hb = hashBefore;
    let ha = hashAfter;
    const put = async (text: string, expect: string): Promise<string | null> => {
      const r = await call<{ hash: string; model: SequenceModel; text?: string }>("PUT", `/api/sequence/${encodeURIComponent(assetId)}`, { hash: expect, text });
      if (r.status === 409) {
        this.env.message(`A animação "${file}" foi alterada por outro programa depois desta edição; o desfazer não sobrescreveu a versão nova.`, "warn");
        if (this.assetId === assetId && r.data.model) this.adopt({ file, hash: r.data.hash, text: r.data.text ?? "", model: r.data.model });
        return null;
      }
      if (!r.ok) {
        this.env.message(r.data.error ?? `Não foi possível desfazer (HTTP ${r.status})`, "error");
        return null;
      }
      if (this.assetId === assetId) this.adopt({ file, hash: r.data.hash, text, model: r.data.model });
      return r.data.hash;
    };
    const step: ExternalStep = {
      external: true,
      label: `${label} (animação)`,
      undo: async () => {
        const h2 = await put(before, ha);
        if (h2 === null) return false;
        hb = h2;
        return true;
      },
      redo: async () => {
        const h2 = await put(after, hb);
        if (h2 === null) return false;
        ha = h2;
        return true;
      },
    };
    this.store.pushExternal(step);
  }

  /** Takes a version of the file as the current one and redraws (the live page follows). */
  private adopt(next: Loaded, force = false): void {
    if (!this.isOpen) return;
    const changed = force || next.hash !== this.cur?.hash || next.text !== this.cur?.text;
    this.cur = next;
    if (this.sel && !next.model.elements.some((e) => e.id === this.sel!.element)) this.sel = null;
    if (changed && next.text) {
      this.live.apply(next.text, this.time);
      this.soundText = next.text;
      this.code.entryChanged(next);
    }
    this.render();
  }

  /** Watches the file: an edit by Claude or a code editor reloads the sequence (and is one undo step). */
  private async poll(): Promise<void> {
    if (!this.isOpen || this.busy || this.drag || this.liveDragging || document.hidden) return;
    const assetId = this.assetId!;
    const r = await call<Loaded>("GET", `/api/sequence/${encodeURIComponent(assetId)}`).catch(() => null);
    if (!r?.ok || this.assetId !== assetId || this.busy || !this.cur || r.data.hash === this.cur.hash) return;
    const old = this.cur;
    this.pushStep(assetId, old.file, old.text, r.data.text, old.hash, r.data.hash, "Alteração externa");
    this.adopt(r.data);
    this.env.message("A animação foi alterada fora do editor (Claude ou editor de código); a sequência foi atualizada.", "info");
  }

  /** Shows an edit in the live page while a value is dragged (computed here, not written). */
  private previewLive(op: SequenceOp): void {
    this.livePending = op;
    this.liveDragging = true;
    if (this.liveFrame) return;
    this.liveFrame = requestAnimationFrame(async () => {
      this.liveFrame = 0;
      const pending = this.livePending;
      this.livePending = null;
      if (!pending || !this.cur) return;
      try {
        const html = (await hf()).applySequenceOp(this.cur.text, pending);
        if (this.liveDragging) {
          this.live.apply(html, this.time);
          this.soundText = html;
        }
      } catch {
        /* not possible: the release will say why */
      }
    });
  }

  /** End of a live drag: writes the edit. */
  private commitLive(op: SequenceOp, label: string): void {
    this.liveDragging = false;
    this.livePending = null;
    void this.run([op], label);
  }

  // ------------------------------------------------------------ "Separar este clipe"

  private sharedCount(): number {
    return this.store.project.clips.filter((c) => c.asset === this.assetId).length;
  }

  /** Copies the animation folder and points only this clip at the copy (one undo step in the project). */
  async separate(): Promise<void> {
    const c = this.clip();
    const assetId = this.assetId;
    if (!c || !assetId) return;
    const r = await call<{ path: string; name: string }>("POST", `/api/sequence/${encodeURIComponent(assetId)}/separate`);
    if (!r.ok) return this.env.message(r.data.error ?? `Não foi possível separar (HTTP ${r.status})`, "error");
    const p: Project = structuredClone(this.store.project);
    const ids = new Set(p.assets.map((a) => a.id));
    let id = r.data.name.replace(/[^\w-]/g, "_") || `${assetId}-2`;
    for (let n = 2; ids.has(id); n++) id = `${r.data.name}_${n}`;
    p.assets.push({ id, type: "hyperframes", path: r.data.path, name: r.data.name });
    const clip = p.clips.find((x) => x.id === c.id);
    if (!clip) return;
    clip.asset = id;
    if (this.store.apply(p)) {
      this.env.message(`Este clipe agora usa uma cópia própria da animação ("${r.data.name}").`, "info");
      await this.open(c.id);
    }
  }

  // ------------------------------------------------------------ rendering

  private render(): void {
    if (!this.isOpen) return;
    this.renderBar();
    this.renderShared();
    this.renderTimeline();
    this.renderInspector();
    this.env.showTime(this.time, this.duration, this.fps);
  }

  private renderBar(): void {
    const back = h("button", { class: "seq-crumb", "data-tip": "Voltar ao projeto", "data-key": "Esc", onclick: () => this.close() }, "Projeto");
    const icon = inlineIcon("motion", 13);
    this.toolbar.replaceChildren(
      h("nav", { class: "seq-crumbs", "aria-label": "Navegação" }, back, h("span", { class: "seq-sep" }, "›"), h("span", { class: "seq-name" }, icon, this.name())),
      h("span", { class: "seq-file", title: this.cur?.file ?? "" }, this.cur?.file ?? ""),
      div("tb-spacer"),
      this.code.button(),
      iconButton("zoomOut", "Diminuir zoom", () => this.zoom(0.8), { cls: "tb-i flat", key: "−" }),
      iconButton("fit", "Mostrar a animação inteira", () => this.zoomFit(), { cls: "tb-i flat", key: "\\" }),
      iconButton("zoomIn", "Aumentar zoom", () => this.zoom(1.25), { cls: "tb-i flat", key: "=" }),
    );
  }

  private renderShared(): void {
    const n = this.sharedCount();
    this.shared.hidden = n <= 1;
    if (n <= 1) return this.shared.replaceChildren();
    this.shared.replaceChildren(
      inlineIcon("link", 13),
      h("span", {}, `Esta animação aparece em ${n} lugares; as mudanças valem para todos.`),
      h("button", { class: "seq-separate", onclick: () => void this.separate() }, "Separar este clipe"),
    );
  }

  private zoom(f: number): void {
    const anchor = this.scroll.clientWidth / 2;
    const t = (this.scroll.scrollLeft + anchor) / (this.pps || 1);
    this.pps = Math.min(4000, Math.max(10, (this.pps || 100) * f));
    this.renderTimeline();
    this.scroll.scrollLeft = t * this.pps - anchor;
  }
  private zoomFit(): void {
    this.pps = 0;
    this.renderTimeline();
  }

  /** Lanes, top to bottom: the highest data-track-index first; elements without timing of their own last. */
  private lanes(): { key: string; label: string; elements: SequenceElement[] }[] {
    const m = this.model!;
    const byTrack = new Map<number, SequenceElement[]>();
    const inner: SequenceElement[] = [];
    for (const e of m.elements) {
      if (e.timed) byTrack.set(e.track, [...(byTrack.get(e.track) ?? []), e]);
      else if (e.tweens.length || e.cssAnimations.length) inner.push(e);
    }
    const out = [...byTrack.keys()].sort((a, b) => b - a).map((t) => ({ key: String(t), label: `Camada ${t}`, elements: byTrack.get(t)! }));
    if (inner.length) out.push({ key: "inner", label: "Sem tempo próprio", elements: inner });
    return out;
  }

  /** Where an element sits on the sequence timeline. */
  private span(e: SequenceElement): { start: number; end: number } {
    if (e.timed) return { start: e.start, end: e.start + (e.duration ?? Math.max(0.1, this.duration - e.start)) };
    const parent = e.parent ? this.model!.elements.find((x) => x.id === e.parent) : undefined;
    return parent?.timed ? this.span(parent) : { start: 0, end: this.duration };
  }

  private renderTimeline(): void {
    const m = this.model;
    if (!m) return;
    const dur = this.duration;
    if (this.pps <= 0) this.pps = Math.max(10, (Math.max(200, this.scroll.clientWidth - 24)) / dur);
    const width = (dur + TAIL_S) * this.pps;
    this.content.style.width = `${Math.max(width, this.scroll.clientWidth)}px`;
    const rows: HTMLElement[] = [this.ruler(dur)];
    const headRows: HTMLElement[] = [div("tl-head tl-head-ruler")];
    for (const lane of this.lanes()) {
      const laneEl = div("tl-lane seq-lane");
      laneEl.dataset.lane = lane.key;
      let height: number;
      if (lane.key === "inner") {
        let y = 0;
        for (const e of lane.elements) {
          laneEl.appendChild(this.elementBox(e, y));
          y += EL_H + TW_H * e.tweens.length + 6;
        }
        height = y;
      } else {
        const maxTw = Math.max(0, ...lane.elements.map((e) => e.tweens.length));
        for (const e of lane.elements) laneEl.appendChild(this.elementBox(e, 0));
        height = EL_H + TW_H * maxTw + 8;
      }
      laneEl.style.height = `${height}px`;
      rows.push(laneEl);
      const head = div("tl-head seq-head");
      head.style.height = `${height}px`;
      const name = h("span", { class: "name" }, lane.label);
      head.append(name);
      headRows.push(head);
    }
    rows.push(...this.trimShade(dur), this.playhead);
    this.content.replaceChildren(...rows);
    this.heads.replaceChildren(...headRows);
    this.heads.style.width = `${HEAD_W}px`;
    this.playhead.style.left = `${this.time * this.pps}px`;
  }

  private ruler(dur: number): HTMLElement {
    const r = div("tl-ruler");
    const step = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60].find((s) => s * this.pps >= 60) ?? 120;
    for (let t = 0; t <= dur + TAIL_S + 1e-9; t += step) {
      const tick = div("tl-tick");
      tick.style.left = `${t * this.pps}px`;
      tick.textContent = fmtRuler(t, step);
      r.appendChild(tick);
    }
    const end = div("tl-end");
    end.style.left = `${dur * this.pps}px`;
    end.title = "Fim da animação";
    r.appendChild(end);
    return r;
  }

  /** The part of the animation the project clip does not show (before its entry, after its end). */
  private trimShade(dur: number): HTMLElement[] {
    const c = this.clip();
    if (!c) return [];
    let len = dur;
    try {
      len = lengthOf(c, this.store.media, this.store.project.assets);
    } catch {
      /* unknown length: the whole animation */
    }
    const a = Math.max(0, c.in ?? 0);
    const b = Math.min(dur + TAIL_S, a + len);
    const out: HTMLElement[] = [];
    const shade = (from: number, to: number, side: string) => {
      if (to - from <= 1e-3) return;
      const s = div(`seq-trimmed ${side}`);
      s.style.left = `${from * this.pps}px`;
      s.style.width = `${(to - from) * this.pps}px`;
      s.title = "Trecho que o clipe do projeto não mostra (cortado na timeline principal)";
      out.push(s);
    };
    shade(0, a, "before");
    shade(b, dur + TAIL_S, "after");
    return out;
  }

  private elementBox(e: SequenceElement, top: number): HTMLElement {
    const { start, end } = this.span(e);
    const wrap = div("seq-item");
    const sel = this.sel?.element === e.id;
    const ro = e.readOnly;
    const b = div(`tl-clip seq-el seq-${e.kind}${sel ? " sel" : ""}${ro ? " ro" : ""}${e.timed ? "" : " untimed"}`);
    b.dataset.el = e.id;
    b.style.left = `${start * this.pps}px`;
    b.style.width = `${Math.max(2, (end - start) * this.pps)}px`;
    b.style.top = `${top + 3}px`;
    b.style.height = `${EL_H - 4}px`;
    b.style.bottom = "auto";
    const kindLabel = { visual: "elemento", audio: "áudio", video: "vídeo", composition: "composição" }[e.kind];
    b.title = `${e.label ?? e.text ?? e.id} (${kindLabel}, ${e.selector})\n${r3(start)}s → ${r3(end)}s${e.startReference ? `\ninício escrito como "${e.startReference}"` : ""}${ro ? `\nSomente leitura: ${ro}\n${LOCK_TIP}` : ""}`;
    if (e.kind === "audio" || e.kind === "video") {
      if (e.src && this.assetId) {
        const wave = waveformCanvas(
          this.assetId,
          this.cur?.hash ?? "",
          e.mediaStart ?? 0,
          end - start,
          (end - start) * this.pps,
          EL_H - 6,
          e.volume ?? 1,
          () => this.renderTimeline(),
          `/api/sequence/${encodeURIComponent(this.assetId)}/waveform?src=${encodeURIComponent(e.src)}`,
        );
        if (wave) b.appendChild(wave);
      }
    }
    const label = h("div", { class: "label" });
    const icon = { visual: "motion", audio: "audio", video: "video", composition: "motion" }[e.kind];
    label.append(inlineIcon(icon, 11));
    if (ro) label.append(inlineIcon("lock", 11, LOCK_TIP));
    if (e.variable) label.append(h("span", { class: "var-badge", "data-tip": `Variável: cada clipe do projeto pode ter o seu valor` }, `$${e.variable}`));
    label.append(` ${e.label ?? (e.text ? `“${e.text}”` : e.id)}`);
    b.append(label);
    if (e.timed && !ro) b.append(div("tl-edge l"), div("tl-edge r"));
    const nodes: HTMLElement[] = [b];
    e.tweens.forEach((tw, i) => nodes.push(this.tweenBar(e, tw, top + EL_H + i * TW_H)));
    wrap.append(...nodes);
    return wrap;
  }

  private tweenBar(e: SequenceElement, tw: SequenceTween, top: number): HTMLElement {
    const row = div(`seq-tween${tw.editable ? "" : " ro"}${tw.dissolve ? " dissolve" : ""}`);
    row.style.top = `${top}px`;
    const name = tw.dissolve ? (tw.dissolve === "in" ? "Dissolve de entrada" : "Dissolve de saída") : `${tw.method}: ${tw.props.join(", ") || "—"}`;
    if (tw.start === null || tw.duration === null) {
      // Unknown timing (generated by code): a lock at the element's start.
      row.style.left = `${this.span(e).start * this.pps}px`;
      row.style.width = "auto";
      row.classList.add("unknown");
      row.append(inlineIcon("lock", 10, LOCK_TIP), ` ${name}`);
      row.title = `${name}\nSomente leitura: ${tw.reason ?? "tempo calculado pelo código"}\n${LOCK_TIP}`;
      return row;
    }
    row.style.left = `${tw.start * this.pps}px`;
    row.style.width = `${Math.max(3, tw.duration * this.pps)}px`;
    row.title = `${name}\n${r3(tw.start)}s → ${r3(tw.start + tw.duration)}s${tw.ease ? ` · ${tw.ease}` : ""}${tw.editable ? "" : `\nSomente leitura: ${tw.reason ?? ""}\n${LOCK_TIP}`}`;
    if (!tw.editable) row.append(inlineIcon("lock", 10, LOCK_TIP));
    for (const kf of tw.keyframes) {
      const d = div(`seq-kf${this.sel?.kf && this.sel.element === e.id && Math.abs(this.sel.kf.time - kf.time) < 1e-4 ? " sel" : ""}`);
      d.style.left = `${(kf.time - tw.start) * this.pps}px`;
      d.dataset.kf = String(kf.time);
      d.dataset.el = e.id;
      d.dataset.tween = tw.id;
      const vals = Object.entries(kf.values).map(([k, v]) => `${k}: ${v}`).join(", ");
      d.title = `Keyframe em ${r3(kf.time)}s${vals ? `\n${vals}` : ""}${tw.editable ? "\nArraste para mover · Delete remove" : `\n${LOCK_TIP}`}`;
      row.appendChild(d);
    }
    return row;
  }

  // ------------------------------------------------------------ timeline interaction

  private timeAt(clientX: number): number {
    const r = this.content.getBoundingClientRect();
    return Math.max(0, (clientX - r.left) / this.pps);
  }
  private laneAt(clientY: number): string | null {
    for (const l of this.content.querySelectorAll<HTMLElement>("[data-lane]")) {
      const r = l.getBoundingClientRect();
      if (clientY >= r.top && clientY < r.bottom) return l.dataset.lane!;
    }
    return null;
  }
  private snap(t: number): number {
    return Math.round(t * this.fps) / this.fps;
  }

  private select(sel: Sel): void {
    this.sel = sel;
    this.renderTimeline();
    this.renderInspector();
  }
  private selectedElement(): SequenceElement | undefined {
    return this.model?.elements.find((e) => e.id === this.sel?.element);
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || !this.model) return;
    const target = e.target as HTMLElement;
    const kfEl = target.closest<HTMLElement>("[data-kf]");
    const elEl = target.closest<HTMLElement>(".seq-el[data-el]");
    this.stopPlayback();
    if (kfEl) {
      const time = Number(kfEl.dataset.kf);
      const element = kfEl.dataset.el!;
      const tw = this.model.elements.find((x) => x.id === element)?.tweens.find((t) => t.id === kfEl.dataset.tween);
      this.sel = { element, kf: { time, tween: kfEl.dataset.tween! } };
      this.seek(time);
      this.renderInspector();
      this.content.querySelectorAll(".seq-kf.sel").forEach((x) => x.classList.remove("sel"));
      kfEl.classList.add("sel");
      if (tw?.editable) {
        const props = tw.props.filter((p): p is SequenceProp => SEQ_PROPS.has(p));
        this.drag = { kind: "kf", element, tween: tw.id, from: time, props: props.length ? props : undefined, x0: e.clientX, moved: false, el: kfEl };
        this.content.setPointerCapture(e.pointerId);
      }
      e.preventDefault();
      return;
    }
    if (elEl) {
      const id = elEl.dataset.el!;
      const el = this.model.elements.find((x) => x.id === id)!;
      const r = elEl.getBoundingClientRect();
      const mode = e.clientX - r.left <= EDGE_PX ? "start" : r.right - e.clientX <= EDGE_PX ? "end" : "move";
      if (this.sel?.element !== id || this.sel.kf) {
        this.sel = { element: id };
        this.content.querySelectorAll(".seq-el.sel, .seq-kf.sel").forEach((x) => x.classList.remove("sel"));
        elEl.classList.add("sel");
        this.renderInspector();
      }
      if (el.timed && !el.readOnly) {
        const { start, end } = this.span(el);
        this.drag = { kind: "el", id, mode, x0: e.clientX, y0: e.clientY, start0: start, dur0: end - start, track0: el.track, moved: false, el: elEl };
        this.content.setPointerCapture(e.pointerId);
      }
      e.preventDefault();
      return;
    }
    if (!target.closest(".tl-ruler") && this.sel) this.select(null);
    this.drag = { kind: "scrub" };
    this.seek(this.timeAt(e.clientX));
    this.content.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  private onPointerMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d) {
      const el = (e.target as HTMLElement).closest<HTMLElement>(".seq-el[data-el]");
      if (el && !el.classList.contains("ro") && !el.classList.contains("untimed")) {
        const r = el.getBoundingClientRect();
        this.content.style.cursor = e.clientX - r.left <= EDGE_PX || r.right - e.clientX <= EDGE_PX ? "ew-resize" : "grab";
      } else this.content.style.cursor = "";
      return;
    }
    if (d.kind === "scrub") return this.seek(this.timeAt(e.clientX));
    const dt = (e.clientX - d.x0) / this.pps;
    if (!d.moved && Math.abs(e.clientX - d.x0) < 3 && (d.kind !== "el" || Math.abs(e.clientY - d.y0) < 6)) return;
    d.moved = true;
    if (d.kind === "kf") {
      const to = Math.max(0, this.snap(d.from + dt));
      d.el.style.transform = `translateX(${(to - d.from) * this.pps}px)`;
      return;
    }
    const { start, dur } = this.dragResult(d, dt);
    d.el.style.left = `${start * this.pps}px`;
    d.el.style.width = `${Math.max(2, dur * this.pps)}px`;
    if (d.mode === "move") {
      const lane = this.laneAt(e.clientY);
      d.el.style.transform = lane && lane !== "inner" && lane !== String(d.track0) ? "translateY(-3px)" : "";
      d.el.classList.toggle("to-lane", !!lane && lane !== "inner" && lane !== String(d.track0));
    }
  }

  private dragResult(d: Extract<Drag, { kind: "el" }>, dt: number): { start: number; dur: number } {
    const min = 1 / this.fps;
    if (d.mode === "move") return { start: Math.max(0, this.snap(d.start0 + dt)), dur: d.dur0 };
    if (d.mode === "start") {
      const start = Math.min(d.start0 + d.dur0 - min, Math.max(0, this.snap(d.start0 + dt)));
      return { start, dur: d.start0 + d.dur0 - start };
    }
    return { start: d.start0, dur: Math.max(min, this.snap(d.dur0 + dt)) };
  }

  private onPointerUp(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    if (!d || d.kind === "scrub" || !d.moved) return;
    const dt = (e.clientX - d.x0) / this.pps;
    if (d.kind === "kf") {
      const to = Math.max(0, this.snap(d.from + dt));
      if (Math.abs(to - d.from) < 1e-6) return this.renderTimeline();
      void this.run([{ op: "move-keyframe", element: d.element, from: d.from, to, props: d.props }], "Mover keyframe", () => {
        this.sel = { element: d.element, kf: { time: to, tween: "" } };
      }).then((ok) => ok || this.renderTimeline());
      return;
    }
    const { start, dur } = this.dragResult(d, dt);
    const ops: SequenceOp[] = [];
    const lane = d.mode === "move" ? this.laneAt(e.clientY) : null;
    if (Math.abs(start - d.start0) > 1e-6 || Math.abs(dur - d.dur0) > 1e-6)
      ops.push(d.mode === "move" ? { op: "timing", element: d.id, start: r3(start) } : { op: "timing", element: d.id, start: r3(start), duration: r3(dur) });
    if (lane && lane !== "inner" && lane !== String(d.track0)) ops.push({ op: "track", element: d.id, track: Number(lane) });
    if (!ops.length) return this.renderTimeline();
    void this.run(ops, ops.some((o) => o.op === "track") ? "Mover para outra camada" : d.mode === "move" ? "Mover elemento" : "Aparar elemento").then((ok) => ok || this.renderTimeline());
  }

  private cancelDrag(): void {
    if (!this.drag) return;
    this.drag = null;
    this.renderTimeline();
  }

  // ------------------------------------------------------------ preview frame

  private fitFrame(): void {
    const m = this.model;
    if (!m) return;
    const r = this.stage.getBoundingClientRect();
    const { width, height } = m.composition;
    const s = Math.max(0.05, Math.min(r.width / width, r.height / height));
    this.frameBox.style.width = `${width * s}px`;
    this.frameBox.style.height = `${height * s}px`;
    const f = this.live.iframe;
    f.style.width = `${width}px`;
    f.style.height = `${height}px`;
    f.style.transform = `scale(${s})`;
  }

  // ------------------------------------------------------------ inspector

  private renderInspector(): void {
    if (!this.isOpen || !this.model) return;
    const e = this.selectedElement();
    this.insp.replaceChildren(...(e ? this.elementPanel(e) : this.compositionPanel()));
  }

  /** A number field: dragging shows the value, the release (or typing) writes it. */
  private scrub(value: number, make: (v: number) => SequenceOp, label: string, o: ScrubOptions = {}): HTMLElement {
    return this.field(value, make, label, o, false);
  }

  /** Like `scrub`, and while dragging the live page shows the edit without writing it (PoC 3). */
  private liveScrub(value: number, make: (v: number) => SequenceOp, label: string, o: ScrubOptions = {}): HTMLElement {
    return this.field(value, make, label, o, true);
  }

  private field(value: number, make: (v: number) => SequenceOp, label: string, o: ScrubOptions, live: boolean): HTMLElement {
    let last: number | null = null;
    return scrubInput(
      value,
      {
        drag: (v) => {
          last = v;
          if (live) this.previewLive(make(v));
        },
        dragEnd: () => {
          if (last !== null) this.commitLive(make(last), label);
          last = null;
        },
        set: (v) => {
          this.liveDragging = false;
          void this.run([make(v)], label);
        },
      },
      o,
    );
  }

  private compositionPanel(): HTMLElement[] {
    const m = this.model!;
    const c = m.composition;
    const out: HTMLElement[] = [
      h(
        "div",
        { class: "insp-head" },
        h("div", { class: "title" }, this.name()),
        h("div", { class: "sub" }, `animação HyperFrames · ${c.width}×${c.height} · ${r3(this.duration)} s · ${this.cur?.file ?? ""}`),
      ),
    ];
    if (m.variables.length) out.push(section(["Variáveis", "Valores padrão declarados em data-composition-variables. Cada clipe desta animação no projeto pode ter os seus valores (inspetor do projeto, Textos / Variáveis). Para criar uma, digite $nome num texto."], ...m.variables.map((v) => this.variableRow(v))));
    if (m.warnings.length) out.push(section("Avisos", ...m.warnings.map((w) => h("p", { class: "hint" }, w))));
    out.push(
      section(
        ["Sequência", "Clique num elemento da timeline para editar posição, tamanho, rotação, opacidade, dissolve, som e texto. O que tem cadeado é somente leitura: peça ao Claude ou edite o código."],
        h("p", { class: "hint" }, "Cada mudança é gravada no HTML da animação e entra no Ctrl+Z do projeto."),
      ),
    );
    return out;
  }

  private variableRow(v: SequenceVariable): HTMLElement {
    const label = v.label ?? v.id;
    const set = (value: unknown) => void this.run([{ op: "variable", id: v.id, value }], `Variável ${label}`);
    if (v.type === "number") return prow(label, this.scrub(Number(v.default) || 0, (x) => ({ op: "variable", id: v.id, value: x }), `Variável ${label}`, { step: 1, digits: 2 }));
    if (v.type === "boolean") {
      const cb = h("input", { type: "checkbox", checked: !!v.default });
      cb.addEventListener("change", () => set(cb.checked));
      return h("label", { class: "f" }, h("span", {}, label), cb);
    }
    const input = h("input", { type: v.type === "color" ? "color" : "text", value: String(v.default ?? ""), "data-var": v.id });
    input.addEventListener("change", () => set(input.value));
    return h("label", { class: "f" }, h("span", {}, label), input);
  }

  /** The value of a property at the playhead: what GSAP has in the live page, else the base value. */
  private valueOf(e: SequenceElement, p: SequenceProp): number {
    const live = this.live.value(e.selector, p);
    if (live !== null) return live;
    const b = Number(e.base[p]);
    return Number.isFinite(b) ? b : DEFAULTS[p];
  }

  private elementPanel(e: SequenceElement): HTMLElement[] {
    const kindLabel = { visual: "elemento", audio: "áudio", video: "vídeo", composition: "composição aninhada" }[e.kind];
    const head = h(
      "div",
      { class: "insp-head" },
      h("div", { class: "title" }, e.label ?? (e.text ? `“${e.text}”` : e.id), e.variable ? h("span", { class: "var-badge" }, `$${e.variable}`) : null),

      h("div", { class: "sub" }, `${kindLabel} · ${e.selector}${e.src ? ` · ${e.src}` : ""}`),
    );
    const out: HTMLElement[] = [head];
    if (e.readOnly) {
      out.push(section("Somente leitura", h("p", { class: "hint" }, inlineIcon("lock", 12), ` ${e.readOnly}. ${LOCK_TIP}.`)));
      return out;
    }
    const fps = this.fps;
    if (e.timed) {
      const tcell = (label: string, el: HTMLElement) => h("div", { class: "tcell" }, h("label", {}, label), el);
      const { start, end } = this.span(e);
      out.push(
        h(
          "section",
          { class: "tgrid" },
          tcell("Início", this.scrub(start, (v) => ({ op: "timing", element: e.id, start: r3(Math.max(0, v)) }), "Mover elemento", { step: 1 / fps, min: 0, digits: 2, suffix: "s" })),
          tcell("Duração", this.scrub(end - start, (v) => ({ op: "timing", element: e.id, duration: r3(Math.max(1 / fps, v)) }), "Aparar elemento", { step: 1 / fps, min: 1 / fps, digits: 2, suffix: "s" })),
          tcell("Camada", this.scrub(e.track, (v) => ({ op: "track", element: e.id, track: Math.max(0, Math.round(v)) }), "Mudar de camada", { step: 1, min: 0, digits: 0 })),
        ),
      );
    }
    if (e.kind !== "audio") {
      const prop = (p: SequenceProp, o: ScrubOptions = {}) =>
        this.liveScrub(this.valueOf(e, p), (v) => ({ op: "props", element: e.id, time: r3(this.time), values: { [p]: r3(v) } }), PROP_LABEL[p], { tip: PROP_LABEL[p], ...o });
      const hasSize = e.base.width !== undefined || e.base.height !== undefined || e.tweens.some((t) => t.props.includes("width") || t.props.includes("height"));
      out.push(
        section(
          [
            "Movimento",
            "Valores no instante do cursor da sequência. Arraste os números para os lados (Shift: 10×) ou clique para digitar. Numa propriedade animada a mudança vira keyframe no cursor; sem animação, muda o valor base do elemento. O relógio cria o primeiro keyframe; o losango põe ou tira o keyframe do cursor.",
          ],
          this.animated(e, ["x", "y"], prow("Posição", prop("x", { suffix: "X" }), prop("y", { suffix: "Y" }))),
          this.animated(e, ["scale"], prow("Zoom", prop("scale", { scale: 100, min: 1, max: 5000, suffix: "%" }))),
          this.animated(e, ["rotation"], prow("Rotação", prop("rotation", { min: -3600, max: 3600, suffix: "°" }))),
          this.animated(e, ["opacity"], prow("Opacidade", prop("opacity", { scale: 100, min: 0, max: 100, suffix: "%" }))),
          hasSize ? this.animated(e, ["width", "height"], prow("Tamanho", prop("width", { min: 0, suffix: "L" }), prop("height", { min: 0, suffix: "A" }))) : null,
        ),
      );
      if (e.timed) {
        const dis = (edge: "in" | "out") =>
          this.scrub(e.dissolve[edge]?.duration ?? 0, (v) => ({ op: "dissolve", element: e.id, edge, duration: v > 1e-3 ? r3(v) : null }), edge === "in" ? "Dissolve de entrada" : "Dissolve de saída", {
            step: 1 / fps,
            min: 0,
            digits: 2,
            suffix: "s",
            tip: "0 tira o dissolve",
          });
        out.push(section(["Dissolve", "Aparecer e sumir com a opacidade, no início e no fim do elemento (0 tira)."], prow("Entrada", dis("in")), prow("Saída", dis("out"))));
      }
    }
    if (e.kind === "audio" || e.kind === "video") {
      const media = (field: "volume" | "fadeIn" | "fadeOut" | "mediaStart", label: string, o: ScrubOptions) =>
        this.scrub((e[field] as number | undefined) ?? (field === "volume" ? 1 : 0), (v) => ({ op: "media", element: e.id, [field]: r3(Math.max(0, v)) }), label, o);
      out.push(
        section(
          ["Som", "Volume, fades e de onde a mídia começa (data-volume, data-fade-in/out, data-media-start)."],
          prow("Volume", media("volume", "Volume", { scale: 100, min: 0, max: 200, suffix: "%" })),
          prow("Fade in", media("fadeIn", "Fade in", { step: 0.05, min: 0, digits: 2, suffix: "s" })),
          prow("Fade out", media("fadeOut", "Fade out", { step: 0.05, min: 0, digits: 2, suffix: "s" })),
          prow("Início na mídia", media("mediaStart", "Início na mídia", { step: 1 / fps, min: 0, digits: 2, suffix: "s" })),
        ),
      );
    }
    if (e.text !== undefined || e.variable) out.push(this.textSection(e));
    const ro = e.tweens.filter((t) => !t.editable);
    if (ro.length || e.cssAnimations.length)
      out.push(
        section(
          "Somente leitura",
          ...ro.map((t) => h("p", { class: "hint" }, inlineIcon("lock", 11), ` ${t.method} ${t.props.join(", ")}: ${t.reason ?? ""}`)),
          ...e.cssAnimations.map((s) => h("p", { class: "hint" }, inlineIcon("lock", 11), ` animação CSS (${s})`)),
          h("p", { class: "hint" }, `${LOCK_TIP}.`),
        ),
      );
    return out;
  }

  /**
   * The text of an element. Typing `$nome` turns it into the variable "nome"
   * (each clip of the project can then give its own text, in the main
   * inspector); a variable's text is its default value.
   */
  private textSection(e: SequenceElement): HTMLElement {
    const m = this.model!;
    const decl = e.variable ? m.variables.find((v) => v.id === e.variable) : undefined;
    const shown = decl && decl.default !== undefined ? String(decl.default) : (e.text ?? "");
    const ta = h("textarea", { rows: 2, "data-focus": "seqtext", placeholder: "Digite $nome para virar variável" });
    ta.value = shown;
    ta.addEventListener("change", () => {
      const v = ta.value;
      if (v === shown) return;
      const name = v.match(VAR_TYPED)?.[1];
      if (name) {
        if (name !== e.variable) void this.run([{ op: "bind-variable", element: e.id, id: name }], `Variável $${name}`);
        else ta.value = shown;
        return;
      }
      if (e.variable) {
        // The default of the variable and the fallback text in the element stay the same.
        const ops: SequenceOp[] = decl ? [{ op: "variable", id: e.variable, value: v }] : [];
        if (e.text !== undefined) ops.push({ op: "text", element: e.id, text: v });
        void this.run(ops, `Variável $${e.variable}`);
      } else void this.run([{ op: "text", element: e.id, text: v }], "Texto");
    });
    const actions = h("div", { class: "seq-var-actions" });
    if (e.variable) {
      actions.append(
        h("button", { class: "btn sm", "data-act": "unbind-var", onclick: () => void this.run([{ op: "unbind-variable", element: e.id }], "Remover variável") }, "Remover variável"),
      );
    } else {
      actions.append(
        h(
          "button",
          { class: "btn sm", "data-act": "bind-var", "data-tip": "Cada clipe desta animação no projeto poderá ter o seu próprio texto aqui", onclick: () => {
            const id = uniqueVarId(e.label ?? e.text ?? e.id, m.variables.map((x) => x.id));
            void this.run([{ op: "bind-variable", element: e.id, id }], `Variável $${id}`);
          } },
          "Tornar variável",
        ),
      );
    }
    const title: string | [string, string] = e.variable
      ? [`Texto · variável $${e.variable}`, "O texto aqui é o valor padrão. Na timeline do projeto, selecione um clipe desta animação para trocar o texto só nele (inspetor, Textos / Variáveis)."]
      : ["Texto", "Digite $nome (ou use Tornar variável) para que cada clipe desta animação no projeto possa ter o seu próprio texto."];
    return section(title, ta, actions);
  }

  /** Stopwatch and ◆ for a property row (the same buttons as the project inspector). */
  private animated(e: SequenceElement, props: SequenceProp[], row: HTMLElement): HTMLElement {
    const tweens = e.tweens.filter((t) => !t.dissolve && t.props.some((p) => (props as string[]).includes(p)));
    const on = tweens.length > 0;
    const editable = tweens.every((t) => t.editable);
    const half = 0.5 / this.fps;
    const times = [...new Set(tweens.flatMap((t) => t.keyframes.map((k) => k.time)))].sort((a, b) => a - b);
    const here = times.find((t) => Math.abs(t - this.time) <= half);
    const prev = [...times].reverse().find((t) => t < this.time - half);
    const next = times.find((t) => t > this.time + half);
    const values = () => Object.fromEntries(props.map((p) => [p, r3(this.valueOf(e, p))]));
    const btn = (name: string, tip: string, fn: () => void, cls = "", disabled = false, key?: string) =>
      iconButton(name, tip, (ev) => (ev.preventDefault(), fn()), { cls: `sm kf ${cls}`, disabled, key });
    row.classList.add("anim");
    if (on) row.classList.add("animated");
    row.dataset.prop = props.join("");
    row.append(
      h(
        "span",
        { class: "kfs" },
        btn(
          "stopwatch",
          on ? "Propriedade animada (para tirar a animação, remova os keyframes com o losango)" : "Animar esta propriedade (cria um keyframe no cursor)",
          () => !on && void this.run([{ op: "keyframe", element: e.id, time: r3(this.time), values: values() }], "Animar"),
          on ? "on watch" : "watch",
          on,
        ),
        on ? btn("keyPrev", "Keyframe anterior", () => (this.stopPlayback(), this.seek(prev!)), "flat", prev === undefined, "[") : null,
        on
          ? btn(
              "keyframe",
              !editable ? `Somente leitura. ${LOCK_TIP}.` : here !== undefined ? "Remover o keyframe do cursor" : "Adicionar keyframe no cursor",
              () =>
                void this.run(
                  [here !== undefined ? { op: "remove-keyframe", element: e.id, time: here, props } : { op: "keyframe", element: e.id, time: r3(this.time), values: values() }],
                  here !== undefined ? "Remover keyframe" : "Adicionar keyframe",
                ),
              here !== undefined ? "on dia" : "flat dia",
              !editable,
            )
          : null,
        on ? btn("keyNext", "Próximo keyframe", () => (this.stopPlayback(), this.seek(next!)), "flat", next === undefined, "]") : null,
      ),
    );
    return row;
  }
}
