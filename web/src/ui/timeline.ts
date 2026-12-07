/**
 * Editable timeline (NLE style).
 *
 * Rows, top to bottom: ruler, subtitles, tracks (the LAST track in
 * project.tracks is drawn on top in the video, so it is the first row here).
 *
 * Mouse:
 *  - drag a clip body: move in time and between tracks
 *  - drag a clip edge: trim (left edge keeps the content under the right edge)
 *  - click/drag the ruler or an empty lane: seek (scrub)
 *  - drop an asset from the library: new clip at that time/track
 *  - Ctrl+wheel: zoom around the pointer
 * Snapping (magnet) to 0, playhead, clip and subtitle edges; Alt disables it while dragging.
 */
import {
  addClip, addSubtitle, addTrack, deleteClip, deleteSubtitle, duplicateClip, lengthOf, moveClip, moveSubtitle,
  moveTrack, removeTrack, snapPoints, snapTo, splitClip, trimEnd, trimStart, updateSubtitle, updateTrack,
} from "../../../src/core/edit.js";
import type { Project } from "../../../src/schema/project.js";
import type { EditorStore } from "../state/store.js";

export interface TimelineEnv {
  time(): number;
  seek(t: number): void;
  /** Open the subtitle text editor (double click on a subtitle). */
  editSubtitle(index: number): void;
}

const HEAD_W = 168;
const EDGE_PX = 7;
const SNAP_PX = 8;
const TAIL_S = 10; // empty space after the end, so clips can be dragged further

type Drag =
  | { kind: "clip"; id: string; mode: "move" | "start" | "end"; base: Project; x0: number; t0: number; start0: number; len: number }
  | { kind: "sub"; index: number; mode: "move" | "start" | "end"; base: Project; x0: number; t0: number; start0: number; end0: number }
  | { kind: "scrub" };

export class TimelineView {
  private root = div("tl");
  private toolbar = div("tl-toolbar");
  private heads = div("tl-heads");
  private scroll = div("tl-scroll");
  private content = div("tl-content");
  private playhead = div("tl-playhead");
  private guide = div("tl-guide");
  private pps = 0; // pixels per second; 0 = fit on next render
  private magnet = true;
  private drag: Drag | null = null;

