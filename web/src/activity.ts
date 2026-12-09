/**
 * Tells the server the user is working (playback, clicks, keys, drags), at
 * most once a second: animations are rendered to video only while the
 * editor is idle, and a render in progress stops at the first interaction
 * (src/core/render-policy.ts).
 */
let last = 0;
const EVERY_MS = 1000;

export function reportActivity(): void {
  const now = performance.now();
  if (now - last < EVERY_MS) return;
  last = now;
  void fetch("/api/activity", { method: "POST" }).catch(() => {});
}

/** Clicks, keys and the wheel anywhere in the page count as activity. */
export function watchUserActivity(target: Document = document): void {
  for (const ev of ["pointerdown", "keydown", "wheel"]) target.addEventListener(ev, reportActivity, { capture: true, passive: true });
  // Dragging (scrubbing, moving clips) is activity too.
  target.addEventListener("pointermove", (e) => (e as PointerEvent).buttons && reportActivity(), { capture: true, passive: true });
}
