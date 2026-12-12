/** Audio waveforms drawn inside the timeline clips (data from GET /api/waveform/:id). */

interface Wave {
  rate: number;
  peaks: Uint8Array;
}

const cache = new Map<string, Wave | null | Promise<Wave | null>>();
const MAX_CANVAS = 4000;

function load(key: string, url: string, onReady: () => void): Wave | null | undefined {
  const c = cache.get(key);
  if (c instanceof Promise) return undefined;
  if (c !== undefined) return c;
  const p = fetch(url)
    .then((r) => (r.ok ? r.json() : null))
    .then((w: { rate: number; peaks: string } | null) => {
      const wave = w ? { rate: w.rate, peaks: Uint8Array.from(atob(w.peaks), (ch) => ch.charCodeAt(0)) } : null;
      cache.set(key, wave);
      onReady();
      return wave;
    })
    .catch(() => {
      cache.set(key, null);
      return null;
    });
  cache.set(key, p);
  return undefined;
}

/**
 * The waveform of `assetId` from `from` to `from + len` seconds of the file,
 * `width` px wide; null until the data arrives (then `onReady`).
 *
 * An SVG, not a canvas: Chrome gives every canvas a compositing layer of its
 * own (and the gain line above it another), and a long video's hundreds of
 * clips made every frame of the editor slow. The SVG is painted with the rest.
 */
export function waveformElement(
  assetId: string,
  version: string,
  from: number,
  len: number,
  width: number,
  height: number,
  volume: number,
  onReady: () => void,
  /** Where the peaks come from (default: the asset's waveform). */
  url = `/api/waveform/${encodeURIComponent(assetId)}`,
): SVGSVGElement | null {
  const w = load(`${assetId}|${version}|${url}`, url, onReady);
  if (!w || width < 2 || height < 2) return null;
  const cw = Math.min(MAX_CANVAS, Math.round(width));
  const ch = Math.round(height);
  const mid = ch / 2;
  const gain = Math.min(1.5, Math.max(0.15, Math.sqrt(volume)));
  let d = "";
  for (let x = 0; x < cw; x++) {
    const a = Math.floor((from + (x / cw) * len) * w.rate);
    const b = Math.max(a + 1, Math.floor((from + ((x + 1) / cw) * len) * w.rate));
    let peak = 0;
    for (let i = a; i < b && i < w.peaks.length; i++) peak = Math.max(peak, w.peaks[i]);
    const hh = Math.min(1, (peak / 255) * gain) * mid;
    if (hh > 0.3) d += `M${x} ${+(mid - hh).toFixed(1)}h1v${+(hh * 2).toFixed(1)}h-1z`;
  }
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "tl-wave");
  svg.setAttribute("viewBox", `0 0 ${cw} ${ch}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("height", String(ch));
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "rgba(255,255,255,0.45)");
  svg.appendChild(path);
  return svg;
}

const SVG_NS = "http://www.w3.org/2000/svg";
