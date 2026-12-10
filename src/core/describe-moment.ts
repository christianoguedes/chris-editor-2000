/**
 * Text description of one instant of the edit, sent with every message to the
 * agent: the exact time and what is on screen (clips from top to bottom,
 * subtitle, transitions). Also finds a phrase in the subtitles (for "take a
 * screenshot where she says …").
 *
 * Runs in the browser too: no Node imports.
 */
import { transformAt } from "./animation.js";
import { activeClipsAt, opacityAt, sourceTimeAt, type ResolvedTimeline } from "./timeline.js";
import type { Project } from "../schema/project.js";

/** 83.4 → "01:23.400" */
export function timecode(t: number): string {
  const ms = Math.round(Math.max(0, t) * 1000);
  const m = Math.floor(ms / 60000);
  const s = (ms % 60000) / 1000;
  return `${String(m).padStart(2, "0")}:${s.toFixed(3).padStart(6, "0")}`;
}

const n2 = (x: number) => (Math.round(x * 100) / 100).toString();

export function describeMoment(project: Project, tl: ResolvedTimeline | null, t: number): string[] {
  const fps = project.format.fps;
  const lines = [`tempo: ${timecode(t)} (${t.toFixed(3)} s, quadro ${Math.floor(t * fps + 1e-6)} a ${fps} fps)`];
  if (!tl) return [...lines, "na tela: (timeline indisponível)"];
  const tracks = new Map(project.tracks.map((tr, i) => [tr.id, { name: tr.name ?? tr.id, i }]));
  const active = activeClipsAt(tl, t).filter((c) => c.visible || c.source.kind === "audio");
  const visual = active.filter((c) => c.source.kind !== "audio" && c.visible).reverse(); // top first
  const audio = active.filter((c) => c.audible && (c.source.kind === "audio" || c.source.hasAudio));
  if (!visual.length) lines.push("na tela: nada (só o fundo)");
  else {
    lines.push("na tela (de cima para baixo):");
    for (const c of visual) {
      const tr = tracks.get(c.clip.track);
      const tf = transformAt(c.clip, t - c.clip.start);
      const op = opacityAt(c, t);
      const kind = c.asset.type === "hyperframes" ? "animação HyperFrames" : c.asset.type === "remotion" ? "animação Remotion" : c.source.kind === "image" ? "imagem" : "vídeo";
      const bits = [
        `clipe "${c.clip.id}"`,
        `${kind} "${c.asset.name ?? c.asset.id}"`,
        `trilha "${tr?.name ?? c.clip.track}"`,
        `${n2(c.clip.start)}–${n2(c.clip.start + (c.clip.duration ?? c.duration))} s`,
      ];
      if (c.source.kind !== "image") bits.push(`mostra ${n2(sourceTimeAt(c, t))} s do arquivo`);
      if (tf.scale !== 1) bits.push(`zoom ${n2(tf.scale)}`);
      if (tf.rotation) bits.push(`rotação ${n2(tf.rotation)}°`);
      if (tf.x !== undefined || tf.y !== undefined) bits.push(`posição ${n2(tf.x ?? 0)},${n2(tf.y ?? 0)}`);
      if (op < 0.999) bits.push(`opacidade ${n2(op)}`);
      if (c.clip.chromaKey?.enabled) bits.push("chroma key");
      if (c.clip.role) bits.push(`papel: ${c.clip.role}`);
      if (c.dissolve && t < c.dissolve.cut + c.dissolve.after) bits.push(`entrando por dissolve (corte em ${n2(c.dissolve.cut)} s)`);
      lines.push(`- ${bits.join(", ")}`);
    }
  }
  const sub = project.subtitles.hidden ? undefined : project.subtitles.items.findIndex((s) => t >= s.start && t < s.end);
  if (sub !== undefined && sub >= 0) {
    const s = project.subtitles.items[sub];
    lines.push(`legenda ${sub} (${n2(s.start)}–${n2(s.end)} s): "${s.text}"`);
  } else lines.push("legenda: nenhuma neste instante");
  if (audio.length) lines.push(`áudio: ${audio.map((c) => `"${c.asset.name ?? c.asset.id}" (clipe ${c.clip.id})`).join(", ")}`);
  return lines;
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Subtitles containing `phrase` (accents, case and punctuation ignored): the time of the phrase inside each. */
export function findPhrase(project: Project, phrase: string): { index: number; time: number; text: string }[] {
  const q = norm(phrase);
  if (!q) return [];
  const out: { index: number; time: number; text: string }[] = [];
  project.subtitles.items.forEach((s, index) => {
    const text = norm(s.text);
    const at = text.indexOf(q);
    if (at < 0) return;
    // With word timings, the start of the first matching word; otherwise proportional to the position in the text.
    const words = s.words ?? [];
    let time = s.start + (s.end - s.start) * Math.min(0.95, (at + q.length / 2) / Math.max(1, text.length));
    if (words.length) {
      const first = q.split(" ")[0];
      const w = words.find((x) => norm(x.text).includes(first));
      if (w) time = Math.min(s.end - 0.01, w.start + Math.min(0.15, (w.end - w.start) / 2));
    }
    out.push({ index, time, text: s.text });
  });
  return out;
}
