/**
 * HyperFrames: animations as clips on the timeline (rendered to WebM with
 * transparency, in the preview and in the render) and the animated subtitles
 * (UFCAT word-by-word pattern) made with HyperFrames on export. Real renders,
 * with Playwright's headless Chrome (vitest.config.ts sets
 * HYPERFRAMES_BROWSER_PATH).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { makeSample } from "../examples/make-sample.js";
import { captionGroups, captionsHtml, groupWords, itemWords, ufcatCaptionStyle } from "../src/core/captions.js";
import { ffmpegPath } from "../src/core/ffmpeg.js";
import { parseComposition } from "../src/core/hyperframes.js";
import { loadProject } from "../src/core/project-io.js";
import { ProbeCache } from "../src/core/probe.js";
import { render } from "../src/render/render.js";
import { parseProject } from "../src/schema/project.js";
import { startServer, type RunningServer } from "../src/server/server.js";
import type { ProjectSnapshot } from "../src/server/types.js";
import { fakeAgent } from "./fake-agent.js";
import { freshDir, near, pixelAt } from "./helpers.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);

/** Every RGB pixel of a region of an image/video frame. */
function region(file: string, x: number, y: number, w: number, h: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ["-v", "error", "-i", file, "-frames:v", "1", "-vf", `crop=${w}:${h}:${x}:${y},format=rgb24`, "-f", "rawvideo", "-"]);
    const chunks: Buffer[] = [];
    p.stdout.on("data", (d: Buffer) => chunks.push(d));
    p.on("close", (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg ${code}`))));
  });
}
function count(buf: Buffer, rgb: number[], tol = 40): number {
  let n = 0;
  for (let i = 0; i + 2 < buf.length; i += 3) if (near([buf[i], buf[i + 1], buf[i + 2]], rgb, tol)) n++;
  return n;
}
/** Rows (from the top of the region) that contain a color. */
function rowsWith(buf: Buffer, w: number, rgb: number[], tol = 40): number[] {
  const rows: number[] = [];
  for (let y = 0; y < buf.length / 3 / w; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (near([buf[i], buf[i + 1], buf[i + 2]], rgb, tol)) {
        rows.push(y);
        break;
      }
    }
  }
  return rows;
}

const ORANGE = [0xfc, 0x83, 0x1e];

describe("animated subtitles: grouping (UFCAT rules)", () => {
  const w = (text: string, start: number, end = start + 0.3) => ({ text, start, end });

  it("phrases of up to N words; never ending on an article or preposition", () => {
    const words = ["A", "universidade", "transforma", "a", "nossa", "região", "todos", "os", "dias"].map((t, i) => w(t, i * 0.3, i * 0.3 + 0.28));
    const g = groupWords(words, 3, 100).map((x) => x.map((y) => y.text).join(" "));
    expect(g).toEqual(["A universidade transforma", "a nossa região", "todos os dias"]);
    const g4 = groupWords(words, 4, 100).map((x) => x.map((y) => y.text).join(" "));
    // "transforma a" would end on "a": it goes to the next phrase.
    expect(g4[0]).toBe("A universidade transforma");
    expect(g4[1]).toBe("a nossa região todos");
  });

  it("a pause, the end of a sentence or the width limit end a phrase", () => {
    expect(groupWords([w("Olá.", 0), w("Tudo", 0.3), w("bem", 0.6)], 5, 100).map((x) => x.length)).toEqual([1, 2]);
    expect(groupWords([w("um", 0, 0.2), w("dois", 1)], 5, 100).map((x) => x.length)).toEqual([1, 1]);
    expect(groupWords([w("palavragrande", 0), w("outragrande", 0.3)], 5, 15).map((x) => x.length)).toEqual([1, 1]);
  });

  it("without word timings, words are spread over the subtitle by length", () => {
    const { words, timed } = itemWords({ start: 1, end: 3, text: "eu vou embora" });
    expect(timed).toBe(false);
    expect(words[0].start).toBe(1);
    expect(words.at(-1)!.end).toBeCloseTo(3, 6);
    expect(words[2].end - words[2].start).toBeGreaterThan(words[0].end - words[0].start);
  });

  it("phrases move up while a tarja is on screen", () => {
    const p = parseProject({
      format: { aspect: "9:16" },
      subtitles: { style: ufcatCaptionStyle(1080, 1920), items: [{ start: 0, end: 1, text: "antes da tarja" }, { start: 5, end: 6, text: "com tarja" }] },
    });
    expect(captionGroups(p).map((g) => g.words.map((x) => x.text).join(" "))).toEqual(["antes da tarja", "com tarja"]);
    const html = captionsHtml(p, { duration: 7, tarjas: [{ start: 4, end: 8 }], gsapUrl: "gsap.min.js", fonts: [] });
    const bottoms = [...html.matchAll(/id="g\d" style="left:[\d.]+px;bottom:([\d.]+)px"/g)].map((m) => Number(m[1]));
    expect(bottoms[0]).toBe(1920 - 1248);
    expect(bottoms[1]).toBeCloseTo(1920 - 1248 + 1920 * 0.135, 3);
    expect(html).toContain('data-composition-id="main"');
    expect(html).toContain('"#FC831E"');
  });

  it("reads a composition's size and length", () => {
    expect(parseComposition('<div id="r" data-composition-id="x" data-width="1080" data-height="1920" data-duration="3.5"></div>')).toMatchObject({ width: 1080, height: 1920, duration: 3.5, fps: 30 });
    expect(() => parseComposition("<div></div>")).toThrow(/data-composition-id/);
  });
});

describe("HyperFrames in the editor (real renders)", () => {
  let dir: string;
  let srv: RunningServer;
  let browser: Browser;
  let page: Page;
  const agent = fakeAgent();
  const errors: string[] = [];
  const snap = async () => (await (await fetch(srv.url + "/api/project")).json()) as ProjectSnapshot;

  beforeAll(async () => {
    if (!existsSync(path.join(ROOT, "dist", "web", "index.html"))) await build({ configFile: path.join(ROOT, "vite.config.ts"), logLevel: "warn" });
    dir = await freshDir("hyperframes");
    const file = await makeSample(dir, { long: false });
    // An animation like the agent would write: a red square sliding in, transparent background.
    const anim = path.join(dir, "animacoes", "caixa");
    await mkdir(anim, { recursive: true });
    await copyFile(require.resolve("gsap/dist/gsap.min.js"), path.join(anim, "gsap.min.js"));
    await writeFile(
      path.join(anim, "index.html"),
      `<!doctype html><html><head><meta charset="UTF-8"/><script src="gsap.min.js"></script>
<style>html,body{margin:0;width:1080px;height:1920px;overflow:hidden;background:transparent}#box{position:absolute;left:100px;top:300px;width:300px;height:300px;background:#ff0000}</style></head>
<body><div id="root" data-composition-id="main" data-start="0" data-duration="2" data-width="1080" data-height="1920">
<div id="box"></div>
<script>window.__timelines=window.__timelines||{};var tl=gsap.timeline({paused:true});tl.from("#box",{x:-400,duration:0.5});tl.set({},{},2);window.__timelines["main"]=tl;</script>
</div></body></html>`,
    );
    srv = await startServer({ projectFile: file, port: 0, log: false, agentQuery: agent.query });
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("chrisEditor.chatOpen", "0"));
    await page.goto(srv.url);
    await page.waitForFunction(() => window.chrisEditor?.state().clips > 0);
  });

  afterAll(async () => {
    await browser?.close();
    await srv?.close();
  });

  it("the agent puts an animation on the timeline; the editor renders it with transparency", async () => {
    agent.script.push([{ tools: [{ name: "add_hyperframes", input: { path: "animacoes/caixa", start: 0.5, role: "tarja", name: "Caixa" } }] }, { text: "Coloquei a animação." }]);
    await fetch(srv.url + "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "põe a caixa" }) });
    await expect.poll(() => agent.results[0]?.length ?? 0, { timeout: 20000 }).toBe(1);
    const s0 = await snap();
    const asset = s0.project.assets.find((a) => a.type === "hyperframes")!;
    expect(asset).toMatchObject({ name: "caixa", path: path.join("animacoes", "caixa", "index.html") });
    const clip = s0.project.clips.find((c) => c.asset === asset.id)!;
    expect(clip).toMatchObject({ start: 0.5, role: "tarja", name: "Caixa" });
    expect(s0.project.tracks.find((t) => t.id === clip.track)!.name).toBe("Tarja");
    expect(s0.media[asset.id]).toMatchObject({ kind: "video", duration: 2, width: 1080, height: 1920, alpha: true });

    // The block shows on the timeline (rendering, then ready).
    await page.waitForSelector(`[data-clip="${clip.id}"]`);
    await expect.poll(async () => (await snap()).media[asset.id].hyperframes?.status, { timeout: 120000, interval: 500 }).toBe("ready");
    await expect.poll(() => page.locator(`[data-clip="${clip.id}"]`).textContent()).toContain("✦ Caixa");

    // The agent sees it described in the moment.
    agent.script.push([{ text: "ok" }]);
    await fetch(srv.url + "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "e agora?", context: { time: 1.5 } }) });
    await expect.poll(() => agent.calls.length).toBe(2);
    expect(agent.calls[1].prompt).toMatch(/clipe "[^"]+", animação HyperFrames "caixa", trilha "Tarja", 0\.5–2\.5 s.*papel: tarja/);
  });

  it("the final render overlays the animation (its transparent parts show what is below)", async () => {
    const lp = await loadProject(path.join(dir, "project.json"));
    const out = path.join(dir, "out", "f.png");
    await render(lp, { still: true, range: { start: 1.5, end: 2.5 }, output: out, probeCache: new ProbeCache() });
    expect(near(await pixelAt(out, 0, 250, 450), [255, 0, 0])).toBe(true);
    expect(near(await pixelAt(out, 0, 700, 450), [255, 0, 0])).toBe(false);
  });

  it("editing the animation renders it again", async () => {
    const f = path.join(dir, "animacoes", "caixa", "index.html");
    await writeFile(f, (await readFile(f, "utf8")).replace("#ff0000", "#0000ff"));
    const s0 = await snap();
    const id = s0.project.assets.find((a) => a.type === "hyperframes")!.id;
    const before = s0.media[id].url;
    await expect.poll(async () => (await snap()).media[id].url, { timeout: 20000 }).not.toBe(before);
    await expect.poll(async () => (await snap()).media[id].hyperframes?.status, { timeout: 120000, interval: 500 }).toBe("ready");
  });

  it("animated subtitles: UFCAT look in the render, moved up during the tarja; the preview plays the same composition", async () => {
    const s0 = await snap();
    const project = structuredClone(s0.project);
    project.subtitles.style = { ...project.subtitles.style, ...ufcatCaptionStyle(1080, 1920) } as typeof project.subtitles.style;
    project.subtitles.items = [
      { start: 0.3, end: 1.2, text: "Bom dia" },
      { start: 3, end: 3.9, text: "Universidade Federal" },
    ];
    await fetch(srv.url + "/api/project", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(project) });

    const lp = await loadProject(path.join(dir, "project.json"));
    const a = path.join(dir, "out", "cap-a.png");
    const b = path.join(dir, "out", "cap-b.png");
    // "dia" at 1 s (the phrase overlaps the tarja, 0.5–2.5 s: raised); "Federal" while it is being said at 3.75 s (no tarja).
    await render(lp, { still: true, range: { start: 1, end: 1.5 }, output: a, probeCache: new ProbeCache() });
    await render(lp, { still: true, range: { start: 3.75, end: 4 }, output: b, probeCache: new ProbeCache() });
    const ra = await region(a, 0, 900, 1080, 400);
    const rb = await region(b, 0, 900, 1080, 400);
    // White text with the cinza noite outline above y 1248; the word being said in orange.
    expect(count(ra, [255, 255, 255], 20) + count(ra, ORANGE)).toBeGreaterThan(500);
    expect(count(rb, ORANGE)).toBeGreaterThan(500);
    const rowsB = rowsWith(rb, 1080, ORANGE);
    expect(900 + rowsB.at(-1)!).toBeLessThan(1260);
    // The cinza noite outline marks where each phrase is: raised by 13.5% of the height (≈ 259 px) during the tarja.
    const OUTLINE = [0x0d, 0x24, 0x28];
    const topA = rowsWith(ra, 1080, OUTLINE, 25)[0];
    const topB = rowsWith(rb, 1080, OUTLINE, 25)[0];
    expect(topB - topA).toBeGreaterThan(200);

    // The preview: the composition in an iframe, sought with the playhead.
    await page.reload();
    await page.waitForFunction(() => window.chrisEditor?.state().clips > 0);
    await page.evaluate(() => window.chrisEditor.seek(3.75));
    await page.waitForFunction(() => {
      const f = document.querySelector<HTMLIFrameElement>("iframe.captions-layer");
      const tl = (f?.contentWindow as unknown as { __timelines?: Record<string, { time(): number }> } | null)?.__timelines?.main;
      return f && f.style.display !== "none" && tl && Math.abs(tl.time() - 3.75) < 0.01;
    });
    // The static layer is not drawn on top of it.
    expect(await page.locator(".subtitle-layer .subtitle").count()).toBe(0);
  });

  it("no errors in the page", () => {
    expect(errors).toEqual([]);
  });
});
