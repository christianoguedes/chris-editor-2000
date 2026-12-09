/**
 * Inspector: properties of the current selection.
 *  - nothing selected → project (format, fps, background)
 *  - a clip          → time, position/size, chroma key, audio
 *  - a subtitle      → its text, times and position + shared subtitle style
 *  - "Legendas" head → style, SRT import/export, list of items
 *
 * Sliders update live (transient) and become one undo step on release.
 */
import { CAPTION_ANIMATIONS, defaultCaptionStyle } from "../../../src/core/captions.js";
import {
  deleteClip, keyframeTimes, lengthOf, propValue, setAnimated, setClipVariable, setKeyframeEase, setPropAt, setTransition, toggleKeyframe, trimEnd, updateClip, updateSubtitle, setAudioFade,

} from "../../../src/core/edit.js";
import { parseSrt, toSrt } from "../../../src/core/srt.js";
import { coerceValue, type VariableDecl, type VariableValue } from "../../../src/core/hf-variables.js";
import { CHROMA_PRESETS, frameSize, resolveKeyColor, type KeyProp as Animatable, type Clip, type Ease, type Project } from "../../../src/schema/project.js";
import type { EditorStore } from "../state/store.js";
import { fmtSec, h } from "./dom.js";
import { iconButton, info, inlineIcon } from "./icons.js";

export interface InspectorEnv {
  time(): number;
  seek(t: number): void;
  pickColor(cb: (hex: string) => void): void;
  setAspect(aspect: "9:16" | "16:9"): void;
  /** Applies a dissolve to an edge of a clip (it may end up on the neighbor, as a cross dissolve). */
  addDissolve(clipId: string, side: "in" | "out"): void;
  /** Starts dragging a dissolve to drop on a clip edge in the timeline. */
  dragDissolve(e: PointerEvent): void;
}

export interface ScrubOptions {
  step?: number;
  min?: number;
  max?: number;
  /** Shown value = value × scale (e.g. 100 for percent). */
  scale?: number;
  digits?: number;
  suffix?: string;
  tip?: string;
  perPx?: number;
}

/**
 * A number changed like in Premiere: drag it sideways (Shift = 10×, Alt = fine),
 * click to type, ↑/↓ to step. `drag` runs live while dragging and `dragEnd` on
 * release; typing and the arrows call `set`. Values given to the handlers are
 * unscaled. Also used by the sequence inspector (ui/sequence.ts).
 */
