/**
 * The canvas format in the top bar: one button showing the current format;
 * it opens a list of presets (9:16, 4:5, 1:1, 16:9) and a custom size
 * (width × height in px). Closes on a choice, Escape or a click elsewhere.
 */
import { ASPECT_SIZES, frameSize, type Aspect, type Project } from "../../../src/schema/project.js";
import { t } from "../../../src/i18n/index.js";
import { h } from "./dom.js";
import { icon } from "./icons.js";

export interface FormatEnv {
  project(): Project;
  /** A preset (no size) or a custom size. */
  set(aspect: Aspect, size?: { width: number; height: number }): void;
}

const PRESETS: { aspect: Aspect; icon: string; label: () => string }[] = [
  { aspect: "9:16", icon: "portrait", label: () => t("top.vertical") },
  { aspect: "4:5", icon: "portrait45", label: () => t("top.portrait45") },
  { aspect: "1:1", icon: "square", label: () => t("top.square") },
  { aspect: "16:9", icon: "landscape", label: () => t("top.horizontal") },
];
const MIN = 16;
/** A 16 px icon in a span. */
const ico = (name: string) => {
  const s = h("span", { class: "fmt-ico" });
  s.innerHTML = icon(name, 16);
  return s;
};
const MAX = 8192;

export class FormatMenu {
  private readonly btn: HTMLButtonElement;
  private pop: HTMLElement | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly env: FormatEnv,
  ) {
    this.btn = h("button", { class: "ib fmt-btn", type: "button", "aria-haspopup": "menu", onclick: () => (this.pop ? this.close() : this.open()) }) as HTMLButtonElement;
    host.replaceChildren(this.btn);
    this.update();
  }

  get isOpen(): boolean {
    return !!this.pop;
  }

  /** The button follows the project's format. */
  update(): void {
    const p = this.env.project() as Project | undefined;
    if (!p?.format) return;
    const custom = p.format.width !== undefined || p.format.height !== undefined;
    const preset = PRESETS.find((x) => x.aspect === p.format.aspect)!;
    const { width, height } = frameSize(p);
    const name = custom ? t("inspector.custom") : preset.aspect;
    this.btn.innerHTML = `${icon(custom ? "customSize" : preset.icon)}<span class="fmt-name">${custom ? `${width}×${height}` : preset.aspect}</span><span class="fmt-caret">${icon("down", 10)}</span>`;
    const tip = t("top.formatTip", { name, w: width, h: height });
    this.btn.dataset.tip = tip;
    this.btn.setAttribute("aria-label", tip);
    this.btn.dataset.format = custom ? "custom" : p.format.aspect;
    if (this.pop) this.render();
  }

  open(): void {
    if (!(this.env.project() as Project | undefined)?.format) return;
    this.pop = h("div", { class: "fmt-pop", role: "menu" });
    document.body.appendChild(this.pop);
    this.render();
    const r = this.btn.getBoundingClientRect();
    const pr = this.pop.getBoundingClientRect();
    this.pop.style.left = `${Math.max(4, Math.min(r.left + r.width / 2 - pr.width / 2, innerWidth - pr.width - 4))}px`;
    this.pop.style.top = `${r.bottom + 6}px`;
    this.btn.classList.add("on");
    addEventListener("pointerdown", this.away, true);
    addEventListener("keydown", this.key, true);
    addEventListener("blur", this.blur);
    (this.pop.querySelector<HTMLButtonElement>(".fmt-item.on") ?? this.pop.querySelector<HTMLButtonElement>(".fmt-item"))?.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.pop) return;
    this.pop.remove();
    this.pop = null;
    this.btn.classList.remove("on");
    removeEventListener("pointerdown", this.away, true);
    removeEventListener("keydown", this.key, true);
    removeEventListener("blur", this.blur);
  }

  private readonly away = (e: Event) => {
    if (!this.pop?.contains(e.target as Node) && !this.btn.contains(e.target as Node)) this.close();
  };
  private readonly key = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    this.close();
    this.btn.focus();
  };
  private readonly blur = () => this.close();

  private render(): void {
    const pop = this.pop!;
    const p = this.env.project();
    const custom = p.format.width !== undefined || p.format.height !== undefined;
    const size = frameSize(p);
    const items = PRESETS.map((x) =>
      h(
        "button",
        {
          class: `fmt-item${!custom && p.format.aspect === x.aspect ? " on" : ""}`,
          type: "button",
          role: "menuitemradio",
          "aria-checked": String(!custom && p.format.aspect === x.aspect),
          "data-aspect": x.aspect,
          onclick: () => {
            this.close();
            if (custom || p.format.aspect !== x.aspect) this.env.set(x.aspect);
          },
        },
        ico(x.icon),
        h("span", { class: "fmt-label" }, x.label()),
        h("span", { class: "fmt-dims" }, `${ASPECT_SIZES[x.aspect].width}×${ASPECT_SIZES[x.aspect].height}`),
      ),
    );
    const dim = (v: number, label: string) =>
      h("input", { type: "number", class: "fmt-dim", min: MIN, max: MAX, step: 2, value: String(v), "aria-label": label, onkeydown: (e: KeyboardEvent) => e.key === "Enter" && apply() }) as HTMLInputElement;
    const w = dim(size.width, t("top.width"));
    const hh = dim(size.height, t("top.height"));
    const apply = () => {
      const width = Math.round(Number(w.value));
      const height = Math.round(Number(hh.value));
      const ok = (n: number) => Number.isFinite(n) && n >= MIN && n <= MAX;
      w.classList.toggle("bad", !ok(width));
      hh.classList.toggle("bad", !ok(height));
      if (!ok(width) || !ok(height)) return;
      this.close();
      if (!custom || width !== size.width || height !== size.height) this.env.set(p.format.aspect, { width, height });
    };
    pop.replaceChildren(
      ...items,
      h("div", { class: "ctx-sep" }),
      h(
        "div",
        { class: `fmt-custom${custom ? " on" : ""}`, "data-aspect": "custom" },
        ico("customSize"),
        h("span", { class: "fmt-label" }, t("inspector.custom")),
        h("span", { class: "fmt-size" }, w, h("span", { class: "x" }, "×"), hh, h("span", { class: "px" }, "px")),
        h("button", { class: "btn sm primary", type: "button", "data-act": "apply-size", onclick: apply }, t("top.formatApply")),
      ),
    );
  }
}
