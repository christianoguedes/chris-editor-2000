/**
 * Read-only timeline (phase 2): ruler, one row per track (top track drawn
 * first, like an NLE), clips as blocks, a subtitle row and the playhead.
 * Click/drag anywhere to seek. Editing arrives in phase 3.
 */
import type { ResolvedTimeline } from "../../../src/core/timeline.js";
import type { Project } from "../../../src/schema/project.js";

export class TimelineView {
  private root: HTMLDivElement;
  private ruler: HTMLDivElement;
  private rows: HTMLDivElement;
  private playhead: HTMLDivElement;
  private duration = 0;
  private dragging = false;

  constructor(host: HTMLElement, private readonly onSeek: (t: number) => void) {
    this.root = el("div", "tl");
    this.ruler = el("div", "tl-ruler");
    this.rows = el("div", "tl-rows");
    this.playhead = el("div", "tl-playhead");
    this.root.append(this.ruler, this.rows, this.playhead);
    host.appendChild(this.root);

    const seekAt = (ev: PointerEvent) => {
      // The ruler spans exactly the lanes (it starts after the track-name column).
      const area = this.ruler.getBoundingClientRect();
      const x = Math.max(0, Math.min(area.width, ev.clientX - area.left));
      this.onSeek((x / area.width) * this.duration);
    };
    this.root.addEventListener("pointerdown", (ev) => {
      this.dragging = true;
      this.root.setPointerCapture(ev.pointerId);
      seekAt(ev);
    });
    this.root.addEventListener("pointermove", (ev) => this.dragging && seekAt(ev));
    this.root.addEventListener("pointerup", () => (this.dragging = false));
  }

  render(project: Project, tl: ResolvedTimeline | null): void {
    this.duration = tl?.duration ?? 0;
    this.rows.replaceChildren();
    this.ruler.replaceChildren();
    if (!tl || this.duration <= 0) return;

    // Ruler: a tick every 1/2/5/10 s depending on length.
    const step = [1, 2, 5, 10, 30, 60].find((s) => this.duration / s <= 12) ?? 120;
    for (let t = 0; t <= this.duration + 1e-6; t += step) {
      const tick = el("div", "tl-tick");
      tick.style.left = `${(t / this.duration) * 100}%`;
      tick.textContent = fmtShort(t);
      this.ruler.appendChild(tick);
    }

    const label = (text: string, extra = "") => {
      const l = el("div", `tl-label ${extra}`);
      l.textContent = text;
      return l;
    };

    // Subtitles row on top (it is drawn above every track).
    if (project.subtitles.items.length) {
      const row = el("div", "tl-row tl-row-subs");
      row.appendChild(label("Legendas", project.subtitles.hidden ? "is-off" : ""));
      const lane = el("div", "tl-lane");
      for (const s of project.subtitles.items) {
        const b = el("div", "tl-clip tl-sub");
        place(b, s.start, s.end, this.duration);
        b.title = s.text;
        b.textContent = s.text.replace(/\n/g, " ");
        lane.appendChild(b);
      }
      row.appendChild(lane);
      this.rows.appendChild(row);
    }

    // Tracks, last (topmost) first.
    for (let i = project.tracks.length - 1; i >= 0; i--) {
      const track = project.tracks[i];
      const row = el("div", "tl-row");
      row.appendChild(label(track.name ?? track.id, track.hidden ? "is-off" : ""));
      const lane = el("div", "tl-lane");
      for (const c of tl.clips.filter((c) => c.layer === i)) {
        const b = el("div", `tl-clip tl-${c.source.kind}${c.clip.chromaKey?.enabled ? " tl-chroma" : ""}`);
        place(b, c.start, c.end, this.duration);
        b.title = `${c.clip.id} — ${c.asset.id}\n${fmtShort(c.start)} → ${fmtShort(c.end)}${c.clip.chromaKey?.enabled ? "\nchroma key" : ""}`;
        b.textContent = c.clip.name ?? c.asset.name ?? c.asset.id;
        lane.appendChild(b);
      }
      row.appendChild(lane);
      this.rows.appendChild(row);
    }
  }

  setTime(t: number): void {
    if (this.duration <= 0) return;
    const area = this.ruler.getBoundingClientRect();
    const root = this.root.getBoundingClientRect();
    this.playhead.style.left = `${area.left - root.left + (t / this.duration) * area.width}px`;
  }
}

function el(tag: string, cls: string): HTMLDivElement {
  const e = document.createElement(tag) as HTMLDivElement;
  e.className = cls;
  return e;
}

function place(b: HTMLElement, start: number, end: number, d: number): void {
  b.style.left = `${(start / d) * 100}%`;
  b.style.width = `${Math.max(0.2, ((end - start) / d) * 100)}%`;
}

function fmtShort(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function fmtTime(t: number, fps: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const f = Math.floor((t - Math.floor(t)) * fps + 1e-6);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
}
