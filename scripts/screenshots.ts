/**
 * The screenshots of the README and the guide, made from a demo project in
 * English (generated media, a HyperFrames lower third, a Remotion chart,
 * word-by-word subtitles, a staged chat). Run again when the interface changes:
 *
 *   npm run build && npm run screenshots
 *
 * Writes docs/screenshots/*.png. Uses Remotion from the devDependencies and
 * Playwright's Chromium (like the tests); nothing goes to the network except
 * the Music tab's catalog search (skipped when it fails).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { copyFile, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium, type Page } from "playwright";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "docs", "screenshots");
const WORK = path.join(ROOT, "test", ".tmp", "screenshots");
const DEMO = path.join(WORK, "Launch video");
const require = createRequire(import.meta.url);

// Same environment as the tests: settings in a scratch folder, Remotion from the devDependencies,
// Playwright's headless shell for HyperFrames, no assistant CLI detected from the system.
process.env.CHRISCUT_SETTINGS = path.join(WORK, "config", "settings.json");
process.env.CHRISCUT_RECURSOS = path.join(WORK, "Resources");
process.env.CHRISCUT_REMOTION_KIT = ROOT;
process.env.CHRISCUT_AGENTS_SYSTEM = "0";
process.env.HYPERFRAMES_NO_TELEMETRY = "1";
process.env.ANTHROPIC_API_KEY = "";
if (!process.env.HYPERFRAMES_BROWSER_PATH) {
  const root = path.resolve(chromium.executablePath(), "..", "..", "..");
  for (const d of readdirSync(root).filter((n) => n.startsWith("chromium_headless_shell-")).sort().reverse()) {
    for (const sub of ["chrome-headless-shell-linux64", "chrome-headless-shell-win64", "chrome-headless-shell-mac-arm64"]) {
      for (const exe of ["chrome-headless-shell", "chrome-headless-shell.exe"]) {
        const p = path.join(root, d, sub, exe);
        if (existsSync(p) && !process.env.HYPERFRAMES_BROWSER_PATH) process.env.HYPERFRAMES_BROWSER_PATH = p;
      }
    }
  }
}

const ffmpeg = process.env.CHRIS_FFMPEG || "ffmpeg";
const ff = (...args: string[]) => execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...args]);
const FONT = path.join(ROOT, "assets", "fonts", "WorkSans-ExtraBold.ttf").replace(/\\/g, "/").replace(/:/g, "\\:");

/** Media made with ffmpeg: nothing to license. */
async function makeMedia(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  // The "interview": a slow warm gradient with a speech-like sound (a waveform worth looking at).
  ff(
    "-f", "lavfi", "-i", "gradients=s=1080x1920:c0=0x10162f:c1=0x35407a:c2=0xc2577a:c3=0xf2a65a:n=4:speed=0.015:d=12:r=30",
    "-f", "lavfi", "-i", "aevalsrc='0.5*sin(2*PI*170*t)*(0.55+0.45*sin(2*PI*4.3*t))*gt(sin(2*PI*0.45*t)+0.35*sin(2*PI*1.7*t),-0.2)':s=48000:d=12",
    "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-c:a", "aac", path.join(dir, "interview.mp4"),
  );
  // B-roll: a Mandelbrot zoom (16:9).
  ff("-f", "lavfi", "-i", "mandelbrot=s=1920x1080:r=30:start_scale=2.5:end_scale=0.05", "-t", "5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", path.join(dir, "aerial-broll.mp4"));
  // A logo with transparency.
  ff(
    "-f", "lavfi", "-i", "color=c=black@0.0:s=520x140,format=rgba",
    "-vf", `drawtext=fontfile='${FONT}':text='NORTHWIND':fontcolor=white:fontsize=76:x=(w-text_w)/2:y=(h-text_h)/2`,
    "-frames:v", "1", path.join(dir, "northwind-logo.png"),
  );
  // Background music: a soft chord with a slow pulse.
  ff(
    "-f", "lavfi", "-i", "aevalsrc='0.18*(sin(2*PI*220*t)+sin(2*PI*277.2*t)+sin(2*PI*329.6*t))*(0.6+0.4*sin(2*PI*2*t))':s=48000:d=20",
    "-c:a", "libmp3lame", "-q:a", "4", path.join(dir, "bright-morning.mp3"),
  );
}

