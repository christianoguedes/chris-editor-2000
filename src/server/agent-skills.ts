/**
 * Agent Skills (agentskills.io: a folder with a SKILL.md whose front matter
 * has `name` and `description`, plus the files it links to) for every
 * assistant, whatever its vendor: the editor's MCP tools list_skills and
 * read_skill serve them, so Claude, Codex, Gemini and OpenCode read the same
 * text, as published, in English.
 *
 * Two sources: the ChrisCut skills shipped with the app (assets/agent-skills:
 * how Remotion works inside the editor) and the official Remotion skills,
 * downloaded with the Remotion kit (src/core/remotion-skills-lock.ts) and
 * checked file by file against their sha256.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SkillsLock } from "../core/remotion-skills-lock.js";
import { t } from "../i18n/index.js";
import type { RegistryFetch } from "./agents.js";

/** The skills shipped with the app. */
export const BUILTIN_SKILLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "agent-skills");

/** Where the official files are downloaded from (one request per file, at the pinned commit). */
export const RAW_GITHUB = "https://raw.githubusercontent.com";

const MARKER = ".installed.json";

/** True when `dir` holds the skills of this lock (its marker names the same commit). */
export function skillsInstalled(dir: string, lock: SkillsLock): boolean {
  try {
    return existsSync(path.join(dir, MARKER)) && JSON.parse(readFileSync(path.join(dir, MARKER), "utf8")).commit === lock.commit;
  } catch {
    return false;
  }
}

/** A safe relative path of the lock (no "..", no absolute, forward slashes). */
function safeParts(rel: string): string[] | null {
  const parts = rel.split("/");
  return parts.every((s) => s && s !== "." && s !== ".." && !/[\\:]/.test(s)) ? parts : null;
}

/**
 * Downloads every file of the lock into `dest` (replaced only when all of
 * them arrived and match their sha256 and size). `onBytes` reports progress.
 */
export async function installSkills(o: { dest: string; lock: SkillsLock; fetch: RegistryFetch; base?: string; onBytes?: (n: number) => void }): Promise<void> {
  const tmp = `${o.dest}.download-${process.pid}-${Date.now()}`;
  const base = (o.base ?? RAW_GITHUB).replace(/\/$/, "");
  try {
    await mkdir(tmp, { recursive: true });
    const queue = [...o.lock.files];
    const worker = async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        const [rel, sha, size] = f;
        const parts = safeParts(rel);
        if (!parts) throw new Error(t("remotionKit.badIntegrity", { name: rel }));
        const res = await o.fetch(`${base}/${o.lock.repo}/${o.lock.commit}/skills/${parts.map(encodeURIComponent).join("/")}`);
        if (!res.ok) throw new Error(t("remotionKit.downloadFailed", { name: rel, status: res.status }));
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length !== size || createHash("sha256").update(buf).digest("hex") !== sha) throw new Error(t("remotionKit.badIntegrity", { name: rel }));
        o.onBytes?.(buf.length);
        const out = path.join(tmp, ...parts);
        await mkdir(path.dirname(out), { recursive: true });
        await writeFile(out, buf);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
    await writeFile(path.join(tmp, MARKER), JSON.stringify({ repo: o.lock.repo, commit: o.lock.commit, version: o.lock.version, at: Date.now() }), "utf8");
    await rm(o.dest, { recursive: true, force: true });
    await rename(tmp, o.dest);
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

export interface SkillInfo {
  name: string;
  description: string;
  /** "chriscut": shipped with the editor; "remotion": the official Remotion skills. */
  source: "chriscut" | "remotion";
}

/** The front matter of a SKILL.md (simple `key: value` lines between --- fences). */
export function frontMatter(md: string): Record<string, string> {
  const m = md.replace(/^﻿/, "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].replace(/^(['"])(.*)\1$/, "$2").trim();
  }
  return out;
}

const MAX_READ = 400_000;

export class SkillError extends Error {}

/** The skills the assistants can read: the editor's own first, then the official Remotion ones (when installed). */
export class AgentSkills {
  constructor(private readonly o: { builtin?: string; official: () => string | null }) {}

  private dirs(): { dir: string; source: SkillInfo["source"] }[] {
    const off = this.o.official();
    return [{ dir: this.o.builtin ?? BUILTIN_SKILLS, source: "chriscut" as const }, ...(off ? [{ dir: off, source: "remotion" as const }] : [])];
  }

  async list(): Promise<SkillInfo[]> {
    const out: SkillInfo[] = [];
    const seen = new Set<string>();
    for (const { dir, source } of this.dirs()) {
      const names = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of names.filter((x) => x.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (seen.has(e.name)) continue;
        const md = await readFile(path.join(dir, e.name, "SKILL.md"), "utf8").catch(() => null);
        if (md === null) continue;
        const fm = frontMatter(md);
        seen.add(e.name);
        out.push({ name: fm.name || e.name, description: fm.description ?? "", source });
      }
    }
    return out;
  }

  /** The folder of a skill (null: none with that name). */
  private skillDir(name: string): string | null {
    if (!/^[A-Za-z0-9][\w.-]*$/.test(name)) return null;
    for (const { dir } of this.dirs()) if (existsSync(path.join(dir, name, "SKILL.md"))) return path.join(dir, name);
    return null;
  }

  /**
   * A file of a skill (default SKILL.md), relative to its folder as the
   * skill's own links write it ("./remotion-markup/REFERENCE.md"). A folder
   * gives the list of its files. Nothing outside the skill's folder.
   */
  async read(name: string, file?: string): Promise<{ path: string; text?: string; files?: string[] }> {
    const dir = this.skillDir(name);
    if (!dir) throw new SkillError(t("skills.notFound", { name }));
    const rel = (file ?? "SKILL.md").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "") || ".";
    const abs = path.resolve(dir, rel);
    const inside = path.relative(dir, abs);
    if (inside.startsWith("..") || path.isAbsolute(inside)) throw new SkillError(t("skills.outside"));
    const st = await stat(abs).catch(() => null);
    if (!st) throw new SkillError(t("skills.noFile", { name, file: rel }));
    if (st.isDirectory()) return { path: rel, files: await listFiles(abs) };
    if (st.size > MAX_READ) throw new SkillError(t("skills.tooBig", { file: rel }));
    return { path: rel, text: await readFile(abs, "utf8") };
  }
}

async function listFiles(dir: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.name.startsWith(".")) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await listFiles(path.join(dir, e.name), rel)));
    else out.push(rel);
  }
  return out;
}
