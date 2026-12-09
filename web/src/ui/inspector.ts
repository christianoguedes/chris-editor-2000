/**
 * Inspector: properties of the current selection.
 *  - nothing selected → project (format, fps, background)
 *  - a clip          → time, position/size, chroma key, audio
 *  - a subtitle      → its text, times and position + shared subtitle style
 *  - "Legendas" head → style, SRT import/export, list of items
 *
 * Sliders update live (transient) and become one undo step on release.
 */
import { ufcatCaptionStyle } from "../../../src/core/captions.js";
import {
  deleteClip, keyframeTimes, lengthOf, propValue, setAnimated, setKeyframeEase, setPropAt, setTransition, toggleKeyframe, trimEnd, updateClip, updateSubtitle,
} from "../../../src/core/edit.js";
import { parseSrt, toSrt } from "../../../src/core/srt.js";
import { CHROMA_PRESETS, frameSize, resolveKeyColor, type Animatable, type Clip, type Ease, type Project } from "../../../src/schema/project.js";
import type { EditorStore } from "../state/store.js";
import { fmtSec, h } from "./dom.js";
import { iconButton, inlineIcon } from "./icons.js";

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

  private section(title: string, ...children: (HTMLElement | null)[]): HTMLElement {
    return h("section", {}, h("h3", {}, title), ...children);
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
        "Projeto",
        h("label", { class: "f" }, h("span", {}, "Nome"), nameInput),
        h("div", { class: "f" }, h("span", {}, "Formato"), h("div", { class: "seg" }, aspectBtn("9:16"), aspectBtn("16:9"))),
        this.num("Quadros/s", p.format.fps, (v) => ({ ...structuredClone(p), format: { ...p.format, fps: Math.max(1, Math.min(120, v)) } }), { step: 1, min: 1, max: 120 }),
        this.color("Fundo", p.format.background, (v) => ({ ...structuredClone(p), format: { ...p.format, background: v } })),
      ),
      h("p", { class: "hint" }, "Selecione um clipe na timeline ou no preview para editar posição, tamanho e chroma key. Clique em “Legendas” na timeline para o estilo das legendas."),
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

    const nameInput = h("input", { type: "text", value: c.name ?? "", placeholder: asset?.name ?? c.asset });
    nameInput.addEventListener("change", () => this.apply(up({ name: nameInput.value || undefined })));

    const header = h(
      "div",
      { class: "insp-head" },
      h("div", { class: "title" }, c.name ?? asset?.name ?? c.asset),
      h("div", { class: "sub" }, `${c.id} · ${isImage ? "imagem" : isAudio ? "áudio" : "vídeo"}${media ? ` · ${media.width}×${media.height}` : ""}`),
    );

    const timeSec = this.section(
      "Tempo",
      h("label", { class: "f" }, h("span", {}, "Nome"), nameInput),
      this.num("Início", c.start, (v) => up({ start: Math.max(0, v) }), { step: 0.1, min: 0, suffix: "s" }),
      isImage ? null : this.num("Entrada no arquivo", c.in, (v) => up({ in: Math.max(0, v) }), { step: 0.1, min: 0, suffix: "s" }),
      this.num("Duração", len, (v) => trimEnd(this.store.project, this.store.media, c.id, c.start + Math.max(0.04, v)), { step: 0.1, min: 0.04, suffix: "s" }),
    );

    const fitSel = h(
      "select",
      {},
      ...(["contain", "cover", "fill", "none"] as const).map((f) =>
        h("option", { value: f, selected: t.fit === f }, { contain: "Encaixar (inteiro)", cover: "Preencher (cortar)", fill: "Esticar", none: "Tamanho original" }[f]),
      ),
    );
    fitSel.addEventListener("change", () => this.apply(up({ transform: { fit: fitSel.value as Clip["transform"]["fit"] } as never })));

    const quick = (label: string, title: string, tr: Partial<Clip["transform"]>) =>
      h("button", { class: "btn sm", title, onclick: () => this.apply(updateClip(up({ transform: tr as never }), c.id, label === "Resetar" ? { keyframes: undefined } : {})) }, label);

    // Animatable properties show their value at the playhead; with the stopwatch on, edits add keyframes.
    const local = this.env.time() - c.start;
    const val = (prop: Animatable) => propValue(c, prop, local, frame);
    // The playhead may have moved since this panel was drawn: use its time when the edit happens.
    const setAt = (prop: Animatable) => (v: number) => setPropAt(this.store.project, c.id, prop, this.env.time() - c.start, v);
    const transformSec = isAudio
      ? null
      : this.section(
          "Posição e tamanho",
          h("div", { class: "f" }, h("span", {}, "Encaixe"), fitSel),
          this.animated(c, "scale", local, this.slider("Zoom", val("scale"), (v) => setAt("scale")(Math.max(0.01, v)), { min: 5, max: 400, step: 1, scale: 100, suffix: "%" })),
          this.animated(c, "x", local, this.num("X (centro)", val("x"), setAt("x"), { step: 1, suffix: "px" })),
          this.animated(c, "y", local, this.num("Y (centro)", val("y"), setAt("y"), { step: 1, suffix: "px" })),
          this.animated(c, "rotation", local, this.slider("Rotação", val("rotation"), setAt("rotation"), { min: -180, max: 180, step: 1, suffix: "°" })),
          this.animated(c, "opacity", local, this.slider("Opacidade", val("opacity"), (v) => setAt("opacity")(Math.max(0, Math.min(1, v))), { min: 0, max: 100, step: 1, scale: 100, suffix: "%" })),
          this.easeRow(c, local),
          h(
            "div",
            { class: "row" },
            quick("Centralizar", "Volta o clipe para o centro do quadro", { x: undefined, y: undefined }),
            quick("Preencher tela", "Cobre o quadro inteiro, cortando o excesso", { fit: "cover", scale: 1, x: undefined, y: undefined, rotation: 0 }),
            quick("Resetar", "Encaixar inteiro, 100%, centro, sem rotação (tira as animações)", { fit: isImage ? "none" : "contain", scale: 1, x: undefined, y: undefined, rotation: 0, opacity: 1 }),
          ),
          h("p", { class: "hint hint-ico" }, inlineIcon("stopwatch", 13), " liga a animação da propriedade: cada mudança vira um keyframe no cursor. ", inlineIcon("keyframe", 13), " adiciona ou remove o keyframe no cursor (Alt+K em todas); as setas pulam entre keyframes ([ e ])."),
        );

    const transitionSec = isAudio ? null : this.transitionSection(c, len);

    const chromaSec = isAudio ? null : this.chromaSection(c, up);

    const audioSec =
      isImage || (media && !media.hasAudio)
        ? null
        : this.section(
            "Áudio",
            this.slider("Volume", c.audio.volume, (v) => up({ audio: { volume: Math.max(0, Math.min(4, v)) } as never }), { min: 0, max: 200, step: 1, scale: 100, suffix: "%" }),
            h(
              "label",
              { class: "f check" },
              h("input", { type: "checkbox", checked: c.audio.muted, onchange: (e: Event) => this.apply(up({ audio: { muted: (e.target as HTMLInputElement).checked } as never })) }),
              h("span", {}, "Sem som"),
            ),
          );

    const danger = h("div", { class: "row end" }, h("button", { class: "btn sm danger", onclick: () => this.apply(deleteClip(this.store.project, c.id)) }, "Excluir clipe"));
    return [header, timeSec, transformSec!, transitionSec!, chromaSec!, audioSec!, danger].filter(Boolean);
  }

  /** Adds the stopwatch and keyframe buttons to a property row. */
  private animated(c: Clip, prop: Animatable, local: number, row: HTMLElement): HTMLElement {
    const frame = frameSize(this.store.project);
    const times = keyframeTimes(c, prop);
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
          this.apply(setAnimated(this.store.project, c.id, prop, local, !on, frame)), on ? "on watch" : "watch"),
        on ? btn("keyPrev", "Keyframe anterior", () => this.env.seek(c.start + prev!), "flat", prev === undefined, "[") : null,
        on ? btn("keyframe", here ? "Remover o keyframe do cursor" : "Adicionar keyframe no cursor", () => this.apply(toggleKeyframe(this.store.project, c.id, prop, local, frame)), here ? "on dia" : "flat dia", false, "Alt+K") : null,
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
        h("option", { value: e, selected: e === current }, { linear: "Linear", ease: "Suave (entrada e saída)", easeIn: "Acelerando", easeOut: "Desacelerando", hold: "Parado (salto)" }[e]),
      ),
    );
    sel.addEventListener("change", () => {
      let next = this.store.project;
      for (const pr of props) next = setKeyframeEase(next, c.id, pr, local, sel.value as Ease);
      this.apply(next);
    });
    return h("div", { class: "f" }, h("span", {}, "Até o próximo keyframe"), sel);
  }

  private transitionSection(c: Clip, len: number): HTMLElement {
    const row = (side: "in" | "out") => {
      const tr = side === "in" ? c.transitionIn : c.transitionOut;
      const label = side === "in" ? "Entrada" : "Saída";
      if (!tr) {
        return h(
          "div",
          { class: "f" },
          h("span", {}, label),
          h("button", { class: "btn sm btn-ico", onclick: () => this.env.addDissolve(c.id, side) }, inlineIcon("plus", 13), "Dissolve"),
        );
      }
      const input = h("input", { type: "number", step: "0.1", min: "0.04", max: String(Math.max(0.04, len)), value: fmtSec(tr.duration) });
      input.addEventListener("change", () => {
        const v = Number(input.value);
        if (Number.isFinite(v) && v > 0) this.apply(setTransition(this.store.project, c.id, side, v));
      });
      return h(
        "div",
        { class: "f" },
        h("span", {}, `${label}: dissolve`),
        input,
        h("em", {}, "s"),
        iconButton("close", "Remover a transição", () => this.apply(setTransition(this.store.project, c.id, side, undefined)), { cls: "sm flat" }),
      );
    };
    return this.section(
      "Transições",
      row("in"),
      row("out"),
      h(
        "div",
        { class: "row" },
        h("span", { class: "dz-chip", "data-tip": "Arraste até o início ou o fim de um clipe na timeline", onpointerdown: (e: PointerEvent) => this.env.dragDissolve(e) }, inlineIcon("dissolve", 14), "Dissolve"),
        h("span", { class: "hint" }, "arraste para o início ou o fim de um clipe"),
      ),
      h("p", { class: "hint" }, "Encostado em outro clipe da mesma trilha vira cross dissolve no corte; sozinho, aparece/some do transparente. Ctrl+D põe na entrada e na saída do clipe selecionado."),
    );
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
      "Chroma key",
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
            h("p", { class: "hint" }, "Aumente a tolerância se sobrar fundo; diminua se o recorte comer a imagem. A suavidade deixa a borda mais macia."),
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
      h("div", { class: "insp-head" }, h("div", { class: "title" }, `Legenda ${index + 1}`), h("div", { class: "sub" }, "Duplo clique na legenda do preview também edita o texto")),
      this.section(
        "Texto",
        ta,
        this.num("Início", it.start, (v) => updateSubtitle(this.store.project, index, { start: Math.max(0, v) }), { step: 0.1, min: 0, suffix: "s" }),
        this.num("Fim", it.end, (v) => updateSubtitle(this.store.project, index, { end: v }), { step: 0.1, min: 0, suffix: "s" }),
        h("label", { class: "f check" }, ownToggle, h("span", {}, "Posição própria (só esta legenda)")),
        own ? this.num("X", it.x ?? frame.width / 2, (v) => updateSubtitle(this.store.project, index, { x: v }), { suffix: "px" }) : null,
        own ? this.num("Y (base)", it.y ?? frame.height * 0.8, (v) => updateSubtitle(this.store.project, index, { y: v }), { suffix: "px" }) : null,
        h("div", { class: "row" }, h("button", { class: "btn sm", onclick: () => this.env.seek(it.start + 0.001) }, "Ir para a legenda")),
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

    const animSel = h(
      "select",
      {},
      h("option", { value: "none", selected: st.animation === "none" }, "Nenhuma (texto fixo)"),
      h("option", { value: "palavra", selected: st.animation === "palavra" }, "Palavra por palavra"),
    );
    animSel.addEventListener("change", () => this.apply(setStyle({ animation: animSel.value as typeof st.animation })));
    const ufcat = h(
      "button",
      {
        class: "btn sm",
        title: "Work Sans, texto branco com contorno cinza noite, palavra falada em laranja #FC831E, acima de 65% da altura",
        onclick: () => this.apply(setStyle(ufcatCaptionStyle(frame.width, frame.height))),
      },
      "Aplicar estilo UFCAT",
    );

    return [
      this.section(
        "Estilo das legendas",
        h("div", { class: "row" }, ufcat),
        h("div", { class: "f" }, h("span", {}, "Animação"), animSel),
        st.animation === "palavra" ? this.color("Palavra falada", st.highlightColor, (v) => setStyle({ highlightColor: v })) : null,
        st.animation === "palavra"
          ? this.slider("Palavras juntas", st.wordsPerGroup, (v) => setStyle({ wordsPerGroup: Math.round(v) }), { min: 1, max: 12, step: 1 })
          : null,
        st.animation === "palavra"
          ? h("p", { class: "hint" }, "Aqui no editor a legenda aparece parada, com a mesma fonte, tamanho e posição do vídeo final; a animação palavra por palavra é feita só na exportação (Render). Arraste a legenda no preview para mudar a posição e dê duplo clique para trocar o texto. Ela sobe sozinha quando um clipe com papel \"tarja\" está na tela.")
          : null,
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
        h("p", { class: "hint" }, "Dica: arraste a legenda direto no preview para mudar a posição de todas."),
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
