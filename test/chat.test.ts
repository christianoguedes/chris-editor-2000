/**
 * Chat with Claude: the tool loop, the server routes and the panel, with a
 * scripted fake model in place of the API (no network, no key needed).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { makeSample } from "../examples/make-sample.js";
import { applyPatch, type StreamFactory, type StreamLike } from "../src/server/chat.js";
import { startServer, type RunningServer } from "../src/server/server.js";
import type { ChatState } from "../src/server/types.js";
import { freshDir } from "./helpers.js";

const ROOT = path.resolve(import.meta.dirname, "..");

/** One scripted model turn: thinking, text, then tool calls. */
interface Turn {
  thinking?: string;
  text?: string;
  tools?: { name: string; input: unknown }[];
}

const calls: Anthropic.MessageStreamParams[] = [];
let script: Turn[] = [];

const fake: StreamFactory = (params) => {
  calls.push(structuredClone(params));
  const turn = script.shift() ?? { text: "(fim do roteiro)" };
  const handlers: Record<string, ((d: string) => void)[]> = { text: [], thinking: [] };
  const s: StreamLike = {
    on(ev, cb) {
      handlers[ev].push(cb);
      return s;
    },
    async finalMessage() {
      await new Promise((r) => setTimeout(r, 20));
      const content: Anthropic.ContentBlock[] = [];
      if (turn.thinking) {
        for (const h of handlers.thinking) h(turn.thinking);
        content.push({ type: "thinking", thinking: turn.thinking, signature: "x" } as Anthropic.ContentBlock);
      }
      if (turn.text) {
        // Stream in two pieces, like real deltas.
        const mid = Math.floor(turn.text.length / 2);
        for (const piece of [turn.text.slice(0, mid), turn.text.slice(mid)]) for (const h of handlers.text) h(piece);
        content.push({ type: "text", text: turn.text, citations: null } as Anthropic.ContentBlock);
      }
      for (const [i, t] of (turn.tools ?? []).entries()) content.push({ type: "tool_use", id: `tu_${calls.length}_${i}`, name: t.name, input: t.input } as Anthropic.ContentBlock);
      return {
        id: `msg_${calls.length}`,
        type: "message",
        role: "assistant",
        model: params.model,
        content,
        stop_reason: turn.tools?.length ? "tool_use" : "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      } as unknown as Anthropic.Message;
    },
  };
  return s;
};

let srv: RunningServer;
let dir: string;
let browser: Browser;
let page: Page;
const errors: string[] = [];

beforeAll(async () => {
  if (!existsSync(path.join(ROOT, "dist", "web", "index.html"))) await build({ configFile: path.join(ROOT, "vite.config.ts"), logLevel: "warn" });
  dir = await freshDir("chat");
  const file = await makeSample(dir, { long: false });
  srv = await startServer({ projectFile: file, port: 0, log: false, chatStream: fake });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.addInitScript(() => localStorage.setItem("chrisEditor.chatOpen", "1"));
  await page.goto(srv.url);
  await page.waitForFunction(() => window.chrisEditor?.state().clips > 0);
});

afterAll(async () => {
  await browser?.close();
  await srv?.close();
});

const chatState = async () => (await (await fetch(srv.url + "/api/chat")).json()) as ChatState;
const idle = async () => {
  for (let i = 0; i < 300; i++) {
    if (!(await chatState()).busy) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("chat still busy");
};

describe("applyPatch", () => {
  it("replace / add / remove with JSON Pointer", () => {
    const doc = { a: [1, 2], b: { c: 1, "x/y": 2 } };
    expect(applyPatch(doc, [{ op: "replace", path: "/a/1", value: 5 }])).toEqual({ a: [1, 5], b: { c: 1, "x/y": 2 } });
    expect(applyPatch(doc, [{ op: "add", path: "/a/-", value: 3 }, { op: "remove", path: "/b/x~1y" }])).toEqual({ a: [1, 2, 3], b: { c: 1 } });
    expect(() => applyPatch(doc, [{ op: "replace", path: "/nope/1", value: 1 }])).toThrow(/inexistente/);
    expect(doc.a).toEqual([1, 2]); // the input is not modified
  });
});

describe("chat in the editor", () => {
  it("shows the panel with the model and effort choices", async () => {
    await page.waitForSelector(".chat .chat-model option", { state: "attached" });
    const models = await page.locator(".chat-model option").allTextContents();
    expect(models).toContain("Claude Opus 5.5");
    expect(await page.locator(".chat-effort option").count()).toBe(5);
    await page.selectOption(".chat-model", "claude-sonnet-5-5");
    await page.selectOption(".chat-effort", "high");
    await expect.poll(async () => (await chatState()).model).toBe("claude-sonnet-5-5");
    expect((await chatState()).effort).toBe("high");
  });

  it("a message edits the project through tools, looks at a frame and answers", async () => {
    script = [
      {
        thinking: "Preciso de um dissolve no corte em 2 s.",
        text: "Vou colocar o dissolve.",
        tools: [{ name: "patch_project", input: { ops: [{ op: "add", path: "/clips/1/transitionIn", value: { type: "dissolve", duration: 0.5 } }] } }],
      },
      { tools: [{ name: "view_frame", input: { time: 2 } }] },
      { text: "Pronto: **cross dissolve** de 0,5 s entre `c1` e `c2`." },
    ];
    await page.evaluate(() => window.chrisEditor.seek(2));
    await page.fill(".chat textarea", "põe um dissolve aqui");
    await page.press(".chat textarea", "Enter");
    await page.waitForSelector(".msg.assistant b", { timeout: 20000 });
    await idle();

    // The edit reached project.json and the editor (as an undoable step).
    const onDisk = JSON.parse(await readFile(path.join(dir, "project.json"), "utf8"));
    expect(onDisk.clips[1].transitionIn).toEqual({ type: "dissolve", duration: 0.5 });
    await expect.poll(() => page.locator('[data-trans="c2:in"]').count()).toBe(1);

    // What the model received.
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({ model: "claude-sonnet-5-5", output_config: { effort: "high" }, thinking: { type: "adaptive" } });
    const first = calls[0].messages[0].content as Anthropic.TextBlockParam[];
    expect(first[0].text).toContain("cursor: 2.00s");
    expect(first[0].text).toContain("põe um dissolve aqui");
    expect(JSON.stringify(calls[0].system)).toContain("Manual do project.json");
    const frameResult = (calls[2].messages.at(-1)!.content as Anthropic.ToolResultBlockParam[])[0];
    expect((frameResult.content as { type: string }[])[0].type).toBe("image");

    // What the user sees.
    const st = await chatState();
    expect(st.items.map((i) => i.kind)).toEqual(["user", "thinking", "assistant", "tool", "tool", "assistant"]);
    expect(await page.locator(".msg.tool.ok").count()).toBe(2);
    expect(await page.locator(".msg.tool img").count()).toBe(1);
    expect(await page.locator(".msg.assistant").last().innerHTML()).toContain("<code>c1</code>");

    // Undo from the editor (focus out of the chat box, as after a click on the timeline).
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Control+z");
    await expect.poll(() => page.locator('[data-trans="c2:in"]').count()).toBe(0);
  });

  it("an invalid edit comes back to the model as an error and changes nothing", async () => {
    const before = await readFile(path.join(dir, "project.json"), "utf8");
    script = [{ tools: [{ name: "patch_project", input: { ops: [{ op: "replace", path: "/clips/0/out", value: -3 }] } }] }, { text: "Ops, valor inválido." }];
    const n = calls.length;
    await fetch(srv.url + "/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "teste" }) });
    await idle();
    const result = (calls[n + 1].messages.at(-1)!.content as Anthropic.ToolResultBlockParam[])[0];
    expect(result.is_error).toBe(true);
    expect(String(result.content)).toMatch(/clips\.0\.out/);
    expect(await page.locator(".msg.tool.error").count()).toBe(1);
    // The UI's own Ctrl+Z save above may have rewritten the file; compare the clip.
    expect(JSON.parse(await readFile(path.join(dir, "project.json"), "utf8")).clips[0].out).toBe(JSON.parse(before).clips[0].out);
  });

  it("the conversation is saved and survives a reload; Nova conversa clears it", async () => {
    await page.reload();
    await page.waitForSelector(".msg.user");
    expect(await page.locator(".msg.user").count()).toBe(2);
    expect(existsSync(path.join(dir, ".chris-cache", "chat.json"))).toBe(true);
    page.once("dialog", (d) => void d.accept());
    await page.click("text=Nova conversa");
    await expect.poll(() => page.locator(".msg").count()).toBe(0);
    expect((await chatState()).items).toEqual([]);
  });

  it("no errors in the page", () => {
    expect(errors).toEqual([]);
  });
});
