/**
 * The desktop app (Electron), run from the sources: start screen, opening a
 * project, the settings, the menu and the recent projects. Needs a display
 * (on Linux CI: xvfb-run); skipped without one.
 */
import { afterEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { _electron as electron, type ElectronApplication } from "playwright";
import { makeSample } from "../examples/make-sample.js";
import { t } from "../src/i18n/index.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const MAIN = path.join(ROOT, "dist", "electron", "main.js");
const canRun = process.platform === "win32" || process.platform === "darwin" || !!process.env.DISPLAY;

let app: ElectronApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe.skipIf(!canRun)("desktop app", () => {
  it("start screen → project → settings → menu → recent projects", async () => {
    if (!existsSync(MAIN)) throw new Error("rode `npm run build` antes");
    const dir = path.join(ROOT, "test", ".tmp", "desktop");
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    const file = await makeSample(path.join(dir, "proj"), { long: false });
    const env = { ...process.env, CHRISCUT_SETTINGS: path.join(dir, "settings", "settings.json"), CHRISCUT_RECURSOS: path.join(dir, "rec"), CHRISCUT_AGENTS_SYSTEM: "0" };
    const launch = (...args: string[]) => electron.launch({ args: [ROOT, "--no-sandbox", ...args], env });

    // First run: the setup (onboarding); finishing it leads to the start screen, with no recent projects.
    app = await launch();
    let w = await app.firstWindow();
    await w.waitForSelector("body.ob .ob-hero");
    expect(await w.textContent(".ob-body h1")).toContain(t("onboarding.h1b"));
    // Every step before the summary (one of them: Remotion animations).
    for (let i = 0; i < 6; i++) await w.click("#next");
    await w.waitForSelector(".ob-summary");
    await w.click("#next");
    await w.waitForSelector("#new");
    expect(JSON.parse(await readFile(path.join(dir, "settings", "settings.json"), "utf8")).onboarded).toBe(true);
    expect(await w.textContent("#recent")).toContain(t("start.empty"));
    await app.close();

    // A .chris file given on the command line (double click, "Abrir com").
    expect(path.basename(file)).toBe("Exemplo.chris");
    app = await launch(file);
    w = await app.firstWindow();
    await w.waitForFunction(() => window.chrisCut?.state().clips > 0, null, { timeout: 30000 });
    expect(await w.evaluate(() => typeof window.chrisDesktop?.pickFolder)).toBe("function");
    // HTML-in-Canvas is on (CanvasDrawElement flag in Electron 45): animations play live in the preview.
    expect(await w.evaluate(() => window.chrisCut.engine.liveSupported)).toBe(true);
    // Arquivo › Configurações… opens the settings dialog.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "settings"));
    await w.waitForSelector("dialog.settings");
    expect(await w.textContent(".set-foot")).toContain(path.join(dir, "settings", "settings.json"));
    const menu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => i.label));
    expect(menu).toEqual(expect.arrayContaining([t("render.file"), t("desktop.mView"), t("desktop.mHelp")]));
    await app.close();
    expect(JSON.parse(await readFile(path.join(dir, "settings", "desktop.json"), "utf8")).recent).toEqual([file]);

    // Next run: it is in the recent list and opens from there.
    app = await launch();
    w = await app.firstWindow();
    await w.waitForSelector("#recent li button");
    expect(await w.textContent("#recent")).toContain(file);
    expect(await w.textContent("#recent li .name")).toBe("Exemplo");
    await w.click("#recent li button");
    await w.waitForFunction(() => window.chrisCut?.state().clips > 0, null, { timeout: 30000 });
  });
});
