/**
 * Context menu (right click): a list of actions at the pointer. Closes on a
 * choice, Escape, a click elsewhere, scroll or window blur.
 */
import { inlineIcon } from "./icons.js";
import { h } from "./dom.js";

export type MenuItem =
  | { label: string; icon?: string; key?: string; disabled?: boolean; danger?: boolean; run: () => void }
  | "-";

let open: { el: HTMLElement; close: () => void } | null = null;

export function closeMenu(): void {
  open?.close();
}

export function openMenu(x: number, y: number, items: MenuItem[]): void {
  closeMenu();
  const list = items.filter((it, i) => it !== "-" || (i > 0 && i < items.length - 1 && items[i - 1] !== "-"));
  const el = h(
    "div",
    { class: "ctx-menu", role: "menu" },
    ...list.map((it) =>
      it === "-"
        ? h("div", { class: "ctx-sep" })
        : h(
            "button",
            {
              class: `ctx-item${it.danger ? " danger" : ""}`,
              role: "menuitem",
              disabled: !!it.disabled,
              onclick: () => {
                close();
                it.run();
              },
            },
            it.icon ? inlineIcon(it.icon, 14) : h("span", { class: "ii" }),
            h("span", { class: "ctx-label" }, it.label),
            it.key ? h("kbd", {}, it.key) : null,
          ),
    ),
  );
  document.body.appendChild(el);
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  el.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  const away = (e: Event) => {
    if (!el.contains(e.target as Node)) close();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  const close = () => {
    el.remove();
    removeEventListener("pointerdown", away, true);
    removeEventListener("keydown", key, true);
    removeEventListener("blur", close);
    removeEventListener("wheel", close, true);
    if (open?.el === el) open = null;
  };
  addEventListener("pointerdown", away, true);
  addEventListener("keydown", key, true);
  addEventListener("blur", close);
  addEventListener("wheel", close, true);
  open = { el, close };
  el.querySelector<HTMLButtonElement>(".ctx-item:not(:disabled)")?.focus({ preventScroll: true });
}
