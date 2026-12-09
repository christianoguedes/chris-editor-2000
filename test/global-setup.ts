/**
 * Runs once before all test files: builds the web UI a single time (the UI
 * tests serve dist/web), instead of every file building it on its own, and
 * generates the license list of "Sobre o ChrisCut" (dist/licenses.json).
 */
import path from "node:path";
import { build } from "vite";
import { generate } from "../scripts/licenses.mjs";

export default async function setup(): Promise<void> {
  if (process.env.CHRISCUT_SKIP_WEB_BUILD) return;
  generate();
  await build({ configFile: path.resolve(import.meta.dirname, "..", "vite.config.ts"), logLevel: "warn" });
}
