import path from "node:path";
import { defineConfig } from "vitest/config";

const tmp = path.resolve(import.meta.dirname, "test", ".tmp");

export default defineConfig({
  test: {
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    // Never read or write the developer's own settings, key or recursos folder.
    env: {
      CHRIS_EDITOR_SETTINGS: path.join(tmp, "user-settings", "settings.json"),
      CHRIS_EDITOR_RECURSOS: path.join(tmp, "user-recursos"),
      ANTHROPIC_API_KEY: "",
    },
  },
});
