/**
 * The "Script" panel in the editor: the words of the transcribed clips, and
 * editing the video through them (delete, restore, move, copy/paste, find,
 * follow the playhead). Transcripts are written straight into the project's
 * cache (no ElevenLabs).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { runFfmpeg } from "../src/core/ffmpeg.js";
import { folderName } from "../src/core/folder-names.js";
import { CACHE_DIR } from "../src/core/proxy.js";
import type { Transcript } from "../src/core/transcript.js";
import { t } from "../src/i18n/index.js";
import { startServer, type RunningServer } from "../src/server/server.js";
import { freshDir } from "./helpers.js";

const TEXTS = ["Olá", "pessoal", "hoje", "vamos", "falar", "de", "edição", "é", "muito", "fácil"];
function transcript(assetId: string, texts: string[]): Transcript {
  return {
    assetId,
    language: "pt",
    duration: 10,
    model: "test",
    createdAt: "2026-01-01T00:00:00Z",
    words: texts.map((text, i) => {
      const start = 0.5 + i * 0.5 + (i >= 5 ? 2 : 0);
      return { id: i, text, start, end: start + 0.4, type: "word" as const };
    }),
  };
}

let dir: string;
let srv: RunningServer;
let browser: Browser;
let page: Page;
const errors: string[] = [];

const project = () => page.evaluate(() => window.chrisCut.store.project);
const played = () => page.locator(".script-text .w:not(.cut):not(.pause)").allTextContents();
const struck = () => page.locator(".script-text .w.cut").allTextContents();
const word = (text: string) => page.locator(".script-text .w:not(.cut)", { hasText: new RegExp(`^${text}$`) }).first();
const falaClips = async () => (await project()).clips.filter((c) => c.asset === "fala").length;

/** Drags over words from `a` to `b` (selects them). */
async function select(a: string, b: string): Promise<void> {
  const ra = (await word(a).boundingBox())!;
  const rb = (await word(b).boundingBox())!;
  await page.mouse.move(ra.x + 3, ra.y + ra.height / 2);
  await page.mouse.down();
  await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2, { steps: 5 });
  await page.mouse.move(rb.x + rb.width - 2, rb.y + rb.height / 2, { steps: 2 });
  await page.mouse.up();
}

beforeAll(async () => {
  dir = await freshDir("script-ui");
  const media = path.join(dir, "media");
  await mkdir(media, { recursive: true });
  for (const [name, color] of [["fala", "0x336699"], ["outra", "0x993366"]]) {
    await runFfmpeg([
      "-f", "lavfi", "-i", `color=c=${color}:s=320x180:r=30:d=10`,
      "-f", "lavfi", "-i", "sine=f=330:d=10:sample_rate=48000",
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
      path.join(media, `${name}.mp4`),
    ]);
  }
  await runFfmpeg(["-f", "lavfi", "-i", "sine=f=220:d=12:sample_rate=48000", path.join(media, "musica.wav")]);
  const cache = path.join(dir, CACHE_DIR, folderName("transcripts"));
  await mkdir(cache, { recursive: true });
  await writeFile(path.join(cache, "fala.json"), JSON.stringify({ transcript: transcript("fala", TEXTS), analysis: null }));
  await writeFile(path.join(cache, "outra.json"), JSON.stringify({ transcript: transcript("outra", ["um", "dois", "três", "quatro", "cinco"]), analysis: null }));
  const file = path.join(dir, "Texto.chris");
  await writeFile(
    file,
    JSON.stringify({
      format: { aspect: "16:9", width: 320, height: 180, fps: 30 },
      assets: [
        { id: "fala", type: "video", path: "media/fala.mp4" },
        { id: "outra", type: "video", path: "media/outra.mp4" },
        { id: "musica", type: "audio", path: "media/musica.wav" },
      ],
      tracks: [{ id: "v1" }, { id: "a1" }],
      clips: [
        { id: "c1", asset: "fala", track: "v1", start: 0, in: 0, out: 10, transcript: "t1" },
        { id: "c2", asset: "outra", track: "v1", start: 10, in: 0, out: 2 },
        { id: "m", asset: "musica", track: "a1", start: 0, in: 0, out: 12 },
      ],
    }),
  );
  srv = await startServer({ projectFile: file, port: 0, log: false, renderHyperframes: false, encoderProbe: async () => false });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("chrisCut.chatOpen", "0"));
  await page.goto(srv.url);
  await page.waitForFunction(() => window.chrisCut?.state().clips > 0);
  await page.locator('#leftTabs [data-tab="script"]').click();
  await page.waitForFunction(() => document.querySelectorAll(".script-text .w").length > 10, null, { timeout: 15000 });
});

afterAll(async () => {
  await browser?.close();
  await srv?.close();
});

