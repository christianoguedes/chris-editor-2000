/**
 * "Code": a small code editor for the files of the animation open in the
 * sequence editor (ui/sequence.ts), side by side with its live preview.
 *
 * The panel sits on the right of the preview area (resizable). It lists the
 * text files of the animation's folder (the entry HTML first) as tabs and
 * edits them with CodeMirror 6 (ui/code-view.ts, loaded on first use):
 * highlighting (HTML with its CSS and JS, CSS, JS, JSON, Markdown), line
 * numbers, bracket matching, search (Ctrl+F), undo/redo, auto-indent.
 *
 * Saving is explicit (Ctrl+S or "Salvar"; a dot marks unsaved changes):
 *  - the entry HTML goes through PUT /api/sequence/:assetId with the hash it
 *    was read at (SequenceEditor.saveText): one step of the project's undo
 *    history, and the live preview follows like after any sequence edit;
 *  - other files go through PUT /api/sequence/:assetId/file (also an undo
 *    step); the live preview reloads, since the page may use them.
 * 409 (someone else saved in between): a notice offers to reload the file
 * (dropping the local changes) or to overwrite it.
 *
 * Changes made elsewhere (Claude, the inspector, another program) reach the
 * entry through `entryChanged` (the sequence watches it) and the other open
 * file through a poll here: without local edits the buffer follows, keeping
 * the cursor and the scroll; with local edits a notice asks what to do.
 */
import type { EditorState } from "@codemirror/state";
import type { ExternalStep } from "../state/store.js";
import type { CodeView } from "./code-view.js";
import { h } from "./dom.js";
import { iconButton, inlineIcon } from "./icons.js";
import { t } from "../../../src/i18n/index.js";

/** A compile error (`path` relative to the animation's folder; 1-based line, 0-based column). */
export interface CompileError {
  path: string | null;
  line: number;
  column: number;
  text: string;
}

export type CodeSaveResult = { ok: true; hash: string } | { ok: false; conflict?: { hash: string; text: string }; error?: string };

export interface CodeHost {
  /** Asset of the open sequence (null: none). */
  assetId(): string | null;
  /** The entry HTML as the sequence has it (null: no entry the sequence writes, e.g. a Remotion animation). */
  entry(): { hash: string; text: string } | null;
  /** Writes the entry HTML if the file is still `base` (an undo step of the sequence). */
  saveEntry(text: string, base: { hash: string; text: string }): Promise<CodeSaveResult>;
  /**
   * Brings the live preview to the new code (a file the page uses changed).
   * Remotion: resolves to the compile errors of the code now (empty: it compiled).
   */
  reloadLive(): void | Promise<CompileError[] | null>;
  pushStep(step: ExternalStep): void;
  message(text: string, kind?: "error" | "warn" | "info"): void;
  /** Remotion: scripts get type checking and completions from the server. */
  typed?(): boolean;
}

/** A type error of the file shown (TypeScript on the server; same line/column convention). */
interface TypeProblem {
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  text: string;
  severity: "error" | "warning" | "info";
}
const SCRIPT = /\.(tsx?|jsx?|mts|cts|mjs|cjs)$/i;

interface FileDoc {
  path: string;
  entry: boolean;
  /** The text on disk the buffer is compared with (unsaved changes = buffer ≠ base). */
  base: string;
  hash: string;
  state?: EditorState;
  dirty: boolean;
  /** A newer version on disk that arrived while the buffer had changes. */
  external?: { hash: string; text: string; gone?: boolean };
  /** A save refused with 409: the version on disk. */
  conflict?: { hash: string; text: string };
  error?: string;
}

const POLL_MS = 2000;
const WIDTH_KEY = "chrisCut.codeWidth";
/** "0": the code sits beside the preview; otherwise it opens as a large floating window. */
const FLOAT_KEY = "chrisCut.codeFloating";
const MIN_W = 300;

async function call<T>(method: string, url: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  return { ok: r.ok, status: r.status, data };
}

