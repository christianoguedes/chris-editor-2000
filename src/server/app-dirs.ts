/**
 * Where the app keeps its data. The app was called "chris-editor-2000" before
 * ChrisCut: its folders were named "chris-editor". The settings folder (with
 * the keys) is copied to the new name once; the folders in Documents (recursos,
 * projects imported from Drive) keep the old one while only it exists, so
 * nothing the user put there moves.
 */
import { cpSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const APP_NAME = "ChrisCut";
const LEGACY_NAME = "chris-editor";

function configDir(name: string): string {
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), name);
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", name);
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"), name);
}

let migrated = false;

/** Settings folder (`<config>/ChrisCut`), filled from the old `chris-editor` folder the first time. */
export function appConfigDir(): string {
  const dir = configDir(APP_NAME);
  if (!migrated) {
    migrated = true;
    const old = configDir(LEGACY_NAME);
    if (!existsSync(dir) && existsSync(old)) {
      try {
        cpSync(old, dir, { recursive: true });
      } catch {
        // Starting with empty settings is better than not starting.
      }
    }
  }
  return dir;
}

/** `Documents/ChrisCut`, or the old `Documents/chris-editor` while only that one exists. */
export function appDocumentsDir(): string {
  const docs = path.join(os.homedir(), "Documents");
  const dir = path.join(docs, APP_NAME);
  const old = path.join(docs, LEGACY_NAME);
  return !existsSync(dir) && existsSync(old) ? old : dir;
}