  constructor(host: HTMLElement, private readonly store: EditorStore, private readonly env: TimelineEnv) {
    const body = div("tl-body");
    this.scroll.appendChild(this.content);
    body.append(this.heads, this.scroll);
    this.root.append(this.toolbar, body);
    host.appendChild(this.root);
    this.buildToolbar();

    this.content.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    this.content.addEventListener("pointermove", (e) => this.onPointerMove(e));
    this.content.addEventListener("pointerup", () => this.onPointerUp());
    this.content.addEventListener("pointercancel", () => this.onPointerUp());
    this.content.addEventListener("dblclick", (e) => {
      const sub = (e.target as HTMLElement).closest<HTMLElement>("[data-sub]");
      if (sub) this.env.editSubtitle(Number(sub.dataset.sub));
    });
    this.scroll.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    this.scroll.addEventListener("scroll", () => (this.heads.scrollTop = this.scroll.scrollTop));
    this.content.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types.includes("application/x-chris-asset")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    });
    this.content.addEventListener("drop", (e) => this.onDrop(e));
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.drag && this.drag.kind !== "scrub") {
        this.drag = null;
        this.store.cancel();
      }
    });
    new ResizeObserver(() => this.render()).observe(this.scroll);
  }

  // ------------------------------------------------------------ public

  render(): void {
    const p = this.store.project;
    if (!p) return;
    const duration = this.duration();
    if (this.pps <= 0) this.fit();
    const width = (duration + TAIL_S) * this.pps;
    this.content.style.width = `${Math.max(width, this.scroll.clientWidth)}px`;
    this.content.replaceChildren(this.ruler(duration), this.subtitleLane(p), ...this.trackLanes(p), this.dropLane(), this.playhead, this.guide);
    this.heads.replaceChildren(...this.headRows(p));
    this.setTime(this.env.time());
    this.updateToolbar();
  }

  setTime(t: number, follow = false): void {
    const x = t * this.pps;
    this.playhead.style.left = `${x}px`;
    if (follow) {
      const { scrollLeft, clientWidth } = this.scroll;
      if (x > scrollLeft + clientWidth - 40 || x < scrollLeft) this.scroll.scrollLeft = Math.max(0, x - 80);
    }
  }

  fit(): void {
    const w = Math.max(200, this.scroll.clientWidth - 24);
    this.pps = w / Math.max(1, this.duration());
  }

  zoom(factor: number, anchorX?: number): void {
    const anchor = anchorX ?? this.scroll.clientWidth / 2;
    const tAtAnchor = (this.scroll.scrollLeft + anchor) / this.pps;
    this.pps = Math.min(2000, Math.max(2, this.pps * factor));
    this.render();
    this.scroll.scrollLeft = tAtAnchor * this.pps - anchor;
  }

  /** Split / delete / duplicate the selection (also used by keyboard shortcuts). */
  splitSelected(): void {
    const s = this.store.selection;
    if (s?.kind !== "clip") return;
    const { project, newId } = splitClip(this.store.project, this.store.media, s.id, this.env.time());
    if (newId && this.store.apply(project)) this.store.select({ kind: "clip", id: newId });
  }

  deleteSelected(): void {
    const s = this.store.selection;
    if (s?.kind === "clip") this.store.apply(deleteClip(this.store.project, s.id));
    else if (s?.kind === "subtitle") this.store.apply(deleteSubtitle(this.store.project, s.index));
    this.store.select(null);
  }

  duplicateSelected(): void {
    const s = this.store.selection;
    if (s?.kind !== "clip") return;
    const { project, newId } = duplicateClip(this.store.project, this.store.media, s.id);
    if (this.store.apply(project)) this.store.select({ kind: "clip", id: newId });
  }

  toggleMagnet(): void {
    this.magnet = !this.magnet;
    this.updateToolbar();
  }

  // ------------------------------------------------------------ rendering

  private duration(): number {
    const p = this.store.project;
    let end = p.duration ?? 0;
    for (const c of p.clips) {
      try {
        end = Math.max(end, c.start + lengthOf(c, this.store.media, p.assets));
      } catch {
        /* asset without media info yet */
      }
    }
    for (const s of p.subtitles.items) end = Math.max(end, s.end);
    return Math.max(end, 1);
  }

  private buildToolbar(): void {
    const btn = (label: string, title: string, fn: () => void, cls = "") => {
      const b = document.createElement("button");
      b.className = `tb ${cls}`;
      b.innerHTML = label;
      b.title = title;
      b.onclick = fn;
      return b;
    };
    this.toolbar.append(
      btn("✂ Cortar", "Cortar o clipe selecionado no cursor (S)", () => this.splitSelected(), "needs-clip"),
      btn("⧉ Duplicar", "Duplicar o clipe selecionado (Ctrl+D)", () => this.duplicateSelected(), "needs-clip"),
      btn("🗑 Excluir", "Excluir a seleção (Delete)", () => this.deleteSelected(), "needs-sel"),
      sep(),
      btn("🧲 Ímã", "Encaixe magnético nas bordas e no cursor (N). Segure Alt para soltar.", () => this.toggleMagnet(), "magnet"),
      sep(),
      btn("+ Trilha", "Nova trilha por cima das outras", () => {
        this.store.apply(addTrack(this.store.project).project);
      }),
      btn("+ Legenda", "Nova legenda no cursor", () => {
        const { project, index } = addSubtitle(this.store.project, this.env.time());
        if (this.store.apply(project)) {
          this.store.select({ kind: "subtitle", index });
          this.env.editSubtitle(index);
        }
      }),
      div("tb-spacer"),
      btn("−", "Diminuir zoom (Ctrl+roda)", () => this.zoom(1 / 1.5)),
      btn("Ajustar", "Mostrar o projeto inteiro", () => {
        this.pps = 0;
        this.render();
      }),
      btn("+", "Aumentar zoom (Ctrl+roda)", () => this.zoom(1.5)),
    );
  }

  private updateToolbar(): void {
    const s = this.store.selection;
    for (const b of this.toolbar.querySelectorAll<HTMLButtonElement>(".needs-clip")) b.disabled = s?.kind !== "clip";
    for (const b of this.toolbar.querySelectorAll<HTMLButtonElement>(".needs-sel")) b.disabled = !s || s.kind === "subtitles";
    this.toolbar.querySelector(".magnet")?.classList.toggle("on", this.magnet);
  }

  private ruler(duration: number): HTMLElement {
    const r = div("tl-ruler");
    const minPx = 70;
    const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * this.pps >= minPx) ?? 600;
    for (let t = 0; t <= duration + TAIL_S; t += step) {
      const tick = div("tl-tick");
      tick.style.left = `${t * this.pps}px`;
      tick.textContent = fmtRuler(t, step);
      r.appendChild(tick);
    }
    const end = div("tl-end");
    end.style.left = `${duration * this.pps}px`;
    end.title = "Fim do vídeo";
    r.appendChild(end);
    return r;
  }

  private subtitleLane(p: Project): HTMLElement {
    const lane = div("tl-lane tl-lane-subs");
    lane.dataset.lane = "subs";
    const sel = this.store.selection;
    p.subtitles.items.forEach((s, i) => {
      const b = div(`tl-clip tl-sub${sel?.kind === "subtitle" && sel.index === i ? " sel" : ""}${p.subtitles.hidden ? " off" : ""}`);
      b.dataset.sub = String(i);
      place(b, s.start, s.end, this.pps);
      b.title = `${s.text}\n${fmtRuler(s.start, 0.1)} → ${fmtRuler(s.end, 0.1)}\nDuplo clique para editar o texto`;
      b.append(div("tl-edge l"), text(s.text.replace(/\n/g, " ")), div("tl-edge r"));
      lane.appendChild(b);
    });
    return lane;
  }

  private trackLanes(p: Project): HTMLElement[] {
    const sel = this.store.selection;
    const out: HTMLElement[] = [];
    for (let i = p.tracks.length - 1; i >= 0; i--) {
      const track = p.tracks[i];
      const lane = div(`tl-lane${track.locked ? " locked" : ""}${track.hidden ? " off" : ""}`);
      lane.dataset.lane = track.id;
      for (const c of p.clips.filter((c) => c.track === track.id)) {
        const asset = p.assets.find((a) => a.id === c.asset);
        const kind = this.store.media[c.asset]?.kind ?? asset?.type ?? "video";
        let len = 0;
        try {
          len = lengthOf(c, this.store.media, p.assets);
        } catch {
          len = 1;
        }
        const b = div(
          `tl-clip tl-${kind}${c.chromaKey?.enabled ? " tl-chroma" : ""}${sel?.kind === "clip" && sel.id === c.id ? " sel" : ""}${!this.store.media[c.asset] ? " missing" : ""}`,
        );
        b.dataset.clip = c.id;
        place(b, c.start, c.start + len, this.pps);
        b.title = `${c.name ?? asset?.name ?? c.asset}  (${c.id})\n${fmtRuler(c.start, 0.1)} → ${fmtRuler(c.start + len, 0.1)}${c.chromaKey?.enabled ? "\nchroma key" : ""}`;
        b.append(div("tl-edge l"), text(c.name ?? asset?.name ?? c.asset), div("tl-edge r"));
        lane.appendChild(b);
      }
      out.push(lane);
    }
    return out;
  }

  private dropLane(): HTMLElement {
    const d = div("tl-lane tl-drop");
    d.dataset.lane = "new";
    d.textContent = "Solte um arquivo aqui para criar uma trilha nova";
    return d;
  }

  private headRows(p: Project): HTMLElement[] {
    const rows: HTMLElement[] = [div("tl-head tl-head-ruler")];
    const subs = div("tl-head");
    const subsName = text("Legendas");
    subsName.className = "name";
    subs.append(
      subsName,
      iconBtn(p.subtitles.hidden ? "◌" : "◉", p.subtitles.hidden ? "Mostrar legendas" : "Ocultar legendas", () => {
        const next = structuredClone(this.store.project);
        next.subtitles.hidden = !next.subtitles.hidden;
        this.store.apply(next);
      }, p.subtitles.hidden),
    );
    subs.onclick = (e) => {
      if ((e.target as HTMLElement).closest("button")) return;
      this.store.select({ kind: "subtitles" });
    };
    rows.push(subs);

    for (let i = p.tracks.length - 1; i >= 0; i--) {
      const t = p.tracks[i];
      const h = div("tl-head");
      const name = text(t.name ?? t.id);
      name.className = "name";
      name.title = "Duplo clique para renomear";
      name.ondblclick = () => {
        const v = prompt("Nome da trilha", t.name ?? t.id);
        if (v !== null) this.store.apply(updateTrack(this.store.project, t.id, { name: v.trim() || undefined }));
      };
      const n = p.clips.filter((c) => c.track === t.id).length;
      h.append(
        name,
        iconBtn(t.hidden ? "◌" : "◉", t.hidden ? "Mostrar trilha" : "Ocultar trilha", () => this.store.apply(updateTrack(this.store.project, t.id, { hidden: !t.hidden })), t.hidden),
        iconBtn(t.muted ? "🔇" : "🔊", t.muted ? "Ativar som" : "Silenciar trilha", () => this.store.apply(updateTrack(this.store.project, t.id, { muted: !t.muted })), t.muted),
        iconBtn(t.locked ? "🔒" : "🔓", t.locked ? "Destravar" : "Travar (impede mover/aparar)", () => this.store.apply(updateTrack(this.store.project, t.id, { locked: !t.locked })), t.locked),
        iconBtn("▲", "Subir (fica mais por cima)", () => this.store.apply(moveTrack(this.store.project, t.id, 1)), false, i === p.tracks.length - 1),
        iconBtn("▼", "Descer (fica mais por baixo)", () => this.store.apply(moveTrack(this.store.project, t.id, -1)), false, i === 0),
        iconBtn("✕", "Excluir trilha", () => {
          if (n && !confirm(`Excluir a trilha "${t.name ?? t.id}" e seus ${n} clipe(s)?`)) return;
          this.store.apply(removeTrack(this.store.project, t.id));
        }),
      );
      rows.push(h);
    }
    rows.push(div("tl-head tl-head-drop"));
    return rows;
  }

  // ------------------------------------------------------------ interaction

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

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const clipEl = target.closest<HTMLElement>("[data-clip]");
    const subEl = target.closest<HTMLElement>("[data-sub]");
    const p = this.store.project;
    const mode = (el: HTMLElement): "move" | "start" | "end" => {
      const r = el.getBoundingClientRect();
      if (e.clientX - r.left <= EDGE_PX) return "start";
      if (r.right - e.clientX <= EDGE_PX) return "end";
      return "move";
    };

    if (clipEl) {
      // Measure before select(): selecting re-renders the timeline and detaches clipEl.
      const m = mode(clipEl);
      const id = clipEl.dataset.clip!;
      this.store.select({ kind: "clip", id });
      const c = p.clips.find((c) => c.id === id)!;
      if (p.tracks.find((t) => t.id === c.track)?.locked) return;
      this.drag = { kind: "clip", id, mode: m, base: p, x0: e.clientX, t0: this.timeAt(e.clientX), start0: c.start, len: lengthOf(c, this.store.media, p.assets) };
    } else if (subEl) {
      const m = mode(subEl);
      const index = Number(subEl.dataset.sub);
      this.store.select({ kind: "subtitle", index });
      const s = p.subtitles.items[index];
      this.drag = { kind: "sub", index, mode: m, base: p, x0: e.clientX, t0: this.timeAt(e.clientX), start0: s.start, end0: s.end };
    } else {
      if (!target.closest(".tl-ruler")) this.store.select(null);
      this.drag = { kind: "scrub" };
      this.env.seek(this.timeAt(e.clientX));
    }
    this.content.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  private onPointerMove(e: PointerEvent): void {
    const d = this.drag;
    // Cursor feedback on edges.
    if (!d) {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-clip],[data-sub]");
      if (el) {
        const r = el.getBoundingClientRect();
        this.content.style.cursor = e.clientX - r.left <= EDGE_PX || r.right - e.clientX <= EDGE_PX ? "ew-resize" : "grab";
      } else this.content.style.cursor = "";
      return;
    }
    if (d.kind === "scrub") {
      this.env.seek(this.timeAt(e.clientX));
      return;
    }
    if (Math.abs(e.clientX - d.x0) < 3 && d.mode === "move" && d.kind === "clip" && this.laneAt(e.clientY) === null) return;

    const t = this.timeAt(e.clientX);
    const useSnap = this.magnet && !e.altKey;
    const tol = SNAP_PX / this.pps;
    const pts = useSnap
      ? snapPoints(d.base, this.store.media, {
          playhead: this.env.time(),
          ignoreClip: d.kind === "clip" ? d.id : undefined,
          ignoreSubtitle: d.kind === "sub" ? d.index : undefined,
        })
      : [];
    let guide: number | null = null;

    if (d.kind === "clip") {
      let next: Project;
      if (d.mode === "move") {
        let start = d.start0 + (t - d.t0);
        if (useSnap) {
          const a = snapTo(start, pts, tol);
          const b = snapTo(start + d.len, pts, tol);
          if (a.snapped !== null && (b.snapped === null || Math.abs(a.t - start) <= Math.abs(b.t - (start + d.len)))) {
            start = a.t;
            guide = a.t;
          } else if (b.snapped !== null) {
            start = b.t - d.len;
            guide = b.t;
          }
        }
        // Moving onto another (unlocked) track row changes the clip's track.
        const lane = this.laneAt(e.clientY);
        const track = lane && d.base.tracks.some((tr) => tr.id === lane && !tr.locked) ? lane : undefined;
        next = moveClip(d.base, d.id, start, track);
      } else {
        const s = useSnap ? snapTo(t, pts, tol) : { t, snapped: null };
        guide = s.snapped;
        next = d.mode === "start" ? trimStart(d.base, this.store.media, d.id, s.t) : trimEnd(d.base, this.store.media, d.id, s.t);
      }
      this.store.transient(next);
    } else {
      let next: Project;
      if (d.mode === "move") {
        let start = d.start0 + (t - d.t0);
        const len = d.end0 - d.start0;
        if (useSnap) {
          const a = snapTo(start, pts, tol);
          const b = snapTo(start + len, pts, tol);
          if (a.snapped !== null) (start = a.t), (guide = a.t);
          else if (b.snapped !== null) (start = b.t - len), (guide = b.t);
        }
        next = moveSubtitle(d.base, d.index, start);
      } else {
        const s = useSnap ? snapTo(t, pts, tol) : { t, snapped: null };
        guide = s.snapped;
        next = updateSubtitle(d.base, d.index, d.mode === "start" ? { start: Math.min(s.t, d.end0 - 0.04) } : { end: Math.max(s.t, d.start0 + 0.04) });
      }
      this.store.transient(next);
    }
    this.showGuide(guide);
  }

  private onPointerUp(): void {
    const d = this.drag;
    this.drag = null;
    this.showGuide(null);
    if (d && d.kind !== "scrub") this.store.commit();
  }

  private showGuide(t: number | null): void {
    this.guide.style.display = t === null ? "none" : "block";
    if (t !== null) this.guide.style.left = `${t * this.pps}px`;
  }

  private onWheel(e: WheelEvent): void {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const r = this.scroll.getBoundingClientRect();
    this.zoom(e.deltaY < 0 ? 1.25 : 1 / 1.25, e.clientX - r.left);
  }

  private onDrop(e: DragEvent): void {
    const assetId = e.dataTransfer?.getData("application/x-chris-asset");
    if (!assetId) return;
    e.preventDefault();
    let p = this.store.project;
    let lane = this.laneAt(e.clientY);
    if (!lane || lane === "subs" || lane === "new") {
      const r = addTrack(p);
      p = r.project;
      lane = r.trackId;
    }
    const kind = this.store.media[assetId]?.kind;
    if (kind === "audio" && !lane) return;
    const snapped = this.magnet ? snapTo(this.timeAt(e.clientX), snapPoints(p, this.store.media, { playhead: this.env.time() }), SNAP_PX / this.pps).t : this.timeAt(e.clientX);
    const { project, clipId } = addClip(p, this.store.media, { assetId, trackId: lane, start: snapped });
    if (this.store.apply(project)) this.store.select({ kind: "clip", id: clipId });
  }
}

// ------------------------------------------------------------ helpers

function div(cls: string): HTMLDivElement {
  const d = document.createElement("div");
  d.className = cls;
  return d;
}
function text(s: string): HTMLSpanElement {
  const t = document.createElement("span");
  t.className = "label";
  t.textContent = s;
  return t;
}
function sep(): HTMLElement {
  return div("tb-sep");
}
function iconBtn(label: string, title: string, fn: () => void, active = false, disabled = false): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = `hb${active ? " on" : ""}`;
  b.textContent = label;
  b.title = title;
  b.disabled = disabled;
  b.onclick = (e) => {
    e.stopPropagation();
    fn();
  };
  return b;
}
function place(b: HTMLElement, start: number, end: number, pps: number): void {
  b.style.left = `${start * pps}px`;
  b.style.width = `${Math.max(4, (end - start) * pps)}px`;
}
function fmtRuler(t: number, step: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const sec = step < 1 ? s.toFixed(1) : String(Math.round(s));
  return `${m}:${sec.padStart(step < 1 ? 4 : 2, "0")}`;
}

export function fmtTime(t: number, fps: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const f = Math.floor((t - Math.floor(t)) * fps + 1e-6);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
}

export { HEAD_W };
