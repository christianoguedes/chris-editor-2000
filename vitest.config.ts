import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { defineConfig } from "vitest/config";

const tmp = path.resolve(import.meta.dirname, "test", ".tmp");

/** Playwright's headless shell, for HyperFrames renders (instead of letting it download its own Chrome). */
function headlessShell(): string | undefined {
  if (process.env.HYPERFRAMES_BROWSER_PATH) return process.env.HYPERFRAMES_BROWSER_PATH;
  try {
    // .../ms-playwright/chromium-NNNN/chrome-linux64/chrome → .../ms-playwright/chromium_headless_shell-NNNN/...
    const root = path.resolve(chromium.executablePath(), "..", "..", "..");
    for (const d of readdirSync(root).filter((n) => n.startsWith("chromium_headless_shell-")).sort().reverse()) {
      for (const sub of ["chrome-headless-shell-linux64", "chrome-headless-shell-win64", "chrome-headless-shell-mac-arm64", "chrome-headless-shell-mac-x64"]) {
        for (const exe of ["chrome-headless-shell", "chrome-headless-shell.exe"]) {
          const p = path.join(root, d, sub, exe);
          if (existsSync(p)) return p;
        }
      }
    }
  } catch {
    /* no Playwright browser */
  }
  return undefined;
}

const shell = headlessShell();

export default defineConfig({
  test: {
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    // Agent worktrees (.claude/worktrees) hold copies of the test files.
    exclude: ["**/node_modules/**", "**/dist/**", ".claude/**"],
    // Never read or write the developer's own settings, key or recursos folder.
    env: {
      CHRIS_EDITOR_SETTINGS: path.join(tmp, "user-settings", "settings.json"),
      CHRIS_EDITOR_RECURSOS: path.join(tmp, "user-recursos"),
      ANTHROPIC_API_KEY: "",
      HYPERFRAMES_NO_TELEMETRY: "1",
      ...(shell ? { HYPERFRAMES_BROWSER_PATH: shell } : {}),
    },
  },
});
