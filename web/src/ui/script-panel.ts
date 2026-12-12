/**
 * "Script" panel: the words said in the edit, in timeline order, from every
 * transcribed file on the timeline (src/core/script.ts builds it). Editing the
 * text edits the video:
 *
 * - click a word: the playhead goes there (and it becomes the paste cursor);
 * - drag over words (or Shift + click): select; Delete / Backspace cuts them
 *   out of the video and closes the gap; struck words (cut, by here or on the
 *   timeline) come back with Restore;
 * - drag a selection onto another word: the sentence moves there;
 * - Ctrl+C / Ctrl+X / Ctrl+V: copy, cut and paste pieces (before the cursor);
 * - find (Ctrl+F in the panel, Enter / Shift+Enter between matches);
 * - the word being played is highlighted and kept in view ("follow").
 *
 * Every edit is one undo step of the store (Ctrl+Z), and the timeline shows it.
 */
import { buildScript, copyTokens, deleteTokens, moveBlock, moveTokens, pasteSegments, restoreTokens, searchScript, tokenAt, type ScriptDoc, type ScriptSegment, type ScriptSources, type ScriptToken } from "../../../src/core/script.js";
import type { SourceInfo } from "../../../src/core/timeline.js";
import { t, tn } from "../../../src/i18n/index.js";
import { api } from "../api.js";
import type { EditorStore } from "../state/store.js";
import { fmtDuration, h } from "./dom.js";
import { iconButton, inlineIcon } from "./icons.js";

const TIPS_KEY = "chrisCut.scriptTips";

export interface ScriptEnv {
  time(): number;
  playing(): boolean;
  seek(t: number): void;
  message(text: string, kind?: "info" | "error"): void;
}

export class ScriptPanel {
  private root = h("div", { class: "script", tabindex: "0" });
  private find = h("input", { type: "search", class: "script-find", placeholder: t("script.find") });
  private count = h("span", { class: "script-count" });
  private bar = h("div", { class: "script-sel", hidden: true });
  private body = h("div", { class: "script-body" });
  private foot = h("div", { class: "script-foot" });
  private followBtn: HTMLButtonElement;
  private tipsBtn: HTMLButtonElement;
  /** Open the first time; once closed it stays closed (the ⓘ opens it again). */
  private tips = localStorage.getItem(TIPS_KEY) !== "0";
  private help = h("div", { class: "script-help", hidden: true });

  private scripts: ScriptSources = new Map();
  /** Transcripts we have (asset id → createdAt) and the ones being fetched. */
  private have = new Map<string, string>();
  private transcribed = new Map<string, string>();
  private pending = new Set<string>();
  private transcribing = new Set<string>();
  private doc: ScriptDoc = { blocks: [], tokens: [], untranscribed: [] };
  private els = new Map<string, HTMLElement>();
  /**
   * The drawn runs (a clip's words in a row), by what they show: an edit redraws
   * only the runs that changed, so the panel stays quick on an hour of text.
   */
  private runs = new Map<string, { el: HTMLElement; keys: string[] }>();

  private selected = new Set<string>();
  private anchor: string | null = null;
  private caret: string | null = null;
  private clipboard: ScriptSegment[] = [];
  private hits: string[][] = [];
  private hitIndex = -1;
  private now: string | null = null;
  private follow = true;
  private visible = false;
  private dirty = true;
  /** Mouse gesture in progress. */
  private drag: {
    mode: "select" | "move" | "add";
    from: string;
    x: number;
    y: number;
    moved: boolean;
    target?: { key: string; before: boolean };
    /** "add" (Ctrl / Cmd held): what was selected before, kept. */
    base?: Set<string>;
  } | null = null;
  /** Dragging a paragraph by its file tag: `to` is the paragraph it would go before. */
  private blockDrag: { from: number; x: number; y: number; moved: boolean; to?: number } | null = null;

