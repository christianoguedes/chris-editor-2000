/**
 * User settings (not part of any project): the Claude API key, the default
 * model and effort of the chat, the recursos folder and the preview quality.
 *
 * Stored in a JSON file per user (Windows: %APPDATA%\chris-editor\settings.json;
 * elsewhere ~/.config/chris-editor/settings.json; or CHRIS_EDITOR_SETTINGS).
 * The API key goes through a SecretStore: the desktop app encrypts it with the
 * operating system (Electron safeStorage / Windows DPAPI); without one it is
 * kept in a separate file readable only by the user.
 */
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { ChatEffort } from "./types.js";

export interface SecretStore {
  get(): Promise<string | null>;
  set(value: string | null): Promise<void>;
}

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const satisfies readonly ChatEffort[];

export const SettingsSchema = z.object({
  model: z.string().min(1).default("claude-opus-5-5"),
  effort: z.enum(EFFORTS).default("medium"),
  /** Folder of reusable media; unset = Documents/chris-editor/Recursos. */
  recursosDir: z.string().optional(),
  /** Short side of new preview proxies. */
  proxySize: z.union([z.literal(480), z.literal(720), z.literal(1080)]).default(720),
  /** How Claude Code signs in: the user's Claude subscription (claude auth login) or the saved API key. */
  agentAuth: z.enum(["subscription", "apiKey"]).default("subscription"),
});
export type Settings = z.output<typeof SettingsSchema>;
export type SettingsPatch = Partial<Settings> & { apiKey?: string | null };

export function defaultSettingsDir(): string {
  if (process.env.CHRIS_EDITOR_SETTINGS) return path.dirname(path.resolve(process.env.CHRIS_EDITOR_SETTINGS));
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "chris-editor");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "chris-editor");
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"), "chris-editor");
}

export function defaultSettingsFile(): string {
  return process.env.CHRIS_EDITOR_SETTINGS ? path.resolve(process.env.CHRIS_EDITOR_SETTINGS) : path.join(defaultSettingsDir(), "settings.json");
}

/** Plain file next to the settings, readable only by the user (no OS keychain). */
export function fileSecretStore(file: string): SecretStore {
  return {
    async get() {
      try {
        return (await readFile(file, "utf8")).trim() || null;
      } catch {
        return null;
      }
    },
    async set(value) {
      if (!value) return void (await rm(file, { force: true }));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, value, { encoding: "utf8", mode: 0o600 });
      await chmod(file, 0o600).catch(() => {});
    },
  };
}

export class UserSettings {
  private data: Settings = SettingsSchema.parse({});
  private key: string | null = null;
  private listeners = new Set<(s: Settings, keyChanged: boolean) => void>();

  constructor(
    readonly file: string = defaultSettingsFile(),
    private readonly secrets: SecretStore = fileSecretStore(path.join(path.dirname(file), "anthropic-key")),
  ) {}

  async load(): Promise<this> {
    if (existsSync(this.file)) {
      try {
        this.data = SettingsSchema.parse(JSON.parse(await readFile(this.file, "utf8")));
      } catch {
        /* broken file: defaults; it is rewritten on the next change */
      }
    }
    this.key = await this.secrets.get();
    return this;
  }

  get value(): Settings {
    return this.data;
  }

  /** Key saved in the settings (null: use ANTHROPIC_API_KEY or `ant auth login`). */
  get apiKey(): string | null {
    return this.key;
  }

  on(fn: (s: Settings, keyChanged: boolean) => void): void {
    this.listeners.add(fn);
  }

  async update(patch: SettingsPatch): Promise<Settings> {
    const { apiKey, ...rest } = patch;
    const next = SettingsSchema.parse({ ...this.data, ...rest });
    if (next.recursosDir === "") delete next.recursosDir;
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
    await rename(tmp, this.file);
    this.data = next;
    let keyChanged = false;
    if (apiKey !== undefined) {
      const k = apiKey?.trim() || null;
      await this.secrets.set(k);
      keyChanged = k !== this.key;
      this.key = k;
    }
    for (const fn of this.listeners) fn(next, keyChanged);
    return next;
  }
}

/** Checks an API key with a cheap call (models.retrieve). */
export async function checkApiKey(key: string, model: string): Promise<void> {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  try {
    await new Anthropic({ apiKey: key }).models.retrieve(model);
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 401 || status === 403) throw new Error("Chave inválida ou sem permissão.");
    if (status === 404) return; // valid key, model not visible to it
    throw new Error(`Não consegui testar a chave: ${(e as Error).message}`);
  }
}
