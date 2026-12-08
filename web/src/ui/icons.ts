/**
 * Outline icons of the editor's toolbar buttons: 24×24 grid, 1.6 stroke in
 * currentColor, no fill, so a button's color (muted, hover, accent) drives them.
 * Buttons ask for one with `data-icon="name"`; `applyIcons()` puts the SVG in.
 */

/** Gear: 8 teeth around a ring, a hole in the middle. */
function gear(): string {
  const pts: string[] = [];
  const teeth = 8;
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const step = (Math.PI * 2) / teeth;
    // Each tooth: inner rim → outer edge → outer edge → inner rim.
    for (const [r, da] of [
      [7.2, -0.5 * step + 0.06],
      [9.6, -0.22 * step],
      [9.6, 0.22 * step],
      [7.2, 0.5 * step - 0.06],
    ] as const) {
      pts.push(`${(12 + r * Math.cos(a + da)).toFixed(2)} ${(12 + r * Math.sin(a + da)).toFixed(2)}`);
    }
  }
  return `<path d="M${pts.join(" L")} Z"/><circle cx="12" cy="12" r="3"/>`;
}

const PATHS: Record<string, string> = {
  undo: `<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>`,
  redo: `<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>`,
  // Portrait and landscape frames.
  portrait: `<rect x="7.5" y="3" width="9" height="18" rx="1.8"/>`,
  landscape: `<rect x="3" y="7.5" width="18" height="9" rx="1.8"/>`,
  // "HQ" in a frame: full-quality frame when paused.
  hq: `<rect x="2.5" y="5.5" width="19" height="13" rx="2.2"/><path d="M6.5 9.2v5.6M6.5 12h3.6M10.1 9.2v5.6"/><path d="M15.4 9.2a2.6 2.8 0 1 0 0 5.6a2.6 2.8 0 1 0 0-5.6Z"/><path d="m16.4 13.6 1.6 1.6"/>`,
  settings: gear(),
  // Speech bubble with a spark: the chat with Claude.
  chat: `<path d="M20.5 11.5a8 8 0 0 1-11.7 7.1L3.5 20l1.4-5A8 8 0 1 1 20.5 11.5Z"/><path d="M12.5 7.8l.85 2.35 2.35.85-2.35.85-.85 2.35-.85-2.35-2.35-.85 2.35-.85Z"/>`,
  // Cloud with an arrow down: open from Google Drive.
  cloudDown: `<path d="M7 18.5a4.5 4.5 0 0 1-.7-8.95 6 6 0 0 1 11.6 1.45 3.75 3.75 0 0 1-.4 7.5"/><path d="M12 12v8.5"/><path d="m9 17.5 3 3 3-3"/>`,
  // Box with the lid open and an arrow out: export the project with its media.
  package: `<path d="M3.5 9.5 12 5l8.5 4.5v8.5L12 22.5 3.5 18Z"/><path d="m3.5 9.5 8.5 4.5 8.5-4.5"/><path d="M12 14v8.5"/><path d="M12 1.5v4"/><path d="m10 3.3 2-2 2 2"/>`,
  // Dashed frame with a bolt: quick draft render.
  draft: `<rect x="2.5" y="4.5" width="19" height="15" rx="2.2" stroke-dasharray="2.6 2.2"/><path d="M13 7.5 9 13h3.2l-1 3.5 4-5.5H12Z"/>`,
  // Film frame (sprocket holes) with play: final render.
  render: `<rect x="2.5" y="4.5" width="19" height="15" rx="2.2"/><path d="M2.5 8h19M2.5 16h19M6.5 4.5V8M10.5 4.5V8M14.5 4.5V8M18.5 4.5V8M6.5 16v3.5M10.5 16v3.5M14.5 16v3.5M18.5 16v3.5"/><path d="m10.5 10 3.6 2-3.6 2Z"/>`,
  toStart: `<path d="M6 5.5v13"/><path d="M18 6 9.5 12l8.5 6Z"/>`,
  toEnd: `<path d="M18 5.5v13"/><path d="M6 6l8.5 6L6 18Z"/>`,
  prevFrame: `<path d="m14.5 6-6 6 6 6"/>`,
  nextFrame: `<path d="m9.5 6 6 6-6 6"/>`,
  play: `<path d="M7.5 4.8v14.4L19 12Z"/>`,
  pause: `<path d="M8 5v14M16 5v14"/>`,
  keyboard: `<rect x="2.5" y="6" width="19" height="12" rx="2.2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14.2h8"/>`,
};

export function icon(name: string): string {
  const body = PATHS[name] ?? "";
  return `<svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/** Fills every `[data-icon]` element under `root` with its SVG. */
export function applyIcons(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>("[data-icon]")) el.innerHTML = icon(el.dataset.icon!);
}

/** Changes the icon of one element (e.g. play ↔ pause). */
export function setIcon(el: HTMLElement, name: string): void {
  if (el.dataset.icon === name) return;
  el.dataset.icon = name;
  el.innerHTML = icon(name);
}