  constructor(
    host: HTMLElement,
    private readonly store: EditorStore,
    private readonly env: ScriptEnv,
  ) {
    this.followBtn = iconButton("play", t("script.follow"), () => this.setFollow(!this.follow), { cls: "sm flat on" });
    this.followBtn.classList.add("script-follow");
    this.tipsBtn = iconButton("info", t("script.tipsToggle"), () => this.setTips(!this.tips), { cls: `sm flat${this.tips ? " on" : ""}` });
    this.tipsBtn.classList.add("script-tips-btn");
    const top = h(
      "div",
      { class: "script-top" },
      this.find,
      this.count,
      iconButton("up", t("script.prev"), () => this.stepHit(-1), { cls: "sm flat" }),
      iconButton("down", t("script.next"), () => this.stepHit(1), { cls: "sm flat" }),
      this.followBtn,
      this.tipsBtn,
    );
    this.root.append(top, this.help, this.bar, this.body, this.foot);
    if (this.tips) this.setTips(true);
    // Esc or a click elsewhere closes the card.
    this.root.addEventListener("mousedown", (e) => {
      if (this.tips && !this.help.contains(e.target as Node) && !this.tipsBtn.contains(e.target as Node)) this.setTips(false);
    });
    host.append(this.root);

    this.find.addEventListener("input", () => this.runFind(true));
    this.find.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.stepHit(e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape") {
        this.find.value = "";
        this.runFind(false);
        this.root.focus();
      }
    });
    this.body.addEventListener("mousedown", (e) => this.onDown(e));
    window.addEventListener("mousemove", (e) => this.onMove(e));
    window.addEventListener("mouseup", (e) => this.onUp(e));
    this.store.on((r) => {
      if (r === "project" || r === "history" || r === "media") this.changed();
    });
  }

  /** The panel shows (its tab is open) or hides. */
  show(on: boolean): void {
    this.visible = on;
    if (on) {
      void this.load();
      if (this.dirty) this.render();
    }
  }

  /** Assets that have a transcript (from GET /api/transcripts), with their dates. */
  setTranscripts(list: { assetId: string; createdAt?: string }[]): void {
    this.transcribed = new Map(list.map((x) => [x.assetId, x.createdAt ?? ""]));
    for (const x of list) {
      if (this.have.get(x.assetId) !== (x.createdAt ?? "")) this.have.delete(x.assetId);
      this.transcribing.delete(x.assetId);
    }
    for (const id of [...this.scripts.keys()]) if (!this.transcribed.has(id)) this.scripts.delete(id);
    this.changed();
    if (this.visible) void this.load();
  }

  /** A transcript was made or changed: fetch it again. */
  onTranscript(assetId: string): void {
    this.have.delete(assetId);
    this.transcribing.delete(assetId);
    if (this.visible) void this.load();
  }

  /** Fetches the transcripts of the files on the timeline that we do not have yet. */
  private async load(): Promise<void> {
    const p = this.store.project;
    if (!p) return;
    const used = new Set(p.clips.map((c) => c.asset));
    const want = [...this.transcribed.keys()].filter((id) => used.has(id) && !this.have.has(id) && !this.pending.has(id));
    if (!want.length) return;
    await Promise.all(
      want.map(async (id) => {
        this.pending.add(id);
        try {
          const b = await api.transcript(id);
          if (b) {
            this.scripts.set(id, { transcript: b.transcript, analysis: b.analysis });
            this.have.set(id, this.transcribed.get(id) ?? "");
          }
        } catch {
          /* shown as untranscribed */
        } finally {
          this.pending.delete(id);
        }
      }),
    );
    this.changed();
  }

  private get sources(): Map<string, SourceInfo> {
    return new Map(Object.entries(this.store.media ?? {})) as Map<string, SourceInfo>;
  }

  private changed(): void {
    this.dirty = true;
    if (this.visible) {
      void this.load();
      this.render();
    }
  }

  // ------------------------------------------------------------ drawing

  private render(): void {
    const p = this.store.project;
    if (!p) return;
    this.dirty = false;
    this.doc = buildScript(p, this.sources, this.scripts);
    const scroll = this.body.scrollTop;
    // Kept elements carry the marks of the last drawing: clear them (they are put back below).
    if (this.now) this.els.get(this.now)?.classList.remove("now");
    for (const ks of this.hits) for (const k of ks) this.els.get(k)?.classList.remove("hit", "cur");
    this.els.clear();
    const known = new Set(this.doc.tokens.map((k) => k.key));
    for (const k of [...this.selected]) if (!known.has(k)) this.selected.delete(k);
    if (this.caret && !known.has(this.caret)) this.caret = null;
    if (this.anchor && !known.has(this.anchor)) this.anchor = null;

    const names = new Map(p.assets.map((a) => [a.id, a.path.split(/[\\/]/).pop() ?? a.id]));
    const kinds = new Map(p.assets.map((a) => [a.id, a.type]));
    const runs = new Map<string, { el: HTMLElement; keys: string[] }>();
    const sections = [...this.body.querySelectorAll<HTMLElement>(":scope > section.script-block")];
    this.body.querySelector(":scope > .script-empty")?.remove();
    this.doc.blocks.forEach((b, bi) => {
      // One run per clip's words in a row (a cut mark "|" opens it when the clip changes).
      const want: Node[] = [];
      let lastClip: string | null = null;
      let i = 0;
      while (i < b.tokens.length) {
        const k0 = b.tokens[i];
        let j = i + 1;
        while (j < b.tokens.length && b.tokens[j].clipId === k0.clipId && b.tokens[j].cut === k0.cut) j++;
        const list = b.tokens.slice(i, j);
        const mark = !k0.cut && lastClip !== null && k0.clipId !== lastClip;
        if (!k0.cut) lastClip = k0.clipId;
        const sig = `${mark ? "|" : ""}${list.map((k) => `${k.key}\u0001${k.kind}\u0001${k.cut ? 1 : 0}\u0001${k.text}`).join("\u0002")}`;
        let run = this.runs.get(sig) ?? runs.get(sig);
        if (!run) {
          const el = h("span", { class: "script-run" });
          if (mark) el.append(h("span", { class: "script-cutmark", "aria-hidden": "true" }, "|"));
          for (const k of list) el.append(this.tokenEl(k), " ");
          run = { el, keys: list.map((k) => k.key) };
        }
        runs.set(sig, run);
        const { el: runEl, keys } = run;
        runEl.querySelectorAll<HTMLElement>(":scope > .w").forEach((el, n) => this.els.set(keys[n], el));
        want.push(run.el);
        i = j;
      }
      // The paragraph of the same place is kept when it shows the same file.
      let sec = sections[bi];
      if (!sec || sec.dataset.asset !== b.assetId) {
        const fresh = h("section", { class: "script-block", "data-asset": b.assetId }, h("header", { class: "script-head" }), h("p", { class: "script-text" }));
        if (sec) sec.replaceWith(fresh);
        else this.body.append(fresh);
        sec = fresh;
      }
      const head: Node[] = [
        // The file as a tag: which document these words come from.
        h(
          "span",
          { class: "script-tag", title: t("script.dragBlock", { name: names.get(b.assetId) ?? b.assetId }) },
          inlineIcon(kinds.get(b.assetId) === "audio" ? "audio" : "video", 13),
          h("span", { class: "script-file" }, names.get(b.assetId) ?? b.assetId),
        ),
        h("span", { class: "script-at" }, fmtDuration(b.start)),
      ];
      if (b.speaker) head.push(h("span", { class: "script-speaker" }, b.speaker.replace(/^speaker_?/i, "#")));
      sec.querySelector("header")!.replaceChildren(...head);
      patchChildren(sec.querySelector("p")!, want);
    });
    for (const sec of sections.slice(this.doc.blocks.length)) sec.remove();
    this.runs = runs;
    if (!this.doc.blocks.length) this.body.append(h("p", { class: "hint script-empty" }, t("script.empty")));
    this.renderFoot(names);
    this.body.scrollTop = scroll;
    this.paintSelection();
    this.runFind(false);
    this.now = null;
    this.onTime();
  }

  private tokenEl(k: ScriptToken): HTMLElement {
    const cls = ["w", k.kind === "pause" ? "pause" : k.kind === "event" ? "event" : "", k.cut ? "cut" : ""].filter(Boolean).join(" ");
    const el = h("span", { class: cls, "data-k": k.key }, k.kind === "pause" ? `⏸ ${k.text}` : k.text);
    if (k.kind === "pause") el.title = t("script.pause", { s: k.text });
    else if (k.cut) el.title = t("script.cutWord");
    return el;
  }

  private renderFoot(names: Map<string, string>): void {
    this.foot.replaceChildren();
    const kinds = new Map(this.store.project?.assets.map((a) => [a.id, a.type]) ?? []);
    // Files on the timeline with no transcript: one compact row each.
    if (this.doc.untranscribed.length) {
      const list = h("div", { class: "script-todo" }, h("div", { class: "script-todo-label" }, t("script.untranscribed")));
      for (const id of this.doc.untranscribed) {
        const busy = this.transcribing.has(id);
        const btn = h(
          "button",
          { class: "btn sm script-todo-go", "data-act": "script-transcribe", "data-asset": id, disabled: busy, onclick: () => this.transcribe(id) },
          inlineIcon("transcript", 14),
          busy ? t("script.transcribing") : t("script.transcribe"),
        );
        list.append(
          h("div", { class: "script-todo-row" }, inlineIcon(kinds.get(id) === "audio" ? "audio" : "video", 14), h("span", { class: "script-todo-name", title: names.get(id) ?? id }, names.get(id) ?? id), btn),
        );
      }
      this.foot.append(list);
    }
    this.foot.hidden = !this.foot.childElementCount;
  }

  /** The "how it works" card, opened by the ⓘ right under it (and the first time the tab opens). */
  private setTips(on: boolean): void {
    this.tips = on;
    if (!on) localStorage.setItem(TIPS_KEY, "0");
    this.tipsBtn.classList.toggle("on", on);
    this.help.hidden = !on;
    if (on && !this.help.childElementCount) this.buildHelp();
  }

  private buildHelp(): void {
    const kbd = (...keys: string[]) => h("span", { class: "script-keys" }, ...keys.map((k) => h("kbd", {}, k)));
    const row = (icon: string, ...rest: (Node | string)[]) => h("li", {}, inlineIcon(icon, 16), h("span", {}, ...rest));
    this.help.append(
      h(
        "div",
        { class: "script-help-head" },
        h("strong", {}, t("script.helpTitle")),
        iconButton("close", t("script.helpClose"), () => this.setTips(false), { cls: "sm flat" }),
      ),
      h(
        "ul",
        {},
        row("select", t("script.howClick")),
        row("motion", t("script.howSelect")),
        row("razor", kbd("Del"), t("script.howCut")),
        row("split", t("script.howMove")),
        row("up", t("script.howBlock")),
        row("duplicate", kbd("Ctrl+C"), kbd("Ctrl+X"), kbd("Ctrl+V"), t("script.howClipboard")),
        row("refresh", h("s", {}, t("script.howStruckWord")), " ", t("script.howStruck")),
        row("zoomIn", kbd("Ctrl+F"), t("script.howFind")),
        row("play", t("script.howFollow")),
      ),
    );
  }

  private transcribe(id: string): void {
    this.transcribing.add(id);
    this.render();
    api.transcribe(id).catch((e: Error) => {
      this.transcribing.delete(id);
      this.env.message(e.message, "error");
      this.render();
    });
  }

  private paintSelection(): void {
    for (const [k, el] of this.els) {
      el.classList.toggle("sel", this.selected.has(k));
      el.classList.toggle("caret", this.caret === k && !this.selected.size);
    }
    const n = this.selected.size;
    // The bar always keeps its place: showing it under the mouse would push the text down mid-drag.
    this.bar.replaceChildren();
    this.bar.hidden = !this.doc.tokens.length;
    if (!n && !(this.clipboard.length && this.caret)) {
      this.bar.append(h("span", { class: "hint script-n" }, t("script.selectHint")));
      return;
    }
    const keys = [...this.selected];
    const tokens = keys.map((k) => this.doc.tokens.find((x) => x.key === k)).filter((x): x is ScriptToken => !!x);
    const played = tokens.filter((x) => !x.cut);
    const cut = tokens.filter((x) => x.cut);
    const btn = (act: string, label: string, tip: string, run: () => void, on = true) =>
      on ? h("button", { class: "btn sm", "data-act": act, title: tip, onclick: run }, label) : null;
    const items = [
      n ? h("span", { class: "script-n" }, tn("script.selected", n)) : null,
      btn("script-delete", t("script.delete"), t("script.deleteTip"), () => this.deleteSel(), played.length > 0),
      btn("script-restore", t("script.restore"), t("script.restoreTip"), () => this.restoreSel(), cut.length > 0),
      btn("script-copy", t("script.copy"), "Ctrl+C", () => this.copySel(false), played.length > 0),
      btn("script-cutsel", t("script.cut"), "Ctrl+X", () => this.copySel(true), played.length > 0),
      btn("script-paste", t("script.paste"), t("script.pasteTip"), () => this.paste(), this.clipboard.length > 0 && !!(this.caret ?? keys[0])),
    ];
    this.bar.append(...items.filter((x): x is HTMLElement => !!x));
  }

  // ------------------------------------------------------------ playhead

  /** The playhead moved: highlight the word being said (and keep it in view while following). */
  onTime(): void {
    if (!this.visible) return;
    const k = tokenAt(this.doc, this.env.time());
    const key = k?.key ?? null;
    if (key === this.now) return;
    if (this.now) this.els.get(this.now)?.classList.remove("now");
    this.now = key;
    const el = key ? this.els.get(key) : undefined;
    if (!el) return;
    el.classList.add("now");
    if (this.follow && !this.drag) this.keepInView(el);
  }

  private keepInView(el: HTMLElement): void {
    const b = this.body.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < b.top + 8 || r.bottom > b.bottom - 8) this.body.scrollTop += r.top - b.top - b.height / 3;
  }

  private setFollow(on: boolean): void {
    this.follow = on;
    this.followBtn.classList.toggle("on", on);
    if (on) {
      this.now = null;
      this.onTime();
    }
  }

  // ------------------------------------------------------------ find

  private runFind(jump: boolean): void {
    for (const ks of this.hits) for (const k of ks) this.els.get(k)?.classList.remove("hit", "cur");
    const q = this.find.value;
    this.hits = q.trim() ? searchScript(this.doc, q) : [];
    for (const ks of this.hits) for (const k of ks) this.els.get(k)?.classList.add("hit");
    if (!this.hits.length) {
      this.hitIndex = -1;
      this.count.textContent = q.trim() ? t("script.findNone") : "";
      return;
    }
    if (jump || this.hitIndex >= this.hits.length || this.hitIndex < 0) this.hitIndex = jump ? this.firstHitAfterPlayhead() : 0;
    this.showHit(jump);
  }

  private firstHitAfterPlayhead(): number {
    const now = this.env.time();
    const i = this.hits.findIndex((ks) => (this.doc.tokens.find((x) => x.key === ks[0])?.start ?? 0) >= now - 1e-3);
    return i < 0 ? 0 : i;
  }

  private stepHit(d: number): void {
    if (!this.hits.length) return this.runFind(true);
    this.hitIndex = (this.hitIndex + d + this.hits.length) % this.hits.length;
    this.showHit(true);
  }

  private showHit(go: boolean): void {
    for (const ks of this.hits) for (const k of ks) this.els.get(k)?.classList.remove("cur");
    const ks = this.hits[this.hitIndex];
    for (const k of ks) this.els.get(k)?.classList.add("cur");
    this.count.textContent = t("script.findCount", { i: this.hitIndex + 1, n: this.hits.length });
    if (!go) return;
    const el = this.els.get(ks[0]);
    if (el) this.keepInView(el);
    const k = this.doc.tokens.find((x) => x.key === ks[0]);
    if (k) this.env.seek(k.start);
  }

  // ------------------------------------------------------------ mouse

  private keyAt(e: MouseEvent): string | null {
    // From the point, not e.target: during a drag Chrome sends the moves to the element the press began in.
    const hit = document.elementFromPoint(e.clientX, e.clientY) ?? (e.target as Element | null);
    const el = hit?.closest<HTMLElement>(".w[data-k]");
    if (el && !this.body.contains(el)) return null;
    return el?.dataset.k ?? null;
  }

  private onDown(e: MouseEvent): void {
    if (e.button !== 0) return;
    const tag = (e.target as Element | null)?.closest?.(".script-tag");
    if (tag) {
      e.preventDefault();
      const sec = tag.closest("section.script-block");
      const from = this.sections().indexOf(sec as HTMLElement);
      if (from >= 0) this.blockDrag = { from, x: e.clientX, y: e.clientY, moved: false };
      return;
    }
    const key = this.keyAt(e);
    this.root.focus({ preventScroll: true });
    if (!key) {
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey) this.clearSelection();
      return;
    }
    e.preventDefault();
    if (e.shiftKey && this.anchor) {
      this.selectRange(this.anchor, key);
      return;
    }
    // Ctrl / Cmd: add to the selection (a click toggles one word, a drag adds a stretch); pieces need not touch.
    if (e.ctrlKey || e.metaKey) {
      this.drag = { mode: "add", from: key, x: e.clientX, y: e.clientY, moved: false, base: new Set(this.selected) };
      return;
    }
    const move = this.selected.has(key) && this.selected.size > 0;
    this.drag = { mode: move ? "move" : "select", from: key, x: e.clientX, y: e.clientY, moved: false };
  }

  private sections(): HTMLElement[] {
    return [...this.body.querySelectorAll<HTMLElement>(":scope > section.script-block")];
  }

  private clearBlockMarks(): void {
    for (const el of this.body.querySelectorAll(".drop-above, .drop-below, .dragging")) el.classList.remove("drop-above", "drop-below", "dragging");
  }

  /** Where a dragged paragraph would go: before the paragraph under the pointer (or after the last). */
  private onBlockMove(e: MouseEvent): void {
    const d = this.blockDrag!;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    d.moved = true;
    this.root.classList.add("moving-block");
    this.clearBlockMarks();
    const secs = this.sections();
    secs[d.from]?.classList.add("dragging");
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest("section.script-block") as HTMLElement | null;
    let to: number | undefined;
    if (under && secs.includes(under)) {
      const r = under.getBoundingClientRect();
      to = secs.indexOf(under) + (e.clientY > r.top + r.height / 2 ? 1 : 0);
    } else if (secs.length && e.clientY > secs[secs.length - 1].getBoundingClientRect().bottom) to = secs.length;
    else if (secs.length && e.clientY < secs[0].getBoundingClientRect().top) to = 0;
    // Where it already is: nothing to show.
    d.to = to === undefined || to === d.from || to === d.from + 1 ? undefined : to;
    if (d.to === undefined) return;
    if (d.to < secs.length) secs[d.to].classList.add("drop-above");
    else secs[secs.length - 1].classList.add("drop-below");
  }

  private onBlockUp(): void {
    const d = this.blockDrag!;
    this.blockDrag = null;
    this.root.classList.remove("moving-block");
    this.clearBlockMarks();
    if (!d.moved) {
      // A click on the tag: go to the paragraph's start.
      const b = this.doc.blocks[d.from];
      if (b) this.env.seek(b.start);
      return;
    }
    if (d.to !== undefined) this.edit((p, s) => moveBlock(p, s, this.doc, d.from, d.to!));
  }

  private onMove(e: MouseEvent): void {
    if (this.blockDrag) return this.onBlockMove(e);
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    d.moved = true;
    const key = this.keyAt(e);
    if (d.mode === "select" || d.mode === "add") {
      if (key) {
        this.anchor = d.from;
        this.selectRange(d.from, key, d.mode === "add" ? d.base : undefined);
      }
      return;
    }
    // Moving the selection: show where it would go.
    this.root.classList.add("moving");
    for (const el of this.body.querySelectorAll(".drop-before, .drop-after")) el.classList.remove("drop-before", "drop-after");
    d.target = undefined;
    if (!key || this.selected.has(key)) return;
    const el = this.els.get(key)!;
    const r = el.getBoundingClientRect();
    const before = e.clientX < r.left + r.width / 2;
    el.classList.add(before ? "drop-before" : "drop-after");
    d.target = { key, before };
  }

  private onUp(e: MouseEvent): void {
    if (this.blockDrag) return this.onBlockUp();
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.root.classList.remove("moving");
    for (const el of this.body.querySelectorAll(".drop-before, .drop-after")) el.classList.remove("drop-before", "drop-after");
    if (!d.moved && d.mode === "add") {
      // Ctrl / Cmd + click: this word in or out of the selection.
      if (this.selected.has(d.from)) this.selected.delete(d.from);
      else this.selected.add(d.from);
      this.anchor = d.from;
      this.caret = null;
      this.paintSelection();
      return;
    }
    if (!d.moved) {
      // A click: go there, and it becomes the cursor.
      const key = this.keyAt(e) ?? d.from;
      this.selected.clear();
      this.anchor = key;
      this.caret = key;
      this.paintSelection();
      const k = this.doc.tokens.find((x) => x.key === key);
      if (k) this.env.seek(k.start);
      return;
    }
    if (d.mode === "move") {
      if (!d.target) {
        if (this.keyAt(e)) this.env.message(t("script.cantMove"));
        return;
      }
      this.edit((p, s) => moveTokens(p, s, this.doc, this.played(), d.target!.key, d.target!.before));
    }
  }

  private selectRange(a: string, b: string, keep?: Set<string>): void {
    const i = this.doc.tokens.findIndex((k) => k.key === a);
    const j = this.doc.tokens.findIndex((k) => k.key === b);
    if (i < 0 || j < 0) return;
    this.selected = new Set([...(keep ?? []), ...this.doc.tokens.slice(Math.min(i, j), Math.max(i, j) + 1).map((k) => k.key)]);
    this.caret = null;
    this.paintSelection();
  }

  private clearSelection(): void {
    if (!this.selected.size) return;
    this.selected.clear();
    this.paintSelection();
  }

  // ------------------------------------------------------------ edits

  private played(): string[] {
    return [...this.selected].filter((k) => this.doc.tokens.find((x) => x.key === k && !x.cut));
  }

  private edit(fn: (p: NonNullable<EditorStore["project"]>, s: Map<string, SourceInfo>) => NonNullable<EditorStore["project"]>): void {
    const p = this.store.project;
    if (!p) return;
    const next = fn(p, this.sources);
    if (next === p) return;
    this.selected.clear();
    this.anchor = null;
    this.store.apply(next);
  }

  private deleteSel(): void {
    const keys = this.played();
    if (!keys.length) return;
    // The playhead goes where the deleted words were: what comes after them now starts there.
    const at = this.doc.tokens.find((k) => k.key === keys[0])?.start;
    this.edit((p, s) => deleteTokens(p, s, this.doc, keys));
    if (at !== undefined) this.env.seek(at);
  }

  private restoreSel(): void {
    const keys = [...this.selected].filter((k) => this.doc.tokens.find((x) => x.key === k && x.cut));
    if (keys.length) this.edit((p, s) => restoreTokens(p, s, this.doc, keys, this.scripts));
  }

  private copySel(cut: boolean): void {
    const p = this.store.project;
    const keys = this.played();
    if (!p || !keys.length) return;
    this.clipboard = copyTokens(p, this.sources, this.doc, keys);
    if (cut) this.edit((q, s) => deleteTokens(q, s, this.doc, keys));
    else this.paintSelection();
  }

  private paste(): void {
    const target = this.caret ?? [...this.selected][0];
    if (!this.clipboard.length || !target) return;
    const segs = this.clipboard;
    this.edit((p, s) => pasteSegments(p, s, this.doc, segs, target, true));
  }

  /**
   * Keys while the panel has the focus (not in the find box): Delete /
   * Backspace, Ctrl+C / X / V, Ctrl+F, Esc. Returns true when handled.
   */
  handleKey(e: KeyboardEvent): boolean {
    if (!this.visible || !this.root.contains(document.activeElement) || document.activeElement === this.find) return false;
    const mod = e.ctrlKey || e.metaKey;
    let done = true;
    if ((e.key === "Delete" || e.key === "Backspace") && !mod) {
      if (this.played().length) this.deleteSel();
      else if (this.selected.size) this.restoreSel();
      // Nothing selected here: Delete must not fall through to the timeline's selection.
    } else if (mod && e.code === "KeyC" && this.selected.size) this.copySel(false);
    else if (mod && e.code === "KeyX" && this.selected.size) this.copySel(true);
    else if (mod && e.code === "KeyV" && this.clipboard.length) this.paste();
    else if (mod && e.code === "KeyF") {
      this.find.focus();
      this.find.select();
    } else if (e.key === "Escape" && this.blockDrag) {
      this.blockDrag = null;
      this.root.classList.remove("moving-block");
      this.clearBlockMarks();
    } else if (e.key === "Escape" && this.tips) this.setTips(false);
    else if (e.key === "Escape" && this.selected.size) this.clearSelection();
    else done = false;
    if (done) e.preventDefault();
    return done;
  }

  /** For tests and the chat context: the script as plain text (struck words in [brackets]). */
  get text(): string {
    return this.doc.tokens.map((k) => (k.kind === "pause" ? "" : k.cut ? `[${k.text}]` : k.text)).filter(Boolean).join(" ");
  }
}

/**
 * Makes `parent`'s children exactly `want`, moving as little as possible: what
 * is gone is removed first, then what is new goes in at its place (nodes that
 * stay keep their place, so the browser does not lay them out again).
 */
function patchChildren(parent: HTMLElement, want: Node[]): void {
  const keep = new Set(want);
  for (const n of [...parent.childNodes]) if (!keep.has(n)) n.remove();
  let cur = parent.firstChild;
  for (const n of want) {
    if (n === cur) cur = cur.nextSibling;
    else parent.insertBefore(n, cur);
  }
}