const LOWER_THIRD = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <script src="gsap.min.js"></script>
  <style>
    html, body { margin: 0; width: 1080px; height: 1920px; overflow: hidden; background: transparent; }
    #bar { position: absolute; left: 60px; top: 1180px; width: 820px; height: 170px; background: #12172e; border-radius: 18px; border-left: 14px solid #ff8a3d; }
    #name { position: absolute; left: 120px; top: 1196px; margin: 0; font: 800 70px "Work Sans", sans-serif; color: #ffffff; }
    #role { position: absolute; left: 122px; top: 1282px; margin: 0; font: 600 42px "Work Sans", sans-serif; color: #ff8a3d; }
  </style>
</head>
<body>
  <div id="root" data-composition-id="lower-third" data-start="0" data-duration="5" data-width="1080" data-height="1920"
       data-composition-variables='[{"id":"name","type":"string","label":"Name","default":"Dana Rivera"},{"id":"role","type":"string","label":"Role","default":"Head of Product"}]'>
    <div id="bar" class="clip" data-start="0" data-duration="5" data-track-index="0"></div>
    <h1 id="name" class="clip" data-start="0.25" data-duration="4.5" data-track-index="1">Dana Rivera</h1>
    <p id="role" class="clip" data-start="0.45" data-duration="4.3" data-track-index="2">Head of Product</p>
    <script>
      window.__timelines = window.__timelines || {};
      const tl = gsap.timeline({ paused: true });
      tl.from("#bar", { scaleX: 0, transformOrigin: "left center", duration: 0.5, ease: "power3.out" }, 0);
      tl.from("#name", { y: 40, opacity: 0, duration: 0.5, ease: "power2.out" }, 0.25);
      tl.from("#role", { y: 30, opacity: 0, duration: 0.5, ease: "power2.out" }, 0.45);
      tl.to("#bar", { opacity: 0, duration: 0.3 }, 4.7);
      window.__timelines["lower-third"] = tl;
    </script>
  </div>
</body>
</html>
`;

const CHART_ROOT = `import { Composition } from "remotion";
import { z } from "zod";
import { zColor } from "@remotion/zod-types";
import { Chart } from "./Chart";

export const chartSchema = z.object({
  title: z.string().describe("Title"),
  accent: zColor(),
  growth: z.number().min(0).max(100).describe("Growth (%)"),
});

export const Root: React.FC = () => (
  <Composition id="Chart" component={Chart} schema={chartSchema} defaultProps={{ title: "Monthly active users", accent: "#7c6cff", growth: 64 }} durationInFrames={120} fps={30} width={1080} height={1920} />
);
`;

const CHART = `import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

const BARS = [0.32, 0.45, 0.41, 0.58, 0.72, 1];