export function scrubInput(value: number, on: { drag(v: number): void; dragEnd(): void; set(v: number): void }, o: ScrubOptions = {}): HTMLElement {
  const k = o.scale ?? 1;
  const digits = o.digits ?? 0;
  const step = o.step ?? 1;
  const clamp = (v: number) => Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, v));
  const fmt = (v: number) => (Math.round(v * 10 ** digits) / 10 ** digits).toLocaleString("pt-BR", { maximumFractionDigits: digits, useGrouping: false });
  const parse = (t: string) => Number(t.replace(",", ".").replace(/[^\d.+-]/g, ""));
  const input = h("input", { type: "text", inputMode: "decimal", class: "sc-in", value: fmt(value * k), spellcheck: false });
  if (o.tip) input.dataset.tip = o.tip;
  input.addEventListener("pointerdown", (e: PointerEvent) => {
    if (document.activeElement === input || e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX;
    const v0 = parse(input.value);
    let dragged = false;
    document.body.classList.add("scrubbing");
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      if (!dragged && Math.abs(dx) < 3) return;
      dragged = true;
      const mul = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
      const v = clamp(v0 + Math.round(dx * (o.perPx ?? 1)) * step * mul);
      input.value = fmt(v);
      on.drag(v / k);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("scrubbing");
      if (dragged) on.dragEnd();
      else {
        input.focus();
        input.select();
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  input.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter") input.blur();
    else if (e.key === "Escape") {
      input.value = fmt(value * k);
      input.blur();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const v = clamp(parse(input.value) + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
      input.value = fmt(v);
      on.set(v / k);
    }
  });
  input.addEventListener("change", () => {
    const v = parse(input.value);
    if (input.value.trim() !== "" && Number.isFinite(v)) on.set(clamp(v) / k);
  });
  return h("span", { class: "sc" }, input, o.suffix ? h("em", {}, o.suffix) : null);
}

/** A property row: label, values, then (for animatable ones) the keyframe buttons. */
export function prow(label: string, ...vals: (HTMLElement | null)[]): HTMLElement {
  return h("div", { class: "f prow" }, h("span", {}, label), h("div", { class: "vals" }, ...vals));
}

/** A section; a title given as [title, tip] gets a small ⓘ whose tooltip explains it. */
export function section(title: string | [string, string], ...children: (HTMLElement | null)[]): HTMLElement {
  const head = typeof title === "string" ? h("h3", {}, title) : h("h3", {}, title[0], info(title[1]));
  return h("section", {}, head, ...children);
}

const FONTS = ["Inter", "Arial", "Helvetica", "Roboto", "Montserrat", "Open Sans", "Poppins", "Segoe UI", "Verdana", "Impact"];

export class Inspector {
  private root = h("div", { class: "insp" });
  private lastKey = "";
  private textFocus: string | null = null;

  constructor(host: HTMLElement, private readonly store: EditorStore, private readonly env: InspectorEnv) {
    host.appendChild(this.root);
  }

  /** Re-renders unless the user is interacting with the inspector itself. */
  render(force = false): void {
    const key = JSON.stringify(this.store.selection);
    // Only a field being edited holds the panel; a focused button must not keep stale closures.
    const a = document.activeElement;
    const focusedInside = !!a && this.root.contains(a) && a.matches("input, textarea, select");
    if (!force && focusedInside && key === this.lastKey) return;
    this.lastKey = key;
    const sel = this.store.selection;
    const p = this.store.project;
    let body: HTMLElement[];
    const clipId = sel?.kind === "clip" ? sel.id : sel?.kind === "transition" ? sel.clipId : undefined;
    this.timeKey = "";
    if (clipId && p.clips.some((c) => c.id === clipId)) body = this.clipPanel(p, p.clips.find((c) => c.id === clipId)!);
    else if (sel?.kind === "subtitle" && p.subtitles.items[sel.index]) body = [...this.subtitlePanel(p, sel.index), ...this.stylePanel(p)];
    else if (sel?.kind === "subtitles") body = [...this.stylePanel(p), ...this.subtitleList(p)];
    else body = this.projectPanel(p);
    this.root.replaceChildren(...body);
    if (this.textFocus) {
      this.root.querySelector<HTMLTextAreaElement>(`[data-focus="${this.textFocus}"]`)?.focus();
      this.textFocus = null;
    }
  }

  private timeKey = "";
  /**
   * The playhead moved: the values of animated properties (and the ◆ state)
   * depend on it, so refresh when the selected clip has keyframes.
   */
  onTime(): void {
    const sel = this.store.selection;
    if (sel?.kind !== "clip") return;
    const c = this.store.project.clips.find((c) => c.id === sel.id);
    if (!c?.keyframes || !Object.values(c.keyframes).some((k) => k?.length)) return;
    const key = String(Math.round(this.env.time() * this.store.project.format.fps));
    if (key === this.timeKey) return;
    // Keep the focus on the same field (e.g. after Enter in "X", then scrubbing).
    const a = document.activeElement as HTMLElement | null;
    const prop = a && this.root.contains(a) ? a.closest<HTMLElement>("[data-prop]")?.dataset.prop : undefined;
    const tag = a?.tagName.toLowerCase();
    this.render(true);
    this.timeKey = key;
    if (prop && tag) this.root.querySelector<HTMLElement>(`[data-prop="${prop}"] ${tag}`)?.focus();
  }

  /** Focus the text box of a subtitle (double click on the timeline). */
  focusSubtitleText(index: number): void {
    this.store.select({ kind: "subtitle", index });
    this.textFocus = "subtext";
    this.render(true);
    this.root.querySelector<HTMLTextAreaElement>(`[data-focus="subtext"]`)?.select();
  }

  // ------------------------------------------------------------ helpers

  private apply(next: Project): void {
    this.store.apply(next);
  }

  /** Number input (commit on change). */
  private num(label: string, value: number | undefined, set: (v: number) => Project, o: { step?: number; min?: number; max?: number; suffix?: string; placeholder?: string } = {}): HTMLElement {
    const input = h("input", { type: "number", value: value === undefined ? "" : fmtSec(value), step: String(o.step ?? 1), placeholder: o.placeholder ?? "" });
    if (o.min !== undefined) input.min = String(o.min);
    if (o.max !== undefined) input.max = String(o.max);
    input.addEventListener("change", () => {
      const v = Number(input.value);
      if (input.value !== "" && Number.isFinite(v)) this.apply(set(v));
    });
    return h("label", { class: "f" }, h("span", {}, label), input, o.suffix ? h("em", {}, o.suffix) : null);
  }

  /** Slider + number box; live preview while dragging, one undo step on release. */
  private slider(label: string, value: number, set: (v: number) => Project, o: { min: number; max: number; step: number; scale?: number; suffix?: string }): HTMLElement {
    const k = o.scale ?? 1;
    const range = h("input", { type: "range", min: String(o.min), max: String(o.max), step: String(o.step), value: String(value * k) });
    const box = h("input", { type: "number", min: String(o.min), max: String(o.max), step: String(o.step), value: String(Math.round(value * k * 100) / 100) });
    let base: Project | null = null;
    range.addEventListener("input", () => {
      base ??= this.store.project;
      box.value = range.value;
      this.store.transient(set(Number(range.value) / k));
    });
    range.addEventListener("change", () => {
      base = null;
      this.store.commit();
    });
    box.addEventListener("change", () => {
      const v = Number(box.value);
      if (Number.isFinite(v)) this.apply(set(v / k));
    });
    return h("label", { class: "f slider" }, h("span", {}, label), range, box, o.suffix ? h("em", {}, o.suffix) : null);
  }

  /**
   * A value you change like in Premiere: drag it sideways (Shift = 10×, Alt = fine),
   * click to type, ↑/↓ to step. Live while dragging, one undo step on release.
   */
  private scrub(value: number, set: (v: number) => Project, o: ScrubOptions = {}): HTMLElement {
    return scrubInput(
      value,
      {
        drag: (v) => this.store.transient(set(v)),
        dragEnd: () => this.store.commit(),
        set: (v) => this.apply(set(v)),
      },
      o,
    );
  }

  /** A property row: label, values, then (for animatable ones) the keyframe buttons. */
  private prow(label: string, ...vals: (HTMLElement | null)[]): HTMLElement {
    return prow(label, ...vals);
  }

  /** A section; a title given as [title, tip] gets a small ⓘ whose tooltip explains it. */
  private section(title: string | [string, string], ...children: (HTMLElement | null)[]): HTMLElement {
    return section(title, ...children);
  }

  private color(label: string, value: string, set: (v: string) => Project): HTMLElement {
    const input = h("input", { type: "color", value: value.toLowerCase() });
    const hex = h("input", { type: "text", value: value.toUpperCase(), class: "hex", maxLength: 7 });
    input.addEventListener("change", () => this.apply(set(input.value.toUpperCase())));
    hex.addEventListener("change", () => {
      const v = hex.value.trim().toUpperCase();
      if (/^#?[0-9A-F]{6}$/.test(v)) this.apply(set(v.startsWith("#") ? v : `#${v}`));
    });
    return h("label", { class: "f" }, h("span", {}, label), input, hex);
  }

  // ------------------------------------------------------------ project

  private projectPanel(p: Project): HTMLElement[] {
    const aspectBtn = (a: "9:16" | "16:9") =>
      h("button", { class: p.format.aspect === a ? "on" : "", onclick: () => this.env.setAspect(a) }, a);
    const nameInput = h("input", { type: "text", value: p.name ?? "" });
    nameInput.addEventListener("change", () => this.apply({ ...structuredClone(p), name: nameInput.value || undefined }));
    return [
      this.section(
        ["Projeto", "Selecione um clipe na timeline ou no preview para editar posição, tamanho e chroma key. Clique em “Legendas” na timeline para o estilo das legendas."],
        h("label", { class: "f" }, h("span", {}, "Nome"), nameInput),
        h("div", { class: "f" }, h("span", {}, "Formato"), h("div", { class: "seg" }, aspectBtn("9:16"), aspectBtn("16:9"))),
        this.num("Quadros/s", p.format.fps, (v) => ({ ...structuredClone(p), format: { ...p.format, fps: Math.max(1, Math.min(120, v)) } }), { step: 1, min: 1, max: 120 }),
        this.color("Fundo", p.format.background, (v) => ({ ...structuredClone(p), format: { ...p.format, background: v } })),
      ),
    ];
  }

  // ------------------------------------------------------------ clip

  private clipPanel(p: Project, c: Clip): HTMLElement[] {
    const media = this.store.media[c.asset];
    const asset = p.assets.find((a) => a.id === c.asset);
    const isImage = (media?.kind ?? asset?.type) === "image";
    const isAudio = (media?.kind ?? asset?.type) === "audio";
    const len = (() => {
      try {
        return lengthOf(c, this.store.media, p.assets);
      } catch {
        return 0;
      }
    })();
    const up = (patch: Partial<Clip>) => updateClip(this.store.project, c.id, patch);
    const t = c.transform;
    const frame = frameSize(p);

    // Header: the name is edited in place; type and size underneath.
    const nameInput = h("input", { type: "text", class: "insp-name", value: c.name ?? "", placeholder: asset?.name ?? c.asset, "data-tip": "Nome do clipe" });
    nameInput.addEventListener("change", () => this.apply(up({ name: nameInput.value || undefined })));
    nameInput.addEventListener("keydown", (e: KeyboardEvent) => e.key === "Enter" && nameInput.blur());
    const header = h(
      "div",
      { class: "insp-head" },
      nameInput,
      h("div", { class: "sub" }, `${isImage ? "imagem" : isAudio ? "áudio" : asset?.type === "hyperframes" ? "animação" : "vídeo"}${media?.width ? ` · ${media.width}×${media.height}` : ""} · ${c.id}`),
    );

    // Time: three values side by side.
    const tcell = (label: string, el: HTMLElement) => h("div", { class: "tcell" }, h("label", {}, label), el);
    const timeSec = h(
      "section",
      { class: "tgrid" },
      tcell("Início", this.scrub(c.start, (v) => up({ start: Math.max(0, v) }), { step: 1 / p.format.fps, min: 0, digits: 2, suffix: "s", tip: "Onde o clipe começa na timeline" })),
      isImage ? null : tcell("Entrada", this.scrub(c.in, (v) => up({ in: Math.max(0, v) }), { step: 1 / p.format.fps, min: 0, digits: 2, suffix: "s", tip: "De onde ele começa dentro do arquivo" })),
      tcell("Duração", this.scrub(len, (v) => trimEnd(this.store.project, this.store.media, c.id, c.start + Math.max(0.04, v)), { step: 1 / p.format.fps, min: 0.04, digits: 2, suffix: "s" })),
    );

    const fitSel = h(
      "select",
      { class: "mini", "data-tip": "Como o clipe cabe no quadro antes do zoom" },
      ...(["contain", "cover", "fill", "none"] as const).map((f) =>
        h("option", { value: f, selected: t.fit === f }, { contain: "Inteiro", cover: "Preencher", fill: "Esticar", none: "Original" }[f]),
      ),
    );
    fitSel.addEventListener("change", () => this.apply(up({ transform: { fit: fitSel.value as Clip["transform"]["fit"] } as never })));

    const quick = (icon: string, tip: string, tr: Partial<Clip["transform"]>, reset = false) =>
      iconButton(icon, tip, () => this.apply(updateClip(up({ transform: tr as never }), c.id, reset ? { keyframes: undefined } : {})), { cls: "sm flat" });

    // Animatable properties show their value at the playhead; with the stopwatch on, edits add keyframes.
    const local = this.env.time() - c.start;
    const val = (prop: Animatable) => propValue(c, prop, local, frame);
    // The playhead may have moved since this panel was drawn: use its time when the edit happens.
    const setAt = (prop: Animatable) => (v: number) => setPropAt(this.store.project, c.id, prop, this.env.time() - c.start, v);
    const transformSec = isAudio
      ? null
      : this.section(
          [
            "Movimento",
            "Arraste os números para os lados para mudar (Shift: 10×), ou clique para digitar. O relógio anima a propriedade: cada mudança vira um keyframe no cursor; o losango põe ou tira o keyframe do cursor (Alt+K em todas) e as setas pulam entre eles ([ e ]). No preview, arraste o clipe, os cantos (zoom) e a alça de cima (rotação).",
          ],
          this.animated(c, ["x", "y"], local, this.prow("Posição", this.scrub(val("x"), setAt("x"), { suffix: "X", tip: "X do centro (px)" }), this.scrub(val("y"), setAt("y"), { suffix: "Y", tip: "Y do centro (px)" }))),
          this.animated(c, "scale", local, this.prow("Zoom", this.scrub(val("scale"), (v) => setAt("scale")(v), { scale: 100, min: 1, max: 1000, suffix: "%" }))),
          this.animated(c, "rotation", local, this.prow("Rotação", this.scrub(val("rotation"), setAt("rotation"), { min: -3600, max: 3600, suffix: "°" }))),
          this.animated(c, "opacity", local, this.prow("Opacidade", this.scrub(val("opacity"), setAt("opacity"), { scale: 100, min: 0, max: 100, suffix: "%" }))),
          this.easeRow(c, local),
          h(
            "div",
            { class: "f prow" },
            h("span", {}, "Encaixe"),
            h(
              "div",
              { class: "vals" },
              fitSel,
              quick("dot", "Centralizar", { x: undefined, y: undefined }),
              quick("fit", "Preencher a tela (corta o excesso)", { fit: "cover", scale: 1, x: undefined, y: undefined, rotation: 0 }),
              quick("refresh", "Resetar: inteiro, 100%, centro, sem rotação (tira as animações)", { fit: isImage ? "none" : "contain", scale: 1, x: undefined, y: undefined, rotation: 0, opacity: 1 }, true),
            ),
          ),
        );

    const transitionSec = isAudio ? null : this.transitionSection(c, len);

    const chromaSec = isAudio ? null : this.chromaSection(c, up);

    const audioSec =
      isImage || (media && !media.hasAudio)
        ? null
        : this.section(
            ["Áudio", "O fade do som é independente do dissolve: na timeline, arraste as bolinhas nos cantos de cima da onda. O volume aceita keyframes (relógio ao lado)."],
            this.animated(
              c,
              "volume",
              local,
              this.prow(
                "Volume",
                this.scrub(val("volume"), setAt("volume"), { scale: 100, min: 0, max: 400, suffix: "%" }),
                iconButton(c.audio.muted ? "mute" : "volume", c.audio.muted ? "Ativar o som" : "Silenciar", () => this.apply(up({ audio: { muted: !c.audio.muted } as never })), {
                  cls: `sm flat${c.audio.muted ? " on" : ""}`,
                }),
              ),
            ),
            this.prow(
              "Fade",
              this.scrub(c.audio.fadeIn ?? 0, (v) => setAudioFade(this.store.project, this.store.media, c.id, "in", v), { step: 0.05, digits: 2, min: 0, suffix: "s ↗", tip: "Fade in do som" }),
              this.scrub(c.audio.fadeOut ?? 0, (v) => setAudioFade(this.store.project, this.store.media, c.id, "out", v), { step: 0.05, digits: 2, min: 0, suffix: "s ↘", tip: "Fade out do som" }),
            ),
          );

    const varsSec = asset?.type === "hyperframes" ? this.variablesSection(c, media?.hyperframes?.variables ?? []) : null;

    const danger = h("div", { class: "row end" }, h("button", { class: "btn sm danger", onclick: () => this.apply(deleteClip(this.store.project, c.id)) }, "Excluir clipe"));
    return [header, timeSec, varsSec!, transformSec!, transitionSec!, chromaSec!, audioSec!, danger].filter(Boolean);
  }

  private varTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * "Textos / Variáveis" of an animation clip: one field per variable the
   * composition declares. Typing shows at once in the preview (transient)
   * and becomes one undo step after a pause or when the field loses focus.
   */
  private variablesSection(c: Clip, decls: VariableDecl[]): HTMLElement {
    const tip =
      "Textos e valores que esta animação deixa trocar por clipe (variáveis declaradas no HTML). Vazio usa o padrão da animação. Para criar: abra a animação (duplo clique) e digite $nome no texto.";
    if (!decls.length)
      return this.section(["Textos / Variáveis", tip], h("p", { class: "hint" }, "Esta animação não tem textos editáveis. Abra a animação (duplo clique no clipe) e digite $nome num texto para criar um."));
    const commit = () => {
      clearTimeout(this.varTimer);
      this.varTimer = undefined;
      this.store.commit();
    };
    // The panel is not redrawn while a field has the focus: mark the row here.
    const mark = (id: string, custom: boolean) => {
      const row = this.root.querySelector<HTMLElement>(`[data-var-row="${id}"]`);
      row?.classList.toggle("custom", custom);
      const btn = row?.querySelector<HTMLButtonElement>(".var-reset");
      if (btn) {
        btn.disabled = !custom;
        btn.classList.toggle("off", !custom);
      }
    };
    const live = (id: string, v: VariableValue | undefined, settle = 700) => {
      this.store.transient(setClipVariable(this.store.project, c.id, id, v));
      mark(id, v !== undefined);
      clearTimeout(this.varTimer);
      this.varTimer = setTimeout(commit, settle);
    };
    const set = (id: string, v: VariableValue | undefined) => {
      clearTimeout(this.varTimer);
      this.varTimer = undefined;
      this.store.transient(setClipVariable(this.store.project, c.id, id, v));
      this.store.commit();
    };
    const rows = decls.map((d) => {
      const cur = c.variables?.[d.id];
      const custom = cur !== undefined;
      const label = d.label ?? d.id;
      const def = d.default;
      const reset = iconButton("refresh", `Voltar ao padrão${def !== undefined ? ` (${String(def)})` : ""}`, () => set(d.id, undefined), { cls: `sm flat var-reset${custom ? "" : " off"}`, disabled: !custom });
      let field: HTMLElement;
      if (d.type === "boolean") {
        const cb = h("input", { type: "checkbox", checked: custom ? cur === true : def === true });
        cb.addEventListener("change", () => set(d.id, cb.checked === (def === true) ? undefined : cb.checked));
        field = cb;
      } else if (d.type === "enum") {
        const sel = h("select", { class: "mini" }, ...(d.options ?? []).map((o) => h("option", { value: o.value, selected: (custom ? cur : def) === o.value }, o.label ?? o.value)));
        sel.addEventListener("change", () => set(d.id, sel.value === def ? undefined : sel.value));
        field = sel;
      } else if (d.type === "color") {
        const value = String(custom ? cur : (def ?? "#000000"));
        const pick = h("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "#000000" });
        const hex = h("input", { type: "text", class: "hex", value, placeholder: def === undefined ? "" : String(def), maxLength: 32 });
        pick.addEventListener("input", () => ((hex.value = pick.value.toUpperCase()), live(d.id, hex.value)));
        pick.addEventListener("change", commit);
        hex.addEventListener("change", () => set(d.id, hex.value.trim() ? hex.value.trim() : undefined));
        field = h("span", { class: "var-color" }, pick, hex);
      } else if (d.type === "number") {
        const n = h("input", { type: "number", value: custom ? String(cur) : "", placeholder: def === undefined ? "" : String(def), step: String(d.step ?? "any") });
        if (d.min !== undefined) n.min = String(d.min);
        if (d.max !== undefined) n.max = String(d.max);
        n.addEventListener("input", () => {
          const v = coerceValue(d, n.value);
          live(d.id, n.value.trim() === "" || v === null ? undefined : v);
        });
        n.addEventListener("change", commit);
        field = n;
      } else {
        const multi = (typeof def === "string" && def.includes("\n")) || (typeof cur === "string" && cur.includes("\n"));
        const t = multi ? h("textarea", { rows: 2 }) : h("input", { type: "text" });
        t.value = custom ? String(cur) : "";
        t.placeholder = d.placeholder ?? (def === undefined ? "" : String(def));
        if (d.maxLength) t.maxLength = d.maxLength;
        t.addEventListener("input", () => live(d.id, t.value === "" ? undefined : t.value));
        t.addEventListener("change", commit);
        if (t instanceof HTMLInputElement) t.addEventListener("keydown", (e: KeyboardEvent) => e.key === "Enter" && t.blur());
        field = t;
      }
      field.dataset.var = d.id;
      const row = h("div", { class: `f var-row${custom ? " custom" : ""}` }, h("span", { "data-tip": `${d.id} · ${d.type}` }, label), field, reset);
      row.dataset.varRow = d.id;
      return row;
    });
    return this.section(["Textos / Variáveis", tip], ...rows);
  }

  /** Adds the stopwatch and keyframe buttons to a property row. */
  private animated(c: Clip, props: Animatable | Animatable[], local: number, row: HTMLElement): HTMLElement {
    const frame = frameSize(this.store.project);
    const list = Array.isArray(props) ? props : [props];
    const prop = list.join("");
    const times = [...new Set(list.flatMap((pr) => keyframeTimes(c, pr)))].sort((a, b) => a - b);
    const on = times.length > 0;
    const half = 0.5 / this.store.project.format.fps;
    const here = times.some((t) => Math.abs(t - local) <= half);
    const prev = [...times].reverse().find((t) => t < local - half);
    const next = times.find((t) => t > local + half);
    const btn = (name: string, tip: string, fn: () => void, cls = "", disabled = false, key?: string) =>
      iconButton(name, tip, (e) => (e.preventDefault(), fn()), { cls: `sm kf ${cls}`, disabled, key });
    row.classList.add("anim");
    if (on) row.classList.add("animated");
    row.dataset.prop = prop;
    row.append(
      h(
        "span",
        { class: "kfs" },
        btn("stopwatch", on ? "Desligar a animação (mantém o valor atual)" : "Animar esta propriedade (cria um keyframe no cursor)", () =>
          this.apply(list.reduce((p, pr) => setAnimated(p, c.id, pr, local, !on, frame), this.store.project)), on ? "on watch" : "watch"),
        on ? btn("keyPrev", "Keyframe anterior", () => this.env.seek(c.start + prev!), "flat", prev === undefined, "[") : null,
        on ? btn("keyframe", here ? "Remover o keyframe do cursor" : "Adicionar keyframe no cursor", () => this.apply(list.reduce((p, pr) => toggleKeyframe(p, c.id, pr, local, frame), this.store.project)), here ? "on dia" : "flat dia", false, "Alt+K") : null,
        on ? btn("keyNext", "Próximo keyframe", () => this.env.seek(c.start + next!), "flat", next === undefined, "]") : null,
      ),
    );
    return row;
  }

  /** Interpolation of the keyframes under the playhead (applies to the segment that starts there). */
  private easeRow(c: Clip, local: number): HTMLElement | null {
    const half = 0.5 / this.store.project.format.fps;
    const props = (Object.keys(c.keyframes ?? {}) as Animatable[]).filter((pr) => c.keyframes![pr]!.some((k) => Math.abs(k.t - local) <= half));
    if (!props.length) return null;
    const current = c.keyframes![props[0]]!.find((k) => Math.abs(k.t - local) <= half)!.ease;
    const sel = h(
      "select",
      {},
      ...(["linear", "ease", "easeIn", "easeOut", "hold"] as const).map((e) =>
        h("option", { value: e, selected: e === current }, { linear: "Linear", ease: "Suave", easeIn: "Acelerando", easeOut: "Desacelerando", hold: "Salto" }[e]),
      ),
    );
    sel.addEventListener("change", () => {
      let next = this.store.project;
      for (const pr of props) next = setKeyframeEase(next, c.id, pr, local, sel.value as Ease);
      this.apply(next);
    });
    sel.classList.add("mini");
    sel.dataset.tip = "Como o movimento vai deste keyframe até o próximo";
    return this.prow("Curva", sel);
  }

  private transitionSection(c: Clip, len: number): HTMLElement {
    const row = (side: "in" | "out") => {
      const tr = side === "in" ? c.transitionIn : c.transitionOut;
      const label = side === "in" ? "Entrada" : "Saída";
      if (!tr) {
        return this.prow(
          label,
          h("button", { class: "btn sm flat btn-ico add-tr", "data-tip": "Pôr um dissolve de 1 s (Ctrl+D)", onclick: () => this.env.addDissolve(c.id, side) }, inlineIcon("plus", 12), "Dissolve"),
        );
      }
      const kind = tr.cross
        ? inlineIcon("dissolve", 14, "Fusão com o clipe encostado")
        : inlineIcon(side === "in" ? "fadeIn" : "fadeOut", 14, side === "in" ? "Aparece do transparente" : "Some no transparente");
      return this.prow(
        label,
        kind,
        this.scrub(tr.duration, (v) => setTransition(this.store.project, c.id, side, v), { step: 0.05, digits: 2, min: 0.04, max: Math.max(0.04, len), suffix: "s" }),
        iconButton("close", "Remover a transição", () => this.apply(setTransition(this.store.project, c.id, side, undefined)), { cls: "sm flat" }),
      );
    };
    const sec = this.section(
      [
        "Transições",
        "Sozinho, o dissolve faz o clipe aparecer ou sumir do transparente. Para a fusão entre dois clipes encostados, arraste o Dissolve até o corte entre eles ou use Ctrl+D. Um dissolve que já existe não vira fusão só por encostar outro clipe.",
      ],
      row("in"),
      row("out"),
    );
    sec.querySelector("h3")!.append(
      h("span", { class: "dz-chip sm", "data-tip": "Arraste até o início, o fim ou o corte entre dois clipes na timeline", onpointerdown: (e: PointerEvent) => this.env.dragDissolve(e) }, inlineIcon("dissolve", 12), "Dissolve"),
    );
    return sec;
  }

  private chromaSection(c: Clip, up: (patch: Partial<Clip>) => Project): HTMLElement {
    const key = c.chromaKey;
    const enabled = !!key?.enabled;
    const color = resolveKeyColor(key?.color ?? "green");
    const set = (patch: Partial<NonNullable<Clip["chromaKey"]>>) =>
      up({ chromaKey: { enabled: true, color: key?.color ?? "green", similarity: key?.similarity ?? 0.15, blend: key?.blend ?? 0.08, ...patch } as never });

    const toggle = h("input", { type: "checkbox", checked: enabled });
    toggle.addEventListener("change", () => {
      if (toggle.checked) this.apply(set({ enabled: true }));
      else this.apply(key ? up({ chromaKey: { enabled: false } as never }) : this.store.project);
    });

    const presets = h(
      "div",
      { class: "presets" },
      ...(Object.entries(CHROMA_PRESETS) as [keyof typeof CHROMA_PRESETS, string][]).map(([name, hex]) =>
        h(
          "button",
          {
            class: `swatch${enabled && color === hex ? " on" : ""}`,
            title: `${{ green: "Verde puro", blue: "Azul puro", magenta: "Magenta" }[name]} (${hex})`,
            onclick: () => this.apply(set({ color: name })),
          },
          h("i", { style: { background: hex } }),
          { green: "Verde", blue: "Azul", magenta: "Magenta" }[name],
        ),
      ),
    );

    const picker = h("input", { type: "color", value: color.toLowerCase(), title: "Escolher qualquer cor (RGB)" });
    picker.addEventListener("change", () => this.apply(set({ color: picker.value.toUpperCase() })));
    const hex = h("input", { type: "text", class: "hex", value: color, maxLength: 7 });
    hex.addEventListener("change", () => {
      const v = hex.value.trim().toUpperCase();
      if (/^#?[0-9A-F]{6}$/.test(v)) this.apply(set({ color: v.startsWith("#") ? v : `#${v}` }));
    });
    const rgb = parseInt(color.slice(1), 16);
    const rgbText = h("em", {}, `RGB ${(rgb >> 16) & 255}, ${(rgb >> 8) & 255}, ${rgb & 255}`);
    const dropper = h(
      "button",
      {
        class: "btn sm",
        title: "Clique no preview, sobre o fundo a remover",
        onclick: () => {
          dropper.textContent = "Clique no preview…";
          this.env.pickColor((picked) => this.apply(set({ color: picked })));
        },
      },
      "Conta-gotas",
    );

    return this.section(
      ["Chroma key", "Aumente a tolerância se sobrar fundo; diminua se o recorte comer a imagem. A suavidade deixa a borda mais macia."],
      h("label", { class: "f check" }, toggle, h("span", {}, "Remover uma cor de fundo")),
      enabled
        ? h(
            "div",
            {},
            presets,
            h("div", { class: "f" }, h("span", {}, "Cor"), picker, hex, dropper),
            h("div", { class: "f" }, h("span", {}), rgbText),
            this.slider("Tolerância", key!.similarity, (v) => set({ similarity: Math.max(0.01, Math.min(1, v)) }), { min: 1, max: 100, step: 1, scale: 100, suffix: "%" }),
            this.slider("Suavidade", key!.blend, (v) => set({ blend: Math.max(0, Math.min(1, v)) }), { min: 0, max: 100, step: 1, scale: 100, suffix: "%" }),
          )
        : null,
    );
  }

  // ------------------------------------------------------------ subtitles

  private subtitlePanel(p: Project, index: number): HTMLElement[] {
    const it = p.subtitles.items[index];
    const ta = h("textarea", { rows: 3, "data-focus": "subtext" }) as HTMLTextAreaElement;
    ta.value = it.text;
    let base: Project | null = null;
    ta.addEventListener("input", () => {
      base ??= this.store.project;
      this.store.transient(updateSubtitle(base, index, { text: ta.value }));
    });
    ta.addEventListener("change", () => {
      base = null;
      this.store.commit();
    });
    const own = it.x !== undefined || it.y !== undefined;
    const st = p.subtitles.style;
    const frame = frameSize(p);
    const ownToggle = h("input", { type: "checkbox", checked: own });
    ownToggle.addEventListener("change", () =>
      this.apply(
        ownToggle.checked
          ? updateSubtitle(this.store.project, index, { x: st.x ?? frame.width / 2, y: st.y ?? frame.height * 0.8 })
          : updateSubtitle(this.store.project, index, { x: undefined, y: undefined }),
      ),
    );
    return [
      h("div", { class: "insp-head" }, h("div", { class: "title" }, `Legenda ${index + 1}`), h("div", { class: "sub" }, it.clip ? "vinculada ao vídeo" : "solta")),
      this.section(
        ["Texto", "Duplo clique na legenda do preview também edita o texto; arraste-a no preview para mudar a posição."],
        ta,
        h(
          "div",
          { class: "tgrid" },
          h("div", { class: "tcell" }, h("label", {}, "Início"), this.scrub(it.start, (v) => updateSubtitle(this.store.project, index, { start: Math.max(0, v) }), { step: 1 / p.format.fps, digits: 2, min: 0, suffix: "s" })),
          h("div", { class: "tcell" }, h("label", {}, "Fim"), this.scrub(it.end, (v) => updateSubtitle(this.store.project, index, { end: v }), { step: 1 / p.format.fps, digits: 2, min: 0, suffix: "s" })),
          h("div", { class: "tcell go" }, iconButton("toStart", "Ir para a legenda", () => this.env.seek(it.start + 0.001), { cls: "sm flat" })),
        ),
        h("label", { class: "f check" }, ownToggle, h("span", {}, "Posição própria (só esta legenda)")),
        own
          ? this.prow(
              "Posição",
              this.scrub(it.x ?? frame.width / 2, (v) => updateSubtitle(this.store.project, index, { x: v }), { suffix: "X" }),
              this.scrub(it.y ?? frame.height * 0.8, (v) => updateSubtitle(this.store.project, index, { y: v }), { suffix: "Y", tip: "Base do texto (px)" }),
            )
          : null,
      ),
    ];
  }

  private stylePanel(p: Project): HTMLElement[] {
    const st = p.subtitles.style;
    const frame = frameSize(p);
    const setStyle = (patch: Partial<typeof st>) => {
      const next = structuredClone(this.store.project);
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete (next.subtitles.style as Record<string, unknown>)[k];
        else (next.subtitles.style as Record<string, unknown>)[k] = v;
      }
      return next;
    };
    const font = h("input", { type: "text", value: st.fontFamily, list: "font-list" });
    font.addEventListener("change", () => font.value.trim() && this.apply(setStyle({ fontFamily: font.value.trim() })));
    const fontList = h("datalist", { id: "font-list" }, ...FONTS.map((f) => h("option", { value: f })));
    const alignSel = h("select", {}, ...(["left", "center", "right"] as const).map((a) => h("option", { value: a, selected: st.align === a }, { left: "Esquerda", center: "Centro", right: "Direita" }[a])));
    alignSel.addEventListener("change", () => this.apply(setStyle({ align: alignSel.value as typeof st.align })));
    const check = (label: string, value: boolean, fn: (v: boolean) => Project) =>
      h("label", { class: "f check" }, h("input", { type: "checkbox", checked: value, onchange: (e: Event) => this.apply(fn((e.target as HTMLInputElement).checked)) }), h("span", {}, label));

    const reset = h(
      "button",
      {
        class: "btn sm",
        "data-tip": "Work Sans, texto branco com contorno escuro, animação Destaque com a palavra falada em laranja, acima de 65% da altura",
        onclick: () => this.apply(setStyle(defaultCaptionStyle(frame.width, frame.height))),
      },
      "Estilo padrão",
    );
    const anim = CAPTION_ANIMATIONS.find((a) => a.id === st.animation);

    return [
      this.section(
        [
          "Estilo das legendas",
          "A animação vale só para as legendas de uma transcrição (com o tempo de cada palavra): escolha e ajuste na tela da transcrição (botão direito no clipe › Editar transcrição). Arraste a legenda no preview para mudar a posição de todas.",
        ],
        h("div", { class: "f" }, h("span", {}, "Animação"), h("span", { class: "val" }, anim ? anim.label : "Nenhuma"), reset),
        h("label", { class: "f" }, h("span", {}, "Fonte"), font, fontList),
        this.slider("Tamanho", st.fontSize, (v) => setStyle({ fontSize: Math.max(8, v) }), { min: 16, max: 200, step: 1, suffix: "px" }),
        h("div", { class: "row" }, check("Negrito", st.bold, (v) => setStyle({ bold: v })), check("Itálico", st.italic, (v) => setStyle({ italic: v }))),
        this.color("Cor do texto", st.color, (v) => setStyle({ color: v })),
        this.color("Contorno", st.outlineColor, (v) => setStyle({ outlineColor: v })),
        this.slider("Espessura", st.outlineWidth, (v) => setStyle({ outlineWidth: Math.max(0, v) }), { min: 0, max: 20, step: 0.5, suffix: "px" }),
        check("Caixa atrás do texto", !!st.backgroundColor, (v) => setStyle({ backgroundColor: v ? "#000000" : undefined })),
        st.backgroundColor ? this.color("Cor da caixa", st.backgroundColor, (v) => setStyle({ backgroundColor: v })) : null,
        st.backgroundColor ? this.slider("Opacidade caixa", st.backgroundOpacity, (v) => setStyle({ backgroundOpacity: v }), { min: 0, max: 100, step: 1, scale: 100, suffix: "%" }) : null,
        h("div", { class: "f" }, h("span", {}, "Alinhamento"), alignSel),
        this.num("X", st.x ?? frame.width / 2, (v) => setStyle({ x: v }), { suffix: "px" }),
        this.num("Y (base)", st.y ?? Math.round(frame.height * 0.8), (v) => setStyle({ y: v }), { suffix: "px" }),
        this.num("Largura máx.", st.maxWidth ?? Math.round(frame.width * 0.85), (v) => setStyle({ maxWidth: Math.max(50, v) }), { suffix: "px" }),
      ),
    ];
  }

  private subtitleList(p: Project): HTMLElement[] {
    const file = h("input", { type: "file", accept: ".srt,text/plain", style: { display: "none" } });
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        const items = parseSrt(await f.text());
        if (!items.length) throw new Error("nenhuma legenda encontrada no arquivo");
        if (p.subtitles.items.length && !confirm(`Substituir as ${p.subtitles.items.length} legendas atuais por ${items.length} do arquivo?`)) return;
        const next = structuredClone(this.store.project);
        next.subtitles.items = items;
        next.subtitles.source = f.name;
        this.apply(next);
      } catch (e) {
        alert(`Não foi possível ler o SRT: ${(e as Error).message}`);
      }
    });
    const exportSrt = () => {
      const blob = new Blob([toSrt(p.subtitles.items)], { type: "text/plain" });
      const a = h("a", { href: URL.createObjectURL(blob), download: `${p.name ?? "legendas"}.srt` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const list = h(
      "ol",
      { class: "sublist" },
      ...p.subtitles.items.map((it, i) =>
        h(
          "li",
          {
            onclick: () => {
              this.env.seek(it.start + 0.001);
              this.store.select({ kind: "subtitle", index: i });
            },
          },
          h("b", {}, `${fmtSec(it.start)}s`),
          ` ${it.text.replace(/\n/g, " / ")}`,
        ),
      ),
    );
    return [
      this.section(
        `Legendas (${p.subtitles.items.length})`,
        h(
          "div",
          { class: "row" },
          h("button", { class: "btn sm", onclick: () => file.click() }, "Importar SRT…"),
          h("button", { class: "btn sm", onclick: exportSrt, disabled: !p.subtitles.items.length }, "Exportar SRT"),
          file,
        ),
        list,
      ),
    ];
  }
}
