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
import { build } from "vite";
import { makeSample } from "../examples/make-sample.js";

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
    if (!existsSync(path.join(ROOT, "dist", "web", "index.html"))) await build({ configFile: path.join(ROOT, "vite.config.ts"), logLevel: "warn" });
    const dir = path.join(ROOT, "test", ".tmp", "desktop");
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    const file = await makeSample(path.join(dir, "proj"), { long: false });
    const env = { ...process.env, CHRIS_EDITOR_SETTINGS: path.join(dir, "settings", "settings.json"), CHRIS_EDITOR_RECURSOS: path.join(dir, "rec") };
    const launch = (...args: string[]) => electron.launch({ args: [ROOT, "--no-sandbox", ...args], env });

    // First run: start screen, no recent projects.
    app = await launch();
    let w = await app.firstWindow();
    await w.waitForSelector("#new");
    expect(await w.textContent("#recent")).toContain("Nenhum projeto");
    await app.close();

    // A .chris file given on the command line (double click, "Abrir com").
    expect(path.basename(file)).toBe("Exemplo.chris");
    app = await launch(file);
    w = await app.firstWindow();
    await w.waitForFunction(() => window.chrisEditor?.state().clips > 0, null, { timeout: 30000 });
    expect(await w.evaluate(() => typeof window.chrisDesktop?.pickFolder)).toBe("function");
    // Arquivo › Configurações… opens the settings dialog.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("menu", "settings"));
    await w.waitForSelector("dialog.settings");
    expect(await w.textContent(".set-foot")).toContain(path.join(dir, "settings", "settings.json"));
    const menu = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => i.label));
    expect(menu).toEqual(expect.arrayContaining(["Arquivo", "Exibir", "Ajuda"]));
    await app.close();
    expect(JSON.parse(await readFile(path.join(dir, "settings", "desktop.json"), "utf8")).recent).toEqual([file]);

    // Next run: it is in the recent list and opens from there.
    app = await launch();
    w = await app.firstWindow();
    await w.waitForSelector("#recent li button");
    expect(await w.textContent("#recent")).toContain(file);
    expect(await w.textContent("#recent li .name")).toBe("Exemplo");
    await w.click("#recent li button");
    await w.waitForFunction(() => window.chrisEditor?.state().clips > 0, null, { timeout: 30000 });
  });
});
