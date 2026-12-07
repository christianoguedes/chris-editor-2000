/**
 * EditorStore: the project being edited, the selection, undo/redo and saving.
 *
 * - `apply(next)`      a finished edit: validated, added to history, saved.
 * - `transient(next)`  live feedback while dragging (no history, no save);
 *                      `commit()` turns it into one history step, `cancel()` reverts.
 * - Saves are debounced and sent as PUT /api/project. The server echoes every
 *   save to all open windows; an echo equal to what we have is ignored, a
 *   different project (an agent edited project.json) replaces ours and can
 *   be undone like any other step. Echoes of our own earlier saves can
 *   arrive after newer local edits, so the last saves sent are remembered.
 */
import { parseProject, type Project } from "../../../src/schema/project.js";
import type { ProjectSnapshot } from "../../../src/server/types.js";
import { api } from "../api.js";

export type Selection =
  | { kind: "clip"; id: string }
  | { kind: "subtitle"; index: number }
  | { kind: "subtitles" }
  | { kind: "transition"; clipId: string; side: "in" | "out" }
  | null;

export type SaveState = "saved" | "pending" | "saving" | "error";

type Reason = "project" | "transient" | "selection" | "save" | "media";
type Listener = (reason: Reason) => void;

const HISTORY_LIMIT = 200;

/** JSON with sorted keys: key order must not make two equal projects look different. */
export function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : val,
  );
}

export class EditorStore {
  snapshot!: ProjectSnapshot & { fonts?: string[] };
  project!: Project;
  selection: Selection = null;
  saveState: SaveState = "saved";
  saveError = "";

  private past: Project[] = [];
  private future: Project[] = [];
  private transientBase: Project | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private lastSaved = "";
  /** Recent projects we sent to the server: their echoes may arrive after newer local edits. */
  private sent: string[] = [];
  private listeners = new Set<Listener>();

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(r: Reason): void {
    for (const fn of this.listeners) fn(r);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  get media(): ProjectSnapshot["media"] {
    return this.snapshot.media;
  }
  get dragging(): boolean {
    return this.transientBase !== null;
  }

  /** A snapshot arrived from the server (first load, echo of a save, or external edit). */
  receive(s: ProjectSnapshot & { fonts?: string[] }): void {
    const first = !this.snapshot;
    const incoming = stableJson(s.project);
    this.snapshot = s;
    if (first) {
      this.project = s.project;
      this.lastSaved = incoming;
      this.emit("project");
      return;
    }
    if (incoming === stableJson(this.project) || incoming === this.lastSaved || this.sent.includes(incoming) || this.dragging) {
      // Our own save coming back (or a media/proxy update): keep local state.
      this.emit("media");
      return;
    }
    this.past.push(this.project);
    this.future = [];
    this.project = s.project;
    this.lastSaved = incoming;
    this.fixSelection();
    this.emit("project");
  }

  /** Commits a finished edit. Returns false (and keeps the old project) if it is invalid. */
  apply(next: Project): boolean {
    const valid = this.validate(next);
    if (!valid) return false;
    this.past.push(this.transientBase ?? this.project);
    if (this.past.length > HISTORY_LIMIT) this.past.shift();
    this.future = [];
    this.transientBase = null;
    this.project = valid;
    this.fixSelection();
    this.scheduleSave();
    this.emit("project");
    return true;
  }

  /** Live update while dragging. */
  transient(next: Project): void {
    if (!this.transientBase) this.transientBase = this.project;
    this.project = next;
    this.emit("transient");
  }

  commit(): void {
    if (!this.transientBase) return;
    const base = this.transientBase;
    if (stableJson(base) === stableJson(this.project)) {
      this.transientBase = null;
      this.emit("project");
      return;
    }
    const current = this.project;
    this.project = base;
    this.transientBase = null;
    if (!this.apply(current)) this.emit("project");
  }

  cancel(): void {
    if (!this.transientBase) return;
    this.project = this.transientBase;
    this.transientBase = null;
    this.emit("project");
  }

  undo(): void {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(this.project);
    this.project = prev;
    this.fixSelection();
    this.scheduleSave();
    this.emit("project");
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.project);
    this.project = next;
    this.fixSelection();
    this.scheduleSave();
    this.emit("project");
  }

  select(sel: Selection): void {
    this.selection = sel;
    this.emit("selection");
  }

  /** Writes now (e.g. before rendering). */
  async flush(): Promise<void> {
    if (this.saveState === "pending") {
      clearTimeout(this.saveTimer);
      await this.save();
    }
  }

  private validate(p: Project): Project | null {
    try {
      return parseProject(p);
    } catch (e) {
      this.saveState = "error";
      this.saveError = (e as Error).message;
      this.emit("save");
      return null;
    }
  }

  private fixSelection(): void {
    const s = this.selection;
    if (s?.kind === "clip" && !this.project.clips.some((c) => c.id === s.id)) this.selection = null;
    if (s?.kind === "subtitle" && !this.project.subtitles.items[s.index]) this.selection = null;
    if (s?.kind === "transition") {
      const c = this.project.clips.find((c) => c.id === s.clipId);
      if (!c || !(s.side === "in" ? c.transitionIn : c.transitionOut)) this.selection = null;
    }
  }

  private scheduleSave(): void {
    this.saveState = "pending";
    this.emit("save");
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save(), 400);
  }

  private async save(): Promise<void> {
    const body = this.project;
    const json = stableJson(body);
    this.sent.push(json);
    if (this.sent.length > 20) this.sent.shift();
    this.saveState = "saving";
    this.emit("save");
    try {
      const snap = await api.saveProject(body);
      this.lastSaved = json;
      this.snapshot = { ...snap, fonts: this.snapshot.fonts };
      // Another edit may have happened while saving.
      this.saveState = stableJson(this.project) === json ? "saved" : "pending";
      if (this.saveState === "pending") this.scheduleSave();
      this.emit("media");
    } catch (e) {
      this.saveState = "error";
      this.saveError = (e as Error).message;
    }
    this.emit("save");
  }
}
