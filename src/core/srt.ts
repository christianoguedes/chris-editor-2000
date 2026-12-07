/** SRT parsing/writing. No Node imports. */
import type { SubtitleItem } from "../schema/project.js";

function parseTime(s: string): number {
  const m = /(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/.exec(s.trim());
  if (!m) throw new Error(`invalid SRT time "${s}"`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000;
}

function formatTime(t: number): string {
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const r = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
}

/** Parses SRT text into subtitle items (timeline times in seconds). */
export function parseSrt(text: string): SubtitleItem[] {
  const blocks = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").trim().split(/\n\s*\n/);
  const items: SubtitleItem[] = [];
  for (const block of blocks) {
    const lines = block.split("\n");
    const ti = lines.findIndex((l) => l.includes("-->"));
    if (ti < 0) continue;
    const [a, b] = lines[ti].split("-->");
    const start = parseTime(a);
    const end = parseTime(b);
    const body = lines
      .slice(ti + 1)
      .join("\n")
      .replace(/<[^>]+>/g, "") // strip <i>, <b>, <font> tags
      .trim();
    if (!body || end <= start) continue;
    items.push({ id: `s${items.length + 1}`, start, end, text: body });
  }
  return items;
}

export function toSrt(items: SubtitleItem[]): string {
  return items
    .map((it, i) => `${i + 1}\n${formatTime(it.start)} --> ${formatTime(it.end)}\n${it.text}\n`)
    .join("\n");
}
