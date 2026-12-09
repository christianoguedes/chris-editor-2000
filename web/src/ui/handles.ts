/**
 * Direct manipulation on the preview:
 *  - click a clip on screen to select it (topmost visible clip under the pointer)
 *  - drag to move (snaps to the frame center; Shift locks the axis)
 *  - drag a corner to zoom (uniform), drag the top knob to rotate (Shift: 15° steps)
 *  - drag a subtitle to move ALL subtitles (or just this one if it has its own position)
 *  - double click a subtitle to edit its text in place
 *  - eyedropper mode: the next click picks the source color of the selected clip
 */
import { transformAt } from "../../../src/core/animation.js";
import { setPropAt, updateSubtitle } from "../../../src/core/edit.js";
import type { Animatable, Project } from "../../../src/schema/project.js";
import type { PreviewEngine } from "../engine/engine.js";
import type { EditorStore } from "../state/store.js";

const SNAP_SCREEN_PX = 8;

type Drag =
  | { kind: "move"; id: string; base: Project; px0: number; py0: number; x0: number; y0: number }
  | { kind: "scale"; id: string; base: Project; cx: number; cy: number; d0: number; s0: number }
  | { kind: "rotate"; id: string; base: Project; cx: number; cy: number; a0: number; r0: number }
  | { kind: "sub"; index: number; base: Project; px0: number; py0: number; x0: number; y0: number; own: boolean };

export class PreviewHandles {
  private layer = document.createElement("div");
  private box = document.createElement("div");
  private subBox = document.createElement("div");
  private guideV = document.createElement("div");
  private guideH = document.createElement("div");
  private drag: Drag | null = null;
  private picking: ((hex: string) => void) | null = null;
  private editor: HTMLTextAreaElement | null = null;