describe("script panel", () => {
  it("explains itself: the ⓘ card opens right under the button, the first time on its own; Esc or ✕ closes it", async () => {
    const help = page.locator(".script-help");
    await expect.poll(() => help.isVisible()).toBe(true);
    expect(await help.locator("li").count()).toBe(9);
    expect(await help.textContent()).toContain(t("script.howCut"));
    // Right under the ⓘ, at the top of the panel.
    const btn = (await page.locator(".script-tips-btn").boundingBox())!;
    const card = (await help.boundingBox())!;
    expect(card.y).toBeGreaterThan(btn.y + btn.height - 2);
    expect(card.y).toBeLessThan(btn.y + btn.height + 20);
    await help.locator("button").click();
    expect(await help.isVisible()).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem("chrisCut.scriptTips"))).toBe("0");
    await page.locator(".script-tips-btn").click();
    expect(await help.isVisible()).toBe(true);
    await page.keyboard.press("Escape");
    expect(await help.isVisible()).toBe(false);
  });

  it("shows the words of every transcribed clip in timeline order, one paragraph per file", async () => {
    expect(await page.locator("#leftTabs [data-tab=script]").textContent()).toBe(t("script.tab"));
    expect(await played()).toEqual([...TEXTS, "um", "dois", "três"]);
    expect(await page.locator(".script-head .script-file").allTextContents()).toEqual(["fala.mp4", "outra.mp4"]);
    // The 2.1 s silence after "falar" and the 2.6 s at the end of fala.mp4.
    expect(await page.locator(".script-text .w.pause").count()).toBe(2);
    // The music has no transcript: offered to transcribe.
    expect(await page.locator(".script-todo-row").textContent()).toContain("musica.wav");
    expect(await page.locator('[data-act="script-transcribe"]').getAttribute("data-asset")).toBe("musica");
    // The panel is wider while it is open.
    expect(await page.evaluate(() => document.getElementById("left")!.getBoundingClientRect().width)).toBeGreaterThan(380);
  });

  it("clicking a word moves the playhead there; the word being played is highlighted", async () => {
    await word("de").click();
    await expect.poll(() => page.evaluate(() => window.chrisCut.state().time)).toBeCloseTo(5, 1);
    await page.evaluate(() => window.chrisCut.seek(5.6));
    await expect.poll(() => page.locator(".script-text .w.now").textContent()).toBe("edição");
  });

  it("deleting words cuts them from the video; they show struck; undo brings them back", async () => {
    await select("hoje", "vamos");
    expect(await page.locator(".script-text .w.sel").count()).toBe(2);
    await page.keyboard.press("Delete");
    await expect.poll(falaClips).toBe(2);
    expect(await played()).not.toContain("hoje");
    expect(await struck()).toEqual(["hoje", "vamos"]);
    await page.keyboard.press("Control+z");
    await expect.poll(falaClips).toBe(1);
    expect(await struck()).toEqual([]);
  });

  it("struck words come back with Restore", async () => {
    await select("hoje", "vamos");
    await page.locator('[data-act="script-delete"]').click();
    await expect.poll(struck).toEqual(["hoje", "vamos"]);
    const cut = page.locator(".script-text .w.cut");
    const a = (await cut.first().boundingBox())!;
    const b = (await cut.last().boundingBox())!;
    await page.mouse.move(a.x + 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 2, b.y + b.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.locator('[data-act="script-restore"]').click();
    await expect.poll(struck).toEqual([]);
    expect(await played()).toEqual([...TEXTS, "um", "dois", "três"]);
  });

  it("a trim on the timeline shows in the text as struck words", async () => {
    await page.evaluate(() => {
      const st = window.chrisCut.store;
      const p = structuredClone(st.project);
      const c = p.clips.find((x) => x.asset === "fala" && x.start === 0)!;
      c.out = 4;
      for (const o of p.clips) if (o.asset === "outra") o.start = 4;
      st.apply(p);
    });
    await expect.poll(struck).toEqual(["de", "edição", "é", "muito", "fácil"]);
    await page.keyboard.press("Control+z");
    await expect.poll(struck).toEqual([]);
  });

  it("dragging a selection onto another word moves the sentence", async () => {
    await select("Olá", "pessoal");
    const from = (await word("Olá").boundingBox())!;
    const to = (await word("fácil").boundingBox())!;
    await page.mouse.move(from.x + 4, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width - 3, to.y + to.height / 2, { steps: 8 });
    expect(await page.locator(".script-text .w.drop-after").count()).toBe(1);
    await page.mouse.up();
    await expect.poll(played).toEqual([...TEXTS.slice(2), "Olá", "pessoal", "um", "dois", "três"]);
    await page.keyboard.press("Control+z");
    await expect.poll(played).toEqual([...TEXTS, "um", "dois", "três"]);
  });

  it("Ctrl + click picks words apart from each other: delete them at once, or move them together", async () => {
    await word("Olá").click();
    await word("hoje").click({ modifiers: ["Control"] });
    await word("edição").click({ modifiers: ["Control"] });
    await word("fácil").click({ modifiers: ["Control"] });
    expect(await page.locator(".script-text .w.sel").allTextContents()).toEqual(["hoje", "edição", "fácil"]);
    // Ctrl + click again takes one out.
    await word("fácil").click({ modifiers: ["Control"] });
    expect(await page.locator(".script-text .w.sel").allTextContents()).toEqual(["hoje", "edição"]);
    await page.keyboard.press("Delete");
    await expect.poll(played).toEqual(TEXTS.filter((w) => w !== "hoje" && w !== "edição").concat(["um", "dois", "três"]));
    await page.keyboard.press("Control+z");
    await expect.poll(played).toEqual([...TEXTS, "um", "dois", "três"]);
    // Pick two, drag them after "fácil": they go there together, in their order.
    await word("Olá").click({ modifiers: ["Control"] });
    await word("vamos").click({ modifiers: ["Control"] });
    const from = (await word("vamos").boundingBox())!;
    const to = (await word("fácil").boundingBox())!;
    await page.mouse.move(from.x + 4, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width - 3, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect.poll(played).toEqual(["pessoal", "hoje", ...TEXTS.slice(4), "Olá", "vamos", "um", "dois", "três"]);
    await page.keyboard.press("Control+z");
    await expect.poll(played).toEqual([...TEXTS, "um", "dois", "três"]);
  });

  it("copies and pastes words before the cursor", async () => {
    await select("muito", "fácil");
    await page.keyboard.press("Control+c");
    await word("Olá").click();
    await page.keyboard.press("Control+v");
    await expect.poll(played).toEqual(["muito", "fácil", ...TEXTS, "um", "dois", "três"]);
    await page.keyboard.press("Control+z");
    await expect.poll(played).toEqual([...TEXTS, "um", "dois", "três"]);
  });

  it("finds words (accents ignored) and jumps to them", async () => {
    await page.evaluate(() => window.chrisCut.seek(0));
    await page.locator(".script-find").fill("edicao");
    await expect.poll(() => page.locator(".script-count").textContent()).toBe(t("script.findCount", { i: 1, n: 1 }));
    expect(await page.locator(".script-text .w.hit.cur").textContent()).toBe("edição");
    await page.locator(".script-find").press("Enter");
    await expect.poll(() => page.evaluate(() => window.chrisCut.state().time)).toBeCloseTo(5.5, 1);
    await page.locator(".script-find").fill("nada disso");
    expect(await page.locator(".script-count").textContent()).toBe(t("script.findNone"));
    await page.locator(".script-find").fill("");
  });

  it("an edit redraws only what changed: the other words stay the same elements (quick on long videos)", async () => {
    await page.evaluate(() => {
      const w = [...document.querySelectorAll<HTMLElement>(".script-text .w")];
      (window as unknown as { keep: HTMLElement[] }).keep = [w.find((e) => e.textContent === "um")!, w.find((e) => e.textContent === "Olá")!];
    });
    await select("muito", "fácil");
    await page.keyboard.press("Delete");
    await expect.poll(struck).toEqual(["muito", "fácil"]);
    // "um" is another clip's (kept); "Olá" is in the clip that was cut, which is drawn again.
    expect(await page.evaluate(() => (window as unknown as { keep: HTMLElement[] }).keep.map((e) => e.isConnected))).toEqual([true, false]);
    await page.keyboard.press("Control+z");
    await expect.poll(played).toEqual([...TEXTS, "um", "dois", "três"]);
    expect(await page.locator(".script-text .w.cut").count()).toBe(0);
  });

  it("dragging a file's tag moves its whole paragraph before another one", async () => {
    const tags = page.locator(".script-head .script-tag");
    const from = (await tags.nth(1).boundingBox())!;
    const target = (await page.locator("section.script-block").first().boundingBox())!;
    await page.mouse.move(from.x + 10, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + 40, target.y + 6, { steps: 8 });
    // The paragraph it would go before is marked.
    expect(await page.locator("section.script-block").first().getAttribute("class")).toContain("drop-above");
    await page.mouse.up();
    await expect.poll(() => page.locator(".script-head .script-file").allTextContents()).toEqual(["outra.mp4", "fala.mp4"]);
    const p = await project();
    expect(p.clips.find((c) => c.id === "c2")!.start).toBe(0);
    expect(p.clips.find((c) => c.id === "c1")!.start).toBe(2);
    expect(p.clips.find((c) => c.id === "m")!.start).toBe(0); // the music across it stays
    await page.keyboard.press("Control+z");
    await expect.poll(() => page.locator(".script-head .script-file").allTextContents()).toEqual(["fala.mp4", "outra.mp4"]);
    // A click on a tag goes to the paragraph's start.
    await tags.nth(1).click();
    await expect.poll(() => page.evaluate(() => window.chrisCut.state().time)).toBeCloseTo(10, 1);
  });

  it("Delete with the panel focused but nothing selected does not touch the timeline", async () => {
    await page.evaluate(() => window.chrisCut.store.select({ kind: "clip", id: "m" }));
    await page.locator(".script-body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Delete");
    expect((await project()).clips.some((c) => c.id === "m")).toBe(true);
    expect(errors).toEqual([]);
  });
});
