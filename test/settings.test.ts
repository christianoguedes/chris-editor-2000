/**
 * User settings (⚙): how Claude Code signs in (account or API key; the key is
 * saved apart, never sent back), default model and effort (used by the chat),
 * recursos folder and preview quality. The key check and Claude Code are
 * faked: no call to the real API or CLI.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { makeSample } from "../examples/make-sample.js";
import { getProxyShortSide } from "../src/core/proxy.js";
import { startServer, type RunningServer } from "../src/server/server.js";
import { UserSettings } from "../src/server/settings.js";
import type { SettingsView } from "../src/server/types.js";
import { fakeAgent } from "./fake-agent.js";
import { freshDir } from "./helpers.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const GOOD = "sk-ant-test-0000000000wxyz";

let dir: string;
let srv: RunningServer;
let settings: UserSettings;
let browser: Browser;
let page: Page;
const agent = fakeAgent();
const errors: string[] = [];
let loginState = { loggedIn: false } as { loggedIn: boolean; email?: string };

beforeAll(async () => {
  if (!existsSync(path.join(ROOT, "dist", "web", "index.html"))) await build({ configFile: path.join(ROOT, "vite.config.ts"), logLevel: "warn" });
  dir = await freshDir("settings");
  const file = await makeSample(path.join(dir, "proj"), { long: false });
  settings = await new UserSettings(path.join(dir, "user", "settings.json")).load();
  srv = await startServer({
    projectFile: file,
    port: 0,
    log: false,
    settings,
    agentQuery: agent.query,
    agentAuthStatus: async () => loginState,
    keyCheck: async (key) => {
      if (key !== GOOD) throw new Error("Chave inválida.");
    },
  });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => void d.accept());
  await page.addInitScript(() => localStorage.setItem("chrisEditor.chatOpen", "0"));
  await page.goto(srv.url);
  await page.waitForFunction(() => window.chrisEditor?.state().clips > 0);
});

afterAll(async () => {
  await browser?.close();
  await srv?.close();
});

describe("settings", () => {
  it("starts with defaults and no key", async () => {
    const s = (await (await fetch(srv.url + "/api/settings")).json()) as SettingsView;
    expect(s).toMatchObject({ model: "claude-opus-5-5", effort: "medium", proxySize: 720, apiKey: { source: "none" }, agentAuth: "subscription" });
    expect(getProxyShortSide()).toBe(720);
  });

  it("Claude Code: shows the account state; the key fields only with \"Chave da API\"", async () => {
    await page.click("#settings");
    await expect.poll(() => page.locator(".set-acct").textContent()).toContain("não está conectado");
    expect(await page.locator("dialog.settings button:has-text('Entrar com a conta Claude')").count()).toBe(1);
    expect(await page.locator("dialog.settings input[type=password][placeholder^=sk-ant]").isVisible()).toBe(false);
    await page.selectOption("dialog.settings select >> nth=0", "apiKey");
    await expect.poll(async () => ((await (await fetch(srv.url + "/api/settings")).json()) as SettingsView).agentAuth).toBe("apiKey");
    await expect.poll(() => page.locator("dialog.settings input[type=password][placeholder^=sk-ant]").isVisible()).toBe(true);
  });

  it("a wrong key is reported; a good one is saved apart and never sent back", async () => {
    await page.fill("dialog.settings input[type=password][placeholder^=sk-ant]", "sk-ant-errada");
    await page.click("text=Salvar chave");
    await expect.poll(() => page.locator(".set-status").textContent()).toContain("Chave inválida");
    await page.fill("dialog.settings input[type=password][placeholder^=sk-ant]", GOOD);
    await page.click("text=Salvar chave");
    await expect.poll(() => page.locator(".set-status").textContent()).toContain("funcionando");
    expect(await page.locator(".set-key-state").textContent()).toContain("…wxyz");
    const body = await (await fetch(srv.url + "/api/settings")).text();
    expect(body).not.toContain(GOOD);
    expect(await readFile(settings.file, "utf8")).not.toContain(GOOD);
    expect(await readFile(path.join(dir, "user", "anthropic-key"), "utf8")).toBe(GOOD);
  });

  it("default model and effort go to the settings file and to the chat", async () => {
    await page.selectOption("dialog.settings select >> nth=1", "claude-sonnet-5-5");
    await expect.poll(() => page.locator(".set-status").textContent()).toContain("Modelo padrão salvo");
    await page.selectOption("dialog.settings select >> nth=2", "high");
    await expect.poll(async () => JSON.parse(await readFile(settings.file, "utf8"))).toMatchObject({ model: "claude-sonnet-5-5", effort: "high" });
    // The file is written before the open conversation is reconfigured: wait for the chat itself.
    await expect.poll(async () => (await (await fetch(srv.url + "/api/chat")).json()) as { model: string; effort: string }).toMatchObject({ model: "claude-sonnet-5-5", effort: "high" });
    await fetch(srv.url + "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "oi", context: {} }) });
    await expect.poll(() => agent.calls.length).toBeGreaterThan(0);
    expect(agent.calls[0].options).toMatchObject({ model: "claude-sonnet-5-5", effort: "high" });
    // With "Chave da API", Claude Code gets the saved key.
    expect(agent.calls[0].options.env?.ANTHROPIC_API_KEY).toBe(GOOD);
  });

  it("recursos folder and preview quality", async () => {
    const rec = path.join(dir, "MeusRecursos");
    await page.fill("dialog.settings .set-row input[type=text]", rec);
    await page.locator("dialog.settings .set-row input[type=text]").press("Enter");
    await page.locator("dialog.settings .set-row input[type=text]").blur();
    await expect.poll(async () => ((await (await fetch(srv.url + "/api/settings")).json()) as SettingsView).recursosDir).toBe(rec);
    await fetch(srv.url + "/api/recursos"); // the category folders are created when listed
    expect(existsSync(path.join(rec, "Logos"))).toBe(true);
    await page.selectOption("dialog.settings select >> nth=3", "480");
    await expect.poll(() => getProxyShortSide()).toBe(480);
    const s = (await (await fetch(srv.url + "/api/settings")).json()) as SettingsView;
    expect(s).toMatchObject({ recursosDir: rec, recursosDirIsDefault: false, proxySize: 480 });
  });

  it("survives a restart", async () => {
    const again = await new UserSettings(settings.file).load();
    expect(again.value).toMatchObject({ model: "claude-sonnet-5-5", effort: "high", proxySize: 480, agentAuth: "apiKey" });
    expect(again.apiKey).toBe(GOOD);
  });

  it("removing the key", async () => {
    await page.click("dialog.settings >> text=Remover");
    await expect.poll(() => page.locator(".set-key-state").textContent()).toContain("Nenhuma chave");
    expect(existsSync(path.join(dir, "user", "anthropic-key"))).toBe(false);
  });

  it("back to the Claude account: the key is not passed to Claude Code; a signed-in account is shown", async () => {
    await page.selectOption("dialog.settings select >> nth=0", "subscription");
    await expect.poll(async () => ((await (await fetch(srv.url + "/api/settings")).json()) as SettingsView).agentAuth).toBe("subscription");
    loginState = { loggedIn: true, email: "pessoa@exemplo.com" };
    await page.click("dialog.settings header button");
    await page.click("#settings");
    await expect.poll(() => page.locator(".set-acct").textContent()).toContain("Conectado como pessoa@exemplo.com");
    await fetch(srv.url + "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "oi de novo" }) });
    await expect.poll(() => agent.calls.length).toBe(2);
    expect(agent.calls[1].options.env?.ANTHROPIC_API_KEY).toBeUndefined();
    await page.click("dialog.settings header button");
  });

  it("no errors in the page", () => {
    expect(errors).toEqual([]);
  });
});
