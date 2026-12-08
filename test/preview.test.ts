/**
 * Preview vs render: opens the browser UI in headless Chrome, seeks to a few
 * instants and compares the preview (canvas + subtitle overlay) with the frame
 * the final render produced at the same instant, using ffmpeg's SSIM.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { makeSample } from "../examples/make-sample.js";
import { loadProject } from "../src/core/project-io.js";
import { render } from "../src/render/render.js";
import { startServer, type RunningServer } from "../src/server/server.js";
import { comparePreview } from "./compare.js";
import { freshDir } from "./helpers.js";

const ROOT = path.resolve(import.meta.dirname, "..");
let srv: RunningServer;
let browser: Browser;
let page: Page;
let dir: string;
let renderFile: string;
const errors: string[] = [];

beforeAll(async () => {
  if (!existsSync(path.join(ROOT, "dist", "web", "index.html"))) {
    await build({ configFile: path.join(ROOT, "vite.config.ts"), logLevel: "warn" });
  }
  dir = await freshDir("preview");
  const file = await makeSample(dir, { long: false });
  renderFile = (await render(await loadProject(file))).output;
  srv = await startServer({ projectFile: file, port: 0, log: false });
  // Wait for background proxies so the preview uses them, as a user would.
  for (;;) {
    const jobs = (await (await fetch(srv.url + "/api/jobs")).json()) as { status: string }[];
    if (jobs.every((j) => j.status === "done")) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(srv.url);
  await page.waitForFunction(() => window.chrisEditor?.state().clips > 0);
});

afterAll(async () => {
  await browser?.close();
  await srv?.close();
});

const compare = (t: number, name: string) => comparePreview(page, renderFile, t, path.join(dir, `preview-${name}.png`));

describe("preview matches the render", () => {
  // 0.5 s: base + logo + subtitle 1 | 1.6 s: transition with chroma key + rotated b-roll
  // 2.0 s: cut to the zoomed clip, under the transition | 3.2 s: zoomed clip + subtitle 3
  for (const t of [0.5, 1.6, 2.0, 3.2]) {
    it(`t=${t}s`, async () => {
      const r = await compare(t, String(t));
      console.log(`t=${t}: mean diff ${r.mean.toFixed(2)}, pixels off ${(r.bad * 100).toFixed(2)}%`);
      // Measured on this sample: mean ≈ 5–7, off ≈ 1–4% (edges of a high-detail
      // test pattern and sub-pixel text differences between Chrome and libass).
      expect(r.mean).toBeLessThan(9);
      expect(r.bad).toBeLessThan(0.08);
    });
  }

  it("subtitle text is on screen at the right time", async () => {
    await page.evaluate(() => window.chrisEditor.seek(0.5));
    expect(await page.locator(".subtitle").allTextContents()).toEqual(["Olá! Este é o chris-editor-2000."]);
    await page.evaluate(() => window.chrisEditor.seek(1.3));
    expect(await page.locator(".subtitle").count()).toBe(0);
  });

  it("plays in real time", async () => {
    await page.evaluate(() => (window.chrisEditor.engine.seek(0), window.chrisEditor.engine.play()));
    await page.waitForTimeout(1500);
    const st = await page.evaluate(() => window.chrisEditor.state());
    expect(st.playing).toBe(true);
    expect(st.time).toBeGreaterThan(1.2);
    expect(st.time).toBeLessThan(1.8);
    await page.evaluate(() => window.chrisEditor.engine.pause());
  });

  it("switching to 16:9 updates the project and the preview", async () => {
    await page.click('#aspect button[data-aspect="16:9"]');
    await page.waitForFunction(() => {
      const c = document.getElementById("preview") as HTMLCanvasElement;
      return c.width > c.height;
    });
    // The UI saves shortly after an edit (debounced).
    await page.waitForFunction(() => window.chrisEditor.state().saveState === "saved");
    const s = await (await fetch(srv.url + "/api/project")).json();
    expect(s.project.format.aspect).toBe("16:9");
    await page.click('#aspect button[data-aspect="9:16"]');
  });

  it("timeline playhead and click-to-seek line up with the ruler", async () => {
    await page.evaluate(() => window.chrisEditor.seek(2));
    const geo = await page.evaluate(() => {
      const ruler = document.querySelector(".tl-ruler")!.getBoundingClientRect();
      const head = document.querySelector(".tl-playhead")!.getBoundingClientRect();
      // The ruler runs past the end (room to drag clips); .tl-end marks the duration.
      const end = document.querySelector(".tl-end")!.getBoundingClientRect();
      return { ruler: { left: ruler.left, width: end.left - ruler.left, top: ruler.top }, head: head.left + head.width / 2 };
    });
    const d = (await page.evaluate(() => window.chrisEditor.state())).duration;
    expect(Math.abs(geo.head - (geo.ruler.left + (2 / d) * geo.ruler.width))).toBeLessThan(2);
    // Click at 75% of the lanes → 75% of the duration.
    await page.mouse.click(geo.ruler.left + geo.ruler.width * 0.75, geo.ruler.top + 10);
    const t = (await page.evaluate(() => window.chrisEditor.state())).time;
    expect(t).toBeCloseTo(d * 0.75, 1);
  });

  it("shows the original file when paused", async () => {
    await page.evaluate(() => window.chrisEditor.seek(0.8));
    await page.waitForFunction(
      () => [...document.querySelectorAll<HTMLVideoElement>("#media video")].some((v) => v.src.includes("variant=original") && v.readyState >= 2),
      null,
      { timeout: 5000 },
    );
  });

  it("reloads when an agent edits the project file on disk", async () => {
    const file = path.join(dir, "Exemplo.chris");
    const p = JSON.parse(await readFile(file, "utf8"));
    p.subtitles.items[0].text = "Editado pelo agente";
    await writeFile(file, JSON.stringify(p, null, 2));
    await page.evaluate(() => window.chrisEditor.seek(0.5));
    await page.waitForFunction(() => document.querySelector(".subtitle")?.textContent === "Editado pelo agente", null, { timeout: 5000 });
  });

  it("no errors in the page", () => {
    expect(errors).toEqual([]);
  });
});
