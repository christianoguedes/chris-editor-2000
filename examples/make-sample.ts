/**
 * Generates synthetic sample media + a project file (examples/sample/Exemplo.chris),
 * exercising every phase-1 feature: several videos, layers, PNG with alpha,
 * chroma key (green), zoom/position, rotation, SRT subtitles; with
 * `animated`, also keyframes (zoom/rotation/position/opacity), a cross
 * dissolve and fades.
 *
 *   npm run example
 *   npx chris-editor render examples/sample/Exemplo.chris
 *
 * `legacy` writes the old `project.json` instead (tests of older projects).
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runFfmpeg } from "../src/core/ffmpeg.js";
import { LEGACY_PROJECT_FILE, projectFileName } from "../src/core/project-io.js";
import type { ProjectInput } from "../src/schema/project.js";

export async function makeSample(dir: string, opts: { long?: boolean; animated?: boolean; legacy?: boolean } = {}): Promise<string> {
  const media = path.join(dir, "media");
  await mkdir(media, { recursive: true });
  const d = opts.long === false ? 4 : 12;

  // Main vertical "raw footage" with a 440 Hz tone.
  await runFfmpeg([
    "-f", "lavfi", "-i", `testsrc2=s=1080x1920:r=30:d=${d}`,
    "-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${d}`,
    "-c:v", "libx264", "-preset", "ultrafast", "-g", "60", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
    path.join(media, "bruto.mp4"),
  ]);
  // Horizontal b-roll with a 660 Hz tone.
  await runFfmpeg([
    "-f", "lavfi", "-i", `testsrc=s=1920x1080:r=30:d=${Math.min(d, 6)}`,
    "-f", "lavfi", "-i", `sine=frequency=660:sample_rate=48000:duration=${Math.min(d, 6)}`,
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
    path.join(media, "broll.mp4"),
  ]);
  // Green-screen transition: pure green background with a white bar sweeping across.
  await runFfmpeg([
    "-f", "lavfi", "-i", "color=c=0x00FF00:s=1080x1920:r=30:d=1",
    "-f", "lavfi", "-i", "color=c=white:s=400x1920:r=30:d=1",
    "-filter_complex", "[0][1]overlay=x='-400+t*1880':y=0",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    path.join(media, "transicao_verde.mp4"),
  ]);
  // Logo PNG with transparency.
  await runFfmpeg([
    // Opaque blue/yellow badge, padded with a fully transparent 40px border.
    "-f", "lavfi", "-i", "color=c=0x0055AA:s=400x160",
    "-vf", "drawbox=x=20:y=20:w=360:h=120:color=0xFFCC00:t=fill,format=rgba,pad=480:240:40:40:color=black@0",
    "-frames:v", "1",
    path.join(media, "logo.png"),
  ]);
  // Three subtitles spread over the video length.
  const ts = (t: number) => {
    const ms = Math.round(t * 1000);
    const p = (n: number, w = 2) => String(n).padStart(w, "0");
    return `00:${p(Math.floor(ms / 60000))}:${p(Math.floor((ms % 60000) / 1000))},${p(ms % 1000, 3)}`;
  };
  const lines = ["Olá! Este é o chris-editor-2000.", "Camadas, chroma key e zoom\nvindos de um arquivo .chris.", "Render final em qualidade máxima."];
  await writeFile(
    path.join(media, "legenda.srt"),
    lines.map((l, i) => `${i + 1}\n${ts((d / 3) * i + 0.3)} --> ${ts((d / 3) * (i + 1) - 0.2)}\n${l}\n`).join("\n"),
  );

  const project: ProjectInput = {
    name: "Exemplo",
    format: { aspect: "9:16", fps: 30 },
    assets: [
      { id: "bruto", type: "video", path: "media/bruto.mp4" },
      { id: "broll", type: "video", path: "media/broll.mp4" },
      { id: "transicao", type: "video", path: "media/transicao_verde.mp4" },
      { id: "logo", type: "image", path: "media/logo.png" },
    ],
    tracks: [
      { id: "v1", name: "Base" },
      { id: "v2", name: "B-roll / transições" },
      { id: "v3", name: "Logo" },
    ],
    clips: [
      // Two pieces of the raw footage, back to back, the second one zoomed in.
      { id: "c1", asset: "bruto", track: "v1", start: 0, in: 0, out: d / 2 },
      { id: "c2", asset: "bruto", track: "v1", start: d / 2, in: d / 2, out: d, transform: { scale: 1.5, x: 400, y: 900 } },
      // Horizontal b-roll over the vertical video, smaller and slightly rotated.
      { id: "c3", asset: "broll", track: "v2", start: 1, in: 0.5, out: 2.5, transform: { scale: 0.9, y: 500, rotation: -4 } },
      // Green-screen transition right at the cut.
      { id: "t1", asset: "transicao", track: "v2", start: d / 2 - 0.5, in: 0, out: 1, chromaKey: { color: "green" } },
      // Logo for the whole video, native size, top-right corner.
      { id: "logo1", asset: "logo", track: "v3", start: 0, duration: d, transform: { fit: "none", x: 840, y: 160, scale: 0.8, opacity: 0.9 } },
    ],
    subtitles: { source: "media/legenda.srt", style: { fontSize: 60, y: 1600 }, items: [] },
  };
  // Fill subtitles from the SRT so the example is self-contained.
  const { parseSrt } = await import("../src/core/srt.js");
  const { readFile } = await import("node:fs/promises");
  project.subtitles!.items = parseSrt(await readFile(path.join(media, "legenda.srt"), "utf8"));

  if (opts.animated) {
    const clip = (id: string) => project.clips!.find((c) => c.id === id)!;
    // Cross dissolve at the cut between the two pieces of raw footage.
    clip("c2").transitionIn = { type: "dissolve", duration: 1 };
    // The b-roll flies in: grows, turns and slides right while fading in.
    clip("c3").keyframes = {
      scale: [{ t: 0, v: 0.5, ease: "ease" }, { t: 2, v: 1.1 }],
      rotation: [{ t: 0, v: -20 }, { t: 2, v: 6 }],
      x: [{ t: 0, v: 340, ease: "easeOut" }, { t: 2, v: 640 }],
      opacity: [{ t: 0, v: 0.3 }, { t: 1, v: 1 }],
    };
    // Logo fades in and out.
    clip("logo1").transitionIn = { type: "dissolve", duration: 0.5 };
    clip("logo1").transitionOut = { type: "dissolve", duration: 1 };
  }

  const file = path.join(dir, opts.legacy ? LEGACY_PROJECT_FILE : projectFileName(project.name ?? "Exemplo"));
  await writeFile(file, JSON.stringify(project, null, 2) + "\n");
  return file;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "sample");
  makeSample(dir, { animated: true }).then((f) => console.log(`exemplo criado: ${f}`));
}