  constructor(
    private readonly overlay: HTMLElement,
    private readonly engine: PreviewEngine,
    private readonly store: EditorStore,
  ) {
    this.layer.className = "handles";
    this.box.className = "sel-box";
    this.box.innerHTML = `<i data-h="scale" class="h tl"></i><i data-h="scale" class="h tr"></i><i data-h="scale" class="h bl"></i><i data-h="scale" class="h br"></i><i data-h="rotate" class="h rot"></i>`;
    this.subBox.className = "sub-box";
    this.guideV.className = "guide v";
    this.guideH.className = "guide h";
    this.layer.append(this.box, this.subBox, this.guideV, this.guideH);
    overlay.appendChild(this.layer);

    this.layer.addEventListener("pointerdown", (e) => this.down(e));
    this.layer.addEventListener("pointermove", (e) => this.move(e));
    this.layer.addEventListener("pointerup", () => this.up());
    this.layer.addEventListener("pointercancel", () => this.up());
    this.layer.addEventListener("dblclick", (e) => {
      const i = this.subtitleAt(e.clientX, e.clientY);
      if (i !== null) this.editSubtitleInline(i);
    });
    const loop = () => {
      this.draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** Eyedropper: the next click on the preview reports the color under it (selected clip's source). */
  pickColor(cb: (hex: string) => void): void {
    this.picking = cb;
    this.layer.classList.add("picking");
  }

  cancelPick(): void {
    this.picking = null;
    this.layer.classList.remove("picking");
  }

  // ------------------------------------------------------------ geometry

  private toFrame(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.overlay.getBoundingClientRect();
    const k = this.engine.displayScale;
    return { x: (clientX - r.left) / k, y: (clientY - r.top) / k };
  }

  /** Point (frame px) in clip-local normalized coords, or null if outside. */
  private local(id: string, fx: number, fy: number): { u: number; v: number } | null {
    const hit = this.engine.clipsAtNow().find((c) => c.clip.clip.id === id);
    if (!hit) return null;
    const p = hit.placement;
    const a = (-p.rotation * Math.PI) / 180;
    const dx = fx - p.cx;
    const dy = fy - p.cy;
    const lx = dx * Math.cos(a) - dy * Math.sin(a);
    const ly = dx * Math.sin(a) + dy * Math.cos(a);
    if (Math.abs(lx) > p.width / 2 || Math.abs(ly) > p.height / 2) return null;
    return { u: lx / p.width + 0.5, v: ly / p.height + 0.5 };
  }

  private clipAt(fx: number, fy: number): string | null {
    for (const c of this.engine.clipsAtNow()) {
      const track = this.store.project.tracks.find((t) => t.id === c.clip.clip.track);
      if (track?.locked) continue;
      if (this.local(c.clip.clip.id, fx, fy)) return c.clip.clip.id;
    }
    return null;
  }

  private subtitleAt(clientX: number, clientY: number): number | null {
    for (const n of this.overlay.querySelectorAll<HTMLElement>(".subtitle")) {
      if (n.style.visibility === "hidden") continue;
      const r = n.getBoundingClientRect();
      if (clientX >= r.left - 4 && clientX <= r.right + 4 && clientY >= r.top - 4 && clientY <= r.bottom + 4) return Number(n.dataset.index);
    }
    return null;
  }

  // ------------------------------------------------------------ pointer

  private down(e: PointerEvent): void {
    if (e.button !== 0 || this.editor) return;
    const f = this.toFrame(e.clientX, e.clientY);
    const sel = this.store.selection;
    const p = this.store.project;

    if (this.picking) {
      const id = sel?.kind === "clip" ? sel.id : this.clipAt(f.x, f.y);
      const uv = id ? this.local(id, f.x, f.y) : null;
      const hex = id && uv ? this.engine.sampleSource(id, uv.u, uv.v) : null;
      const cb = this.picking;
      this.cancelPick();
      if (hex) cb(hex);
      return;
    }

    const handle = (e.target as HTMLElement).dataset.h;
    if (handle && sel?.kind === "clip") {
      const hit = this.engine.clipsAtNow().find((c) => c.clip.clip.id === sel.id);
      if (hit) {
        const { cx, cy } = hit.placement;
        const t = transformAt(hit.clip.clip, this.engine.time - hit.clip.clip.start);
        this.drag =
          handle === "scale"
            ? { kind: "scale", id: sel.id, base: p, cx, cy, d0: Math.hypot(f.x - cx, f.y - cy), s0: t.scale }
            : { kind: "rotate", id: sel.id, base: p, cx, cy, a0: Math.atan2(f.y - cy, f.x - cx), r0: t.rotation };
      }
    } else {
      const si = this.subtitleAt(e.clientX, e.clientY);
      if (si !== null) {
        this.store.select({ kind: "subtitle", index: si });
        const it = p.subtitles.items[si];
        const st = p.subtitles.style;
        const own = it.x !== undefined || it.y !== undefined;
        const W = this.frameW();
        const H = this.frameH();
        this.drag = {
          kind: "sub", index: si, base: p, px0: f.x, py0: f.y, own,
          x0: (own ? it.x : undefined) ?? st.x ?? W / 2,
          y0: (own ? it.y : undefined) ?? st.y ?? H * 0.8,
        };
      } else {
        // Prefer the selected clip when the pointer is inside it, else the topmost one.
        const id = sel?.kind === "clip" && this.local(sel.id, f.x, f.y) ? sel.id : this.clipAt(f.x, f.y);
        if (!id) {
          this.store.select(null);
          return;
        }
        this.store.select({ kind: "clip", id });
        const c = p.clips.find((c) => c.id === id)!;
        const t = transformAt(c, this.engine.time - c.start);
        this.drag = { kind: "move", id, base: p, px0: f.x, py0: f.y, x0: t.x ?? this.frameW() / 2, y0: t.y ?? this.frameH() / 2 };
      }
    }
    this.layer.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  private move(e: PointerEvent): void {
    const d = this.drag;
    if (!d) {
      this.layer.style.cursor = this.picking ? "crosshair" : "";
      return;
    }
    const f = this.toFrame(e.clientX, e.clientY);
    const snap = SNAP_SCREEN_PX / this.engine.displayScale;
    const W = this.frameW();
    const H = this.frameH();
    let gv = false;
    let gh = false;

    if (d.kind === "move" || d.kind === "sub") {
      let dx = f.x - d.px0;
      let dy = f.y - d.py0;
      if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
      let x = d.x0 + dx;
      let y = d.y0 + dy;
      if (!e.altKey && Math.abs(x - W / 2) < snap) (x = W / 2), (gv = true);
      if (d.kind === "move" && !e.altKey && Math.abs(y - H / 2) < snap) (y = H / 2), (gh = true);
      x = Math.round(x);
      y = Math.round(y);
      if (d.kind === "move") {
        this.store.transient(this.setAt(this.setAt(d.base, d.id, "x", x), d.id, "y", y));
      } else if (d.own) {
        this.store.transient(updateSubtitle(d.base, d.index, { x, y }));
      } else {
        const next = structuredClone(d.base);
        next.subtitles.style.x = x;
        next.subtitles.style.y = y;
        this.store.transient(next);
      }
    } else if (d.kind === "scale") {
      const dist = Math.hypot(f.x - d.cx, f.y - d.cy);
      const scale = Math.max(0.02, Math.round(d.s0 * (dist / Math.max(1, d.d0)) * 1000) / 1000);
      this.store.transient(this.setAt(d.base, d.id, "scale", scale));
    } else {
      let rot = d.r0 + ((Math.atan2(f.y - d.cy, f.x - d.cx) - d.a0) * 180) / Math.PI;
      rot = ((rot + 540) % 360) - 180;
      rot = e.shiftKey ? Math.round(rot / 15) * 15 : Math.round(rot * 10) / 10;
      this.store.transient(this.setAt(d.base, d.id, "rotation", rot));
    }
    this.guideV.style.display = gv ? "block" : "none";
    this.guideH.style.display = gh ? "block" : "none";
  }

  /** Sets a property at the playhead: a keyframe when the property is animated, else the static value. */
  private setAt(p: Project, id: string, prop: Animatable, v: number): Project {
    const c = p.clips.find((c) => c.id === id)!;
    return setPropAt(p, id, prop, this.engine.time - c.start, v);
  }

  private up(): void {
    if (!this.drag) return;
    this.drag = null;
    this.guideV.style.display = this.guideH.style.display = "none";
    this.store.commit();
  }

  private frameW(): number {
    return this.engine.timeline?.width ?? 1080;
  }
  private frameH(): number {
    return this.engine.timeline?.height ?? 1920;
  }

  // ------------------------------------------------------------ drawing

  private draw(): void {
    const sel = this.store.selection;
    const k = this.engine.displayScale;
    const hit = sel?.kind === "clip" ? this.engine.clipsAtNow().find((c) => c.clip.clip.id === sel.id) : undefined;
    if (hit) {
      const p = hit.placement;
      Object.assign(this.box.style, {
        display: "block",
        left: `${p.cx * k}px`,
        top: `${p.cy * k}px`,
        width: `${p.width * k}px`,
        height: `${p.height * k}px`,
        transform: `translate(-50%, -50%) rotate(${p.rotation}deg)`,
      });
    } else this.box.style.display = "none";

    const subNode = sel?.kind === "subtitle" ? this.overlay.querySelector<HTMLElement>(`.subtitle[data-index="${sel.index}"]`) : null;
    if (subNode && !this.editor) {
      const o = this.overlay.getBoundingClientRect();
      const r = subNode.getBoundingClientRect();
      Object.assign(this.subBox.style, { display: "block", left: `${r.left - o.left - 4}px`, top: `${r.top - o.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
    } else this.subBox.style.display = "none";
  }

  // ------------------------------------------------------------ inline text edit

  editSubtitleInline(index: number): void {
    const node = this.overlay.querySelector<HTMLElement>(`.subtitle[data-index="${index}"]`);
    const it = this.store.project.subtitles.items[index];
    if (!node || !it) return;
    this.store.select({ kind: "subtitle", index });
    this.engine.pause();
    const o = this.overlay.getBoundingClientRect();
    const r = node.getBoundingClientRect();
    const ta = document.createElement("textarea");
    ta.className = "inline-edit";
    ta.value = it.text;
    Object.assign(ta.style, { left: `${r.left - o.left - 8}px`, top: `${r.top - o.top - 8}px`, width: `${Math.max(160, r.width + 16)}px`, height: `${r.height + 16}px` });
    this.overlay.appendChild(ta);
    this.editor = ta;
    ta.focus();
    ta.select();
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      this.editor = null;
      ta.remove();
      const text = ta.value.replace(/\s+$/g, "");
      if (save && text && text !== it.text) this.store.apply(updateSubtitle(this.store.project, index, { text }));
    };
    ta.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") finish(false);
    });
    ta.addEventListener("blur", () => finish(true));
  }
}