/** A bar chart that grows in, with a counter: data-driven graphics are Remotion's job. */
export const Chart: React.FC<{ title: string; accent: string; growth: number }> = ({ title, accent, growth }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const count = Math.round(interpolate(frame, [10, 60], [0, growth], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", left: 90, top: 260, width: 900, height: 760, background: "rgba(10,12,28,0.82)", borderRadius: 32, padding: 56, boxSizing: "border-box", color: "white", fontFamily: "Work Sans, sans-serif" }}>
        <div style={{ fontSize: 46, fontWeight: 700 }}>{title}</div>
        <div style={{ fontSize: 120, fontWeight: 800, color: accent }}>+{count}%</div>
        <div style={{ position: "absolute", left: 56, right: 56, bottom: 56, height: 330, display: "flex", alignItems: "flex-end", gap: 26 }}>
          {BARS.map((v, i) => {
            const grow = spring({ frame: frame - 8 - i * 5, fps, config: { damping: 14 } });
            return <div key={i} style={{ flex: 1, height: \`\${v * 100 * grow}%\`, background: i === BARS.length - 1 ? accent : "rgba(255,255,255,0.28)", borderRadius: 12 }} />;
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
`;

/** Captions with word timings, as a transcription makes them. */
function captions(lines: [number, string][]): { start: number; end: number; text: string; words: { text: string; start: number; end: number }[] }[] {
  return lines.map(([start, text], i) => {
    const end = i + 1 < lines.length ? lines[i + 1][0] - 0.05 : start + 2.4;
    const words = text.split(" ");
    const step = (end - start) / words.length;
    return { start, end, text, words: words.map((w, j) => ({ text: w, start: +(start + j * step).toFixed(2), end: +(start + (j + 1) * step).toFixed(2) })) };
  });
}

async function makeProject(): Promise<string> {
  await rm(WORK, { recursive: true, force: true });
  const media = path.join(DEMO, "media");
  await makeMedia(media);
  const lt = path.join(DEMO, "animacoes", "lower-third");
  await mkdir(lt, { recursive: true });
  await writeFile(path.join(lt, "index.html"), LOWER_THIRD);
  await copyFile(require.resolve("gsap/dist/gsap.min.js"), path.join(lt, "gsap.min.js"));
  const chart = path.join(DEMO, "animacoes", "growth-chart");
  await mkdir(path.join(chart, "src"), { recursive: true });
  await writeFile(path.join(chart, "remotion.chris.json"), JSON.stringify({ entry: "src/index.ts", composition: "Chart" }, null, 2));
  await writeFile(path.join(chart, "src", "index.ts"), `import { registerRoot } from "remotion";\nimport { Root } from "./Root";\n\nregisterRoot(Root);\n`);
  await writeFile(path.join(chart, "src", "Root.tsx"), CHART_ROOT);
  await writeFile(path.join(chart, "src", "Chart.tsx"), CHART);

  // Resources folder (shared between projects): one file per category.
  const rec = process.env.CHRISCUT_RECURSOS!;
  for (const [sub, file] of [["Logos", "northwind-logo.png"], ["Músicas", "bright-morning.mp3"], ["Transições", "aerial-broll.mp4"]] as const) {
    await mkdir(path.join(rec, sub), { recursive: true });
    await copyFile(path.join(media, file), path.join(rec, sub, file));
  }
  await mkdir(path.join(rec, "Vinhetas"), { recursive: true });

  const project = {
    version: "0.0.1",
    name: "Launch video",
    format: { aspect: "9:16", fps: 30 },
    assets: [
      { id: "interview", type: "video", path: "media/interview.mp4" },
      { id: "broll", type: "video", path: "media/aerial-broll.mp4" },
      { id: "logo", type: "image", path: "media/northwind-logo.png" },
      { id: "music", type: "audio", path: "media/bright-morning.mp3" },
      { id: "lower-third", type: "hyperframes", path: "animacoes/lower-third/index.html", name: "lower-third" },
      { id: "growth-chart", type: "remotion", path: "animacoes/growth-chart/remotion.chris.json", name: "growth-chart" },
    ],
    tracks: [
      { id: "a1", name: "Music" },
      { id: "v1", name: "Interview" },
      { id: "v2", name: "B-roll" },
      { id: "v3", name: "Animations" },
      { id: "v4", name: "Logo" },
    ],
    clips: [
      { id: "c1", asset: "interview", track: "v1", start: 0, in: 0, out: 5.5 },
      { id: "c2", asset: "interview", track: "v1", start: 5.5, in: 6, out: 12, transitionIn: { type: "dissolve", duration: 0.5 } },
      { id: "c3", asset: "broll", track: "v2", start: 3.2, in: 0.5, out: 4.5, transform: { scale: 0.8, y: 640, rotation: -3 }, transitionIn: { duration: 0.4 }, transitionOut: { duration: 0.4 } },
      { id: "lt1", asset: "lower-third", track: "v3", start: 0.6, duration: 5, variables: { name: "Dana Rivera", role: "Head of Product" } },
      { id: "chart1", asset: "growth-chart", track: "v3", start: 7.4, duration: 4 },
      { id: "logo1", asset: "logo", track: "v4", start: 0, duration: 11.5, transform: { fit: "none", x: 790, y: 150, scale: 0.7, opacity: 0.9 } },
      { id: "m1", asset: "music", track: "a1", start: 0, in: 0, out: 11.5, audio: { volume: 0.3, fadeOut: 2 } },
    ],
    subtitles: {
      style: { animation: "palavra" },
      items: captions([
        [0.4, "We built this for people"],
        [2.3, "who edit every single day"],
        [4.4, "so the boring part"],
        [6.2, "just takes care of itself"],
        [8.6, "and you keep the creative part"],
      ]),
    },
    editor: { playhead: 2.9, selection: { kind: "clip", id: "lt1" }, chatOpen: true, panel: "library" },
  };
  const file = path.join(DEMO, "Launch video.chris");
  await writeFile(file, JSON.stringify(project, null, 2));

  // A conversation in the chat, as the assistant leaves it after a request.
  const now = Date.now();
  const chats = path.join(DEMO, ".chris-cache", "chats");
  await mkdir(chats, { recursive: true });
  await writeFile(path.join(DEMO, ".chris-cache", "chat.json"), JSON.stringify({ version: 3, current: "demo-chat" }));
  await writeFile(
    path.join(chats, "demo-chat.json"),
    JSON.stringify({
      version: 2,
      id: "demo-chat",
      created: now - 120_000,
      updated: now - 30_000,
      model: "claude-sonnet-5-5",
      effort: "medium",
      agent: "claude",
      items: [
        { kind: "user", text: "Add a lower third with Dana's name when she first appears, and a chart of our growth near the end. Make the subtitles pop word by word.", at: now - 120_000 },
        { kind: "thinking", text: "A lower third is a HyperFrames job; a data chart fits Remotion." },
        { kind: "tool", name: "mcp__editor__get_project", summary: "Read the project", status: "ok" },
        { kind: "tool", name: "mcp__editor__read_skill", summary: "Read the skill chriscut-hyperframes", status: "ok" },
        { kind: "tool", name: "mcp__editor__add_hyperframes", summary: "Placed lower-third at 0.6 s", status: "ok" },
        { kind: "tool", name: "mcp__editor__read_skill", summary: "Read the skill chriscut-remotion", status: "ok" },
        { kind: "tool", name: "mcp__editor__add_animation", summary: "Placed growth-chart at 7.4 s", status: "ok" },
        { kind: "tool", name: "mcp__editor__screenshot", summary: "Looked at the frame at 2.90 s", status: "ok" },
        {
          kind: "assistant",
          text:
            "Done:\n\n- **Lower third** (HyperFrames) from 0.6 s: *Dana Rivera, Head of Product*. Name and role are variables, so you can change them in the inspector.\n- **Growth chart** (Remotion) at 7.4 s, with the bars springing in and a counter up to +64%.\n- **Subtitles** now use the *Highlight* animation, word by word.\n\nEverything is on the timeline and Ctrl+Z undoes it.",
        },
      ],
    }),
  );
  return file;
}

async function settle(page: Page, ms = 2500): Promise<void> {
  await page.waitForFunction(() => window.chrisCut?.state().clips > 0, null, { timeout: 60_000 });
  await page.waitForTimeout(ms);
}

async function main(): Promise<void> {
  if (!existsSync(path.join(ROOT, "dist", "web", "index.html"))) throw new Error("run `npm run build` first");
  const file = await makeProject();
  const { UserSettings } = await import("../src/server/settings.js");
  // A stand-in Claude Code install so the chat shows it as ready; it never runs (sign-in comes from agentAuthStatus).
  const claudeDir = path.join(WORK, "config", "agentes", "claude");
  await mkdir(path.join(claudeDir, "0.0.0"), { recursive: true });
  await writeFile(path.join(claudeDir, "0.0.0", "claude"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await writeFile(path.join(claudeDir, "installed.json"), JSON.stringify({ version: "0.0.0", file: "claude" }));
  const settings = await new UserSettings(process.env.CHRISCUT_SETTINGS).load();
  await settings.update({ locale: "en-US", onboarded: true } as never);
  await settings.setRemotionLicense({ kind: "free" });
  const { setLocale } = await import("../src/i18n/index.js");
  setLocale("en-US");
  const { startServer } = await import("../src/server/server.js");
  const srv = await startServer({ projectFile: file, port: 0, log: false, settings, recursosDir: process.env.CHRISCUT_RECURSOS,
    // No background proxy toast, and Claude shown as signed in (the real CLI never runs here).
    renderHyperframes: false,
    agentAuthStatus: async () => ({ loggedIn: true }),
  });
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ["--enable-blink-features=CanvasDrawElement"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 960 }, deviceScaleFactor: 2, locale: "en-US" });
    await page.addInitScript(() => localStorage.setItem("chrisCut.laneHeight", "34"));
    page.on("pageerror", (e) => console.warn("page error:", e.message));
    await page.goto(srv.url);
    await settle(page, 6000);
    await page.screenshot({ path: path.join(OUT, "editor.png") });
    console.log("editor.png");

    // The lower third opened as a sequence: its layers, keyframes and the inspector.
    const b = (await page.locator('[data-clip="lt1"]').boundingBox())!;
    for (let i = 0; i < 3; i++) {
      await page.mouse.dblclick(b.x + 12, b.y + b.height / 2);
      if (await page.waitForFunction(() => window.chrisCut.sequence.isOpen, null, { timeout: 4000 }).then(() => true, () => false)) break;
    }
    await page.waitForSelector(".tl.seq .seq-el", { timeout: 30_000 });
    await page.waitForTimeout(3000);
    await page.evaluate(() => window.chrisCut.sequence.seek(2.4));
    await page.waitForTimeout(3000);
    await page.screenshot({ path: path.join(OUT, "sequence.png") });
    console.log("sequence.png");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1500);

    // The Remotion chart selected: its zod parameters as inspector fields.
    await page.evaluate(() => {
      window.chrisCut.store.select({ kind: "clip", id: "chart1" });
    });
    await page.evaluate(() => window.chrisCut.seek(10.4));
    await page.waitForTimeout(5000);
    await page.screenshot({ path: path.join(OUT, "remotion.png") });
    console.log("remotion.png");

    // Resources tab.
    await page.locator('button[data-tab="recursos"]').click();
    await page.waitForTimeout(1500);
    // Show the folder as a person would have it, not this machine's scratch path.
    await page.evaluate(() => {
      const code = document.querySelector(".rec-dir code");
      if (code) code.textContent = "~/Documents/ChrisCut/Recursos";
    });
    await page.screenshot({ path: path.join(OUT, "resources.png") });
    console.log("resources.png");

    // Music tab: a live search in the public catalogs (skipped offline).
    try {
      await page.locator('button[data-tab="musicas"]').click();
      await page.waitForSelector(".mus-list .mus-info", { timeout: 25_000 });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: path.join(OUT, "music.png") });
      console.log("music.png");
    } catch (e) {
      console.warn("music.png skipped:", (e as Error).message.split("\n")[0]);
    }
  } finally {
    await browser.close();
    await srv.close();
  }
}

await main();
process.exit(0);
