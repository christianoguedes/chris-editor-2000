/**
 * HyperFrames compositions served live to the editor (same origin as the
 * UI, at /hf/<assetId>/...), so the preview can draw them into its canvas
 * with HTML-in-Canvas instead of waiting for a render.
 *
 * - `resolveInside` keeps every request inside the animation's folder.
 * - `injectLive` adds to the composition's HTML what the editor needs: the
 *   page is muted (the composition's sound is the mixer's job), the per-clip
 *   variable values (`window.__hfVariables`, read by the HyperFrames runtime)
 *   and the HyperFrames runtime itself, the same one the render injects,
 *   which registers the timelines and exposes `window.__player` (seek) and
 *   `window.__renderReady`.
 */
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

/** Folders never served (caches, renders, VCS), same list as the fingerprint skips. */
const BLOCKED = new Set(["node_modules", ".git", ".chris-cache", ".hyperframes"]);

/**
 * Absolute path of `rel` (URL path segments, already decoded) inside `root`,
 * or null when it would leave the folder or touch a blocked folder.
 */
export function resolveInside(root: string, segments: string[]): string | null {
  if (!segments.length) return null;
  for (const s of segments) {
    if (!s || s === "." || s === ".." || s.includes("\0") || /[\\/]/.test(s) || /^[a-zA-Z]:/.test(s)) return null;
  }
  if (segments.some((s) => BLOCKED.has(s.toLowerCase()))) return null;
  const base = path.resolve(root);
  const abs = path.resolve(base, ...segments);
  const rel = path.relative(base, abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return abs;
}

export interface LiveInjectOptions {
  /** URL of the HyperFrames runtime (IIFE). */
  runtimeUrl: string;
  /** Per-clip values of the composition's variables (hook for clip `vars`). */
  variables?: Record<string, unknown>;
}

const MUTE = `<script data-chris-live>(function(){var P=HTMLMediaElement.prototype,p=P.play;P.play=function(){this.muted=true;return p.apply(this,arguments)};
document.addEventListener("DOMContentLoaded",function(){document.querySelectorAll("audio,video").forEach(function(m){m.muted=true})});})();</script>`;

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** The composition HTML as the live preview loads it. */
export function injectLive(html: string, o: LiveInjectOptions): string {
  let head = MUTE;
  if (o.variables && Object.keys(o.variables).length) head += `<script data-chris-live>window.__hfVariables=${json(o.variables)};</script>`;
  const runtime = `<script data-chris-live src="${o.runtimeUrl.replace(/"/g, "&quot;")}"></script>`;
  // Already carries a runtime (e.g. a compiled composition): do not add a second one.
  const hasRuntime = /hyperframe[s]?[.-]runtime/i.test(html);
  let out = html;
  const headOpen = out.match(/<head[^>]*>/i);
  if (headOpen) out = out.replace(headOpen[0], headOpen[0] + head);
  else {
    const htmlOpen = out.match(/<html[^>]*>/i);
    out = htmlOpen ? out.replace(htmlOpen[0], htmlOpen[0] + head) : head + out;
  }
  if (!hasRuntime) {
    const i = out.toLowerCase().lastIndexOf("</body>");
    out = i >= 0 ? out.slice(0, i) + runtime + out.slice(i) : out + runtime;
  }
  return out;
}

/** The HyperFrames runtime that comes with the bundled CLI (same version as the renders). */
export function runtimeFile(): string {
  return path.join(path.dirname(require.resolve("hyperframes/package.json")), "dist", "hyperframe.runtime.iife.js");
}
