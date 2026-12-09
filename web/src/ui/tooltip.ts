/**
 * Tooltip of the icon buttons: elements with `data-tip` (the action) and,
 * optionally, `data-key` (its shortcut) show a small label after a short hover,
 * below the element (above it in the lower half of the window), kept inside
 * the window. One element for the whole page.
 */
let tip: HTMLDivElement | null = null;
let timer = 0;
let current: HTMLElement | null = null;

function show(el: HTMLElement): void {
  tip ??= Object.assign(document.createElement("div"), { className: "tip", role: "tooltip" });
  if (!tip.isConnected) document.body.append(tip);
  tip.replaceChildren(el.dataset.tip ?? "");
  if (el.dataset.key) {
    const k = document.createElement("kbd");
    k.textContent = el.dataset.key;
    tip.append(k);
  }
  tip.classList.add("on");
  const r = el.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  const below = r.top + r.height / 2 < window.innerHeight / 2;
  const x = Math.min(window.innerWidth - t.width - 6, Math.max(6, r.left + r.width / 2 - t.width / 2));
  const y = below ? r.bottom + 7 : r.top - t.height - 7;
  tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

function hide(): void {
  clearTimeout(timer);
  current = null;
  tip?.classList.remove("on");
}

export function installTooltips(): void {
  document.addEventListener("pointerover", (e) => {
    const el = (e.target as Element | null)?.closest<HTMLElement>("[data-tip]");
    if (el === current) return;
    hide();
    if (!el) return;
    current = el;
    timer = window.setTimeout(() => current === el && el.isConnected && show(el), 350);
  });
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", hide, true);
  window.addEventListener("blur", hide);
}