const LANG: Record<string, string> = { html: "HTML", htm: "HTML", css: "CSS", js: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", jsx: "JSX", ts: "TypeScript", mts: "TypeScript", cts: "TypeScript", tsx: "TSX", json: "JSON", svg: "SVG", md: "Markdown", txt: t("codeEditor.text") };
const langOf = (p: string) => LANG[p.toLowerCase().split(".").pop() ?? ""] ?? t("codeEditor.text");
const baseName = (p: string) => p.split("/").pop() ?? p;

let viewModule: Promise<typeof import("./code-view.js")> | null = null;

export class CodeEditor {
  private open = false;
  private asset: string | null = null;
  private entryPath = "index.html";
  private files: { path: string; size: number }[] = [];
  private docs = new Map<string, FileDoc>();
  private current: string | null = null;
  private view: CodeView | null = null;
  private saving = false;
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  /** Bumped when the asset changes: late answers for the previous one are dropped. */
  private gen = 0;
  private btn: HTMLButtonElement | null = null;
  private floating = localStorage.getItem(FLOAT_KEY) !== "0";
  private dockBtn: HTMLButtonElement | null = null;
  /** Behind the floating window: the editor is dimmed (a click there does not close it, so nothing is lost). */
  private backdrop = h("div", { class: "code-backdrop", hidden: "" });

  readonly pane = h("div", { class: "code-pane", hidden: "" });
  private tabs = h("div", { class: "code-tabs", role: "tablist", "aria-label": t("codeEditor.files") });
  private saveBtn = h("button", { class: "code-save", type: "button", "data-tip": t("codeEditor.saveFile"), "data-key": "Ctrl+S", onclick: () => void this.save() }, t("common.save"));
  private notice = h("div", { class: "code-notice", hidden: "" });
  private body = h("div", { class: "code-body" });
  private foot = h("div", { class: "code-foot" });

  constructor(private readonly stage: HTMLElement, private readonly host: CodeHost) {
    const resize = h("div", { class: "code-resize", title: t("codeEditor.resize") });
    resize.addEventListener("pointerdown", (e) => this.startResize(e, resize));
    const head = h(
      "div",
      { class: "code-head" },
      h("span", { class: "code-title", title: t("codeEditor.title"), "aria-label": t("codeEditor.title") }, inlineIcon("code", 14)),
      this.tabs,
      iconButton("zoomIn", t("codeEditor.search"), () => this.view?.search(), { cls: "sm flat", key: "Ctrl+F" }),
      iconButton("refresh", t("codeEditor.reload"), () => void this.loadList(), { cls: "sm flat" }),
      (this.dockBtn = iconButton("dock", "", () => this.setFloating(!this.floating), { cls: "sm flat code-dock" })),
      this.saveBtn,
      h("button", { class: "code-close", type: "button", "data-tip": t("codeEditor.hide"), "data-key": "E", onclick: () => this.hide() }, t("common.close")),
    );
    this.pane.append(resize, head, this.notice, this.body, this.foot);
    stage.append(this.backdrop, this.pane);
    this.applyLayout();
    const w = Number(localStorage.getItem(WIDTH_KEY));
    if (w >= MIN_W) this.stage.style.setProperty("--code-w", `${w}px`);
    document.addEventListener("visibilitychange", () => this.open && !document.hidden && void this.poll());
  }

  get visible(): boolean {
    return this.open;
  }
  /** Some open file has unsaved changes. */
  get dirty(): boolean {
    return [...this.docs.values()].some((d) => d.dirty);
  }
  /** Path of the file shown, its text and whether it has unsaved changes (tests). */
  get state(): { visible: boolean; file: string | null; dirty: boolean; text: string } {
    return { visible: this.open, file: this.current, dirty: this.dirty, text: this.view?.text ?? "" };
  }

  /** The "Code" toggle of the sequence toolbar (made again on each render). */
  button(): HTMLButtonElement {
    this.btn = h("button", { class: `seq-code-btn${this.open ? " on" : ""}`, type: "button", "data-tip": t("codeEditor.toggle"), "data-key": "E", "aria-pressed": String(this.open), onclick: () => this.toggle() }, inlineIcon("code", 14), t("codeEditor.code"));
    return this.btn;
  }

  toggle(): void {
    if (this.open) this.hide();
    else void this.show();
  }

  async show(file?: string): Promise<void> {
    if (!this.host.assetId()) return;
    this.open = true;
    this.pane.hidden = false;
    this.applyLayout();
    this.syncButton();
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => void this.poll(), POLL_MS);
    if (!this.view) {
      this.body.replaceChildren(h("div", { class: "code-loading" }, t("codeEditor.loading")));
      const { CodeView } = await (viewModule ??= import("./code-view.js"));
      if (!this.open) return;
      this.body.replaceChildren();
      this.view = new CodeView(this.body, { change: () => this.onChange(), save: () => void this.save(), complete: (path, text, pos) => this.complete(path, text, pos) });
    }
    await this.loadList();
    await this.select(file ?? this.current ?? this.entryPath);
    this.view?.focus();
  }

  /** Opens the panel at a file's line (the selected element's code). */
  async reveal(path: string, line: number, column = 0): Promise<void> {
    await this.show(path);
    if (this.current === path) this.view?.reveal(line, column);
  }

  /** Opens the panel at a line of the composition's entry file (a HyperFrames element). */
  async revealEntry(line: number, column = 0): Promise<void> {
    await this.show();
    await this.loadList();
    await this.reveal(this.entryPath, line, column);
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    clearInterval(this.pollTimer);
    this.pane.hidden = true;
    this.applyLayout();
    this.syncButton();
  }

  /** A large floating window (default) or a panel beside the preview; remembered. */
  setFloating(on: boolean): void {
    this.floating = on;
    localStorage.setItem(FLOAT_KEY, on ? "1" : "0");
    this.applyLayout();
    this.view?.focus();
  }
  get isFloating(): boolean {
    return this.floating;
  }

  private applyLayout(): void {
    this.pane.classList.toggle("floating", this.floating);
    this.backdrop.hidden = !(this.open && this.floating);
    this.stage.classList.toggle("code-open", this.open && !this.floating);
    if (this.dockBtn) {
      const tip = this.floating ? t("codeEditor.dock") : t("codeEditor.float");
      this.dockBtn.replaceChildren(inlineIcon(this.floating ? "dock" : "window", 14));
      this.dockBtn.setAttribute("data-tip", tip);
      this.dockBtn.setAttribute("aria-label", tip);
    }
  }

  private syncButton(): void {
    this.btn?.classList.toggle("on", this.open);
    this.btn?.setAttribute("aria-pressed", String(this.open));
  }

  /** The sequence opened an animation (another one: the files start over). */
  opened(assetId: string): void {
    if (assetId === this.asset) return;
    this.reset();
    this.asset = assetId;
    if (this.open) void this.show();
  }

  /** The sequence closed. */
  closed(): void {
    const wasOpen = this.open;
    this.hide();
    this.open = wasOpen; // shown again with the next sequence
    this.reset();
    this.asset = null;
  }

  private reset(): void {
    this.gen++;
    clearTimeout(this.typesTimer);
    this.typeProblems = null;
    this.typesAvailable = true;
    this.docs.clear();
    this.files = [];
    this.current = null;
    this.entryPath = "index.html";
    this.notice.hidden = true;
    this.tabs.replaceChildren();
    this.foot.replaceChildren();
  }

  /** Asks before throwing unsaved changes away (closing the sequence). */
  confirmDiscard(): boolean {
    if (!this.dirty) return true;
    const names = [...this.docs.values()].filter((d) => d.dirty).map((d) => d.path).join(", ");
    return window.confirm(t("codeEditor.unsaved", { names: names }));
  }

  // ------------------------------------------------------------ files

  private url(rest = ""): string {
    return `/api/sequence/${encodeURIComponent(this.host.assetId() ?? "")}${rest}`;
  }

  private async loadList(): Promise<void> {
    const gen = this.gen;
    const r = await call<{ entry: string; files: { path: string; size: number }[] }>("GET", this.url("/files")).catch(() => null);
    if (gen !== this.gen) return;
    if (r?.ok) {
      this.entryPath = r.data.entry;
      this.files = r.data.files;
    } else if (!this.files.length) this.files = [{ path: this.entryPath, size: 0 }];
    this.renderTabs();
  }

  private async select(path: string): Promise<void> {
    if (!this.view) return;
    if (!this.files.some((f) => f.path === path)) path = this.entryPath;
    const cur = this.current && this.docs.get(this.current);
    if (cur) cur.state = this.view.state;
    let doc = this.docs.get(path);
    if (!doc) {
      const loaded = await this.fetchFile(path);
      if (!loaded || !this.view) return;
      doc = { path, entry: path === this.entryPath && this.host.entry() !== null, base: loaded.text, hash: loaded.hash, dirty: false };
      doc.state = this.view.newState(loaded.text, path);
      this.docs.set(path, doc);
    }
    this.current = path;
    this.view.setState(doc.state ?? this.view.newState(doc.base, path));
    this.typeProblems = null;
    this.showErrors();
    this.scheduleTypes(0);
    this.renderTabs();
    this.renderNotice();
    this.renderFoot();
  }

  /** The text on disk: the entry as the sequence has it, other files from the server. */
  private async fetchFile(path: string): Promise<{ hash: string; text: string } | null> {
    if (path === this.entryPath) {
      const e = this.host.entry();
      if (e) return { hash: e.hash, text: e.text };
    }
    const gen = this.gen;
    const r = await call<{ hash: string; text: string }>("GET", this.url(`/file?path=${encodeURIComponent(path)}`)).catch(() => null);
    if (gen !== this.gen) return null;
    if (!r?.ok) {
      this.host.message(t("codeEditor.openError", { path: path, error: r?.data.error ?? t("codeEditor.noResponse") }), "error");
      return null;
    }
    return r.data;
  }

  private bufferOf(doc: FileDoc): string {
    if (doc.path === this.current && this.view) return this.view.text;
    return doc.state?.doc.toString() ?? doc.base;
  }

  private onChange(): void {
    const doc = this.current ? this.docs.get(this.current) : undefined;
    if (!doc || !this.view) return;
    this.scheduleTypes();
    const dirty = this.view.text !== doc.base;
    if (dirty === doc.dirty) return;
    doc.dirty = dirty;
    this.renderTabs();
    this.renderFoot();
  }

  // ------------------------------------------------------------ saving

  /** Saves the file shown (Ctrl+S, "Salvar"). */
  async save(): Promise<boolean> {
    const doc = this.current ? this.docs.get(this.current) : undefined;
    if (!doc || !this.view || this.saving) return false;
    if (!doc.dirty) return true;
    return this.write(doc, this.view.text, { hash: doc.hash, text: doc.base });
  }

  private async write(doc: FileDoc, text: string, base: { hash: string; text: string }): Promise<boolean> {
    this.saving = true;
    this.saveBtn.disabled = true;
    this.saveBtn.textContent = t("main.saving");
    try {
      const r = doc.entry ? await this.host.saveEntry(text, base) : await this.putFile(doc.path, text, base, t("codeEditor.edit"));
      if (!this.docs.has(doc.path) || this.docs.get(doc.path) !== doc) return false;
      if (r.ok) {
        doc.base = text;
        doc.hash = r.hash;
        doc.conflict = doc.external = doc.error = undefined;
        doc.dirty = this.bufferOf(doc) !== text;
        if (!doc.entry) void this.liveReloaded(this.host.reloadLive());
        this.flash(t("main.saved"));
        return true;
      }
      if (r.conflict) doc.conflict = r.conflict;
      else doc.error = r.error ?? "erro desconhecido";
      return false;
    } finally {
      this.saving = false;
      this.saveBtn.textContent = t("common.save");
      this.renderTabs();
      this.renderNotice();
      this.renderFoot();
    }
  }

  /** PUT of a file that is not the entry, with its undo step. */
  private async putFile(path: string, text: string, base: { hash: string; text: string }, label: string): Promise<CodeSaveResult> {
    const assetId = this.host.assetId();
    if (!assetId) return { ok: false, error: t("codeEditor.seqClosed") };
    const url = `/api/sequence/${encodeURIComponent(assetId)}/file`;
    const put = async (tt: string, expect: string): Promise<CodeSaveResult> => {
      const r = await call<{ hash: string; text?: string }>("PUT", url, { path, hash: expect, text: tt }).catch((e: Error) => ({ ok: false, status: 0, data: { error: e.message } as { hash: string; text?: string; error?: string } }));
      if (r.status === 409) return { ok: false, conflict: { hash: r.data.hash, text: r.data.text ?? "" } };
      if (!r.ok) return { ok: false, error: r.data.error ?? `HTTP ${r.status}` };
      return { ok: true, hash: r.data.hash };
    };
    const r = await put(text, base.hash);
    if (!r.ok || text === base.text) return r;
    let hb = base.hash;
    let ha = r.hash;
    // Undo/redo from the project's history: written back only if the file is still what this save left.
    const replay = async (tt: string, expect: string): Promise<string | null> => {
      const x = await put(tt, expect);
      if (!x.ok) {
        this.host.message(x.conflict ? t("codeEditor.undoConflict", { path: path }) : t("codeEditor.undoError", { error: x.error ?? "" }), "warn");
        return null;
      }
      this.afterReplay(assetId, path, tt, x.hash);
      return x.hash;
    };
    this.host.pushStep({
      external: true,
      label: `${label} (${baseName(path)})`,
      undo: async () => {
        const h2 = await replay(base.text, ha);
        if (h2 === null) return false;
        hb = h2;
        return true;
      },
      redo: async () => {
        const h2 = await replay(text, hb);
        if (h2 === null) return false;
        ha = h2;
        return true;
      },
    });
    return r;
  }

  /** An undo/redo wrote a file that is not the entry: the buffer and the live page follow. */
  private afterReplay(assetId: string, path: string, text: string, hash: string): void {
    if (this.host.assetId() !== assetId) return;
    void this.liveReloaded(this.host.reloadLive());
    const doc = this.docs.get(path);
    if (doc) this.remoteChanged(doc, { hash, text });
  }

  // ------------------------------------------------------------ changes made elsewhere

  /** The sequence adopted a new version of the entry HTML (an edit, undo, Claude, the code editor itself). */
  entryChanged(next: { hash: string; text: string }): void {
    const doc = this.docs.get(this.entryPath);
    if (doc) this.remoteChanged(doc, next);
  }

  private remoteChanged(doc: FileDoc, next: { hash: string; text: string }): void {
    if (next.hash === doc.hash && !doc.external) return;
    const buffer = this.bufferOf(doc);
    if (buffer === next.text) {
      // What the buffer already has (our own save coming back, or the same edit made elsewhere).
      Object.assign(doc, { base: next.text, hash: next.hash, dirty: false, external: undefined, conflict: undefined });
    } else if (!doc.dirty) {
      doc.base = next.text;
      doc.hash = next.hash;
      doc.external = doc.conflict = undefined;
      if (doc.path === this.current && this.view) this.view.replace(next.text);
      else if (doc.state) doc.state = doc.state.update({ changes: { from: 0, to: doc.state.doc.length, insert: next.text } }).state;
    } else if (next.hash !== doc.external?.hash && next.hash !== doc.hash) {
      doc.external = { hash: next.hash, text: next.text };
    }
    this.renderTabs();
    this.renderNotice();
    this.renderFoot();
  }

  /** Watches the file shown when it is not the entry (the sequence watches the entry). */
  private async poll(): Promise<void> {
    if (!this.open || document.hidden || this.saving) return;
    const doc = this.current ? this.docs.get(this.current) : undefined;
    if (!doc || doc.entry) return;
    const gen = this.gen;
    const r = await call<{ hash: string; text: string }>("GET", this.url(`/file?path=${encodeURIComponent(doc.path)}`)).catch(() => null);
    if (gen !== this.gen || !r || this.saving || this.docs.get(doc.path) !== doc) return;
    if (r.status === 404) {
      if (!doc.external?.gone) {
        doc.external = { hash: "", text: "", gone: true };
        this.renderNotice();
      }
      return;
    }
    if (!r.ok || r.data.hash === doc.hash || r.data.hash === doc.external?.hash) return;
    void this.liveReloaded(this.host.reloadLive());
    this.remoteChanged(doc, r.data);
  }

  /** "Recarregar": the version on disk replaces the buffer (local changes dropped). */
  private reloadFromDisk(doc: FileDoc, next: { hash: string; text: string }): void {
    Object.assign(doc, { base: next.text, hash: next.hash, dirty: false, external: undefined, conflict: undefined, error: undefined });
    if (doc.path === this.current && this.view) this.view.replace(next.text);
    this.renderTabs();
    this.renderNotice();
    this.renderFoot();
  }

  // ------------------------------------------------------------ rendering

  private renderTabs(): void {
    const tabs = this.files.map((f) => {
      const doc = this.docs.get(f.path);
      const on = f.path === this.current;
      const b = h(
        "button",
        {
          class: `code-tab${on ? " on" : ""}${f.path === this.entryPath ? " entry" : ""}`,
          type: "button",
          role: "tab",
          "aria-selected": String(on),
          title: f.path,
          "data-path": f.path,
          onclick: () => void this.select(f.path),
        },
        h("span", { class: "code-tab-name" }, f.path.includes("/") ? f.path : baseName(f.path)),
        doc?.dirty ? h("span", { class: "code-dot", title: t("codeEditor.modifiedUnsaved"), "aria-label": "modificado" }) : null,
      );
      return b;
    });
    this.tabs.replaceChildren(...tabs);
    this.tabs.querySelector(".code-tab.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const doc = this.current ? this.docs.get(this.current) : undefined;
    this.saveBtn.disabled = this.saving || !doc?.dirty;
    this.saveBtn.classList.toggle("primary", !!doc?.dirty);
  }

  private renderNotice(): void {
    const doc = this.current ? this.docs.get(this.current) : undefined;
    const btn = (label: string, fn: () => void, primary = false) => h("button", { type: "button", class: primary ? "primary" : "", onclick: fn }, label);
    let content: (Node | string)[] | null = null;
    let kind = "warn";
    if (doc?.conflict) {
      const c = doc.conflict;
      content = [
        h("span", {}, t("codeEditor.conflict", { name: baseName(doc.path) })),
        btn(t("codeEditor.reloadDisk"), () => this.reloadFromDisk(doc, c)),
        btn(t("codeEditor.overwrite"), () => void this.write(doc, this.bufferOf(doc), c), true),
      ];
    } else if (doc?.external?.gone) {
      content = [h("span", {}, t("codeEditor.gone", { name: baseName(doc.path) }))];
    } else if (doc?.external) {
      const x = doc.external;
      content = [
        h("span", {}, t("codeEditor.changedOutside", { name: baseName(doc.path) })),
        btn(t("codeEditor.reloadDisk"), () => this.reloadFromDisk(doc, x)),
        btn(t("codeEditor.keepMine"), () => {
          // Saving now overwrites the newer version, on purpose.
          doc.base = x.text;
          doc.hash = x.hash;
          doc.external = undefined;
          doc.dirty = this.bufferOf(doc) !== doc.base;
          this.renderTabs();
          this.renderNotice();
          this.renderFoot();
        }),
      ];
    } else if (doc?.error) {
      kind = "error";
      const msg = doc.error;
      content = [h("span", {}, t("codeEditor.saveError", { msg: msg })), btn(t("common.close"), () => ((doc.error = undefined), this.renderNotice()))];
    } else if (this.compileErrors.length) {
      // The code does not compile: where, and the preview stays on the last version that did.
      kind = "error";
      const first = this.compileErrors[0];
      const where = first.path ? `${first.path}:${first.line}:${first.column + 1}` : "";
      const goTo = first.path && first.path !== this.current ? btn(t("codeEditor.openFile"), () => void this.select(first.path!)) : null;
      content = [h("span", { class: "code-compile" }, t("codeEditor.compileError", { n: this.compileErrors.length, where, text: first.text })), ...(goTo ? [goTo] : [])];
    }
    this.notice.hidden = !content;
    this.notice.className = `code-notice ${kind}`;
    this.notice.replaceChildren(...(content ?? []));
  }

  /** Compile errors of the animation's code (Remotion), from the last save. */
  private compileErrors: CompileError[] = [];
  private async liveReloaded(p: void | Promise<CompileError[] | null>): Promise<void> {
    if (!p) return;
    const errors = await p.catch(() => null);
    if (errors === null) return;
    this.compileErrors = errors;
    this.showErrors();
    this.renderNotice();
  }
  /** The problems of the file shown, under its code: compile errors, and type errors as warnings. */
  private showErrors(): void {
    if (!this.view) return;
    const types = this.typeProblems?.path === this.current ? this.typeProblems.list : [];
    this.view.setErrors([
      ...this.compileErrors.filter((e) => e.path === this.current).map((e) => ({ ...e, severity: "error" as const })),
      ...types.map((d) => ({ ...d, severity: d.severity === "error" ? ("warning" as const) : ("info" as const) })),
    ]);
  }

  // ------------------------------------------------------------ types (Remotion)

  /** Type errors of the text shown (checked a moment after typing stops). */
  private typeProblems: { path: string; list: TypeProblem[] } | null = null;
  private typesTimer: ReturnType<typeof setTimeout> | undefined;
  private typesSeq = 0;
  /** False once the server says TypeScript is not installed (an older Remotion install). */
  private typesAvailable = true;

  private scheduleTypes(delay = 600): void {
    clearTimeout(this.typesTimer);
    if (!this.typesAvailable || !this.host.typed?.() || !this.current || !SCRIPT.test(this.current)) return;
    this.typesTimer = setTimeout(() => void this.checkTypes(), delay);
  }

  private async checkTypes(): Promise<void> {
    const path = this.current;
    const text = this.view?.text;
    if (!path || text === undefined) return;
    const seq = ++this.typesSeq;
    const gen = this.gen;
    const r = await call<{ available: boolean; diagnostics: TypeProblem[] }>("POST", this.url("/types"), { path, text }).catch(() => null);
    if (seq !== this.typesSeq || gen !== this.gen || !r?.ok || this.current !== path) return;
    this.typesAvailable = r.data.available;
    this.typeProblems = { path, list: r.data.diagnostics };
    this.showErrors();
  }

  private async complete(path: string, text: string, pos: number): Promise<{ from: number; options: { label: string; type: string; detail?: string }[] } | null> {
    if (!this.typesAvailable || !this.host.typed?.()) return null;
    const r = await call<{ available: boolean; from: number; options: { label: string; type: string; detail?: string }[] }>("POST", this.url("/complete"), { path, text, pos }).catch(() => null);
    if (!r?.ok || !r.data.available) return null;
    return { from: r.data.from, options: r.data.options };
  }

  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  private flash(text: string): void {
    this.renderFoot(text);
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.renderFoot(), 1600);
  }

  private renderFoot(status?: string): void {
    const doc = this.current ? this.docs.get(this.current) : undefined;
    if (!doc) return this.foot.replaceChildren();
    const state = status ?? (doc.dirty ? t("codeEditor.modified") : t("main.saved"));
    this.foot.replaceChildren(
      h("span", { class: "code-path", title: doc.path }, doc.path),
      h("span", { class: "code-lang" }, langOf(doc.path)),
      h("span", { class: `code-state${doc.dirty && !status ? " dirty" : ""}` }, doc.dirty && !status ? h("span", { class: "code-dot" }) : null, state),
      h("span", { class: "code-hint" }, doc.entry ? t("codeEditor.hintUndo") : t("codeEditor.hintReload")),
    );
  }

  // ------------------------------------------------------------ width

  private startResize(e: PointerEvent, handle: HTMLElement): void {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const stage = this.stage.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const max = Math.max(MIN_W, stage.width - 220);
      const w = Math.round(Math.min(max, Math.max(MIN_W, stage.right - ev.clientX)));
      this.stage.style.setProperty("--code-w", `${w}px`);
      localStorage.setItem(WIDTH_KEY, String(w));
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }
}
