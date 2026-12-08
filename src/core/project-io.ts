/** Reading/writing project.json and resolving asset paths (Node only). */
import { ufcatCaptionStyle } from "./captions.js";
import { readFile, rename, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { parseProject, type Project, type ProjectInput } from "../schema/project.js";
import { ProbeCache, type MediaInfo } from "./probe.js";
import { resolveTimeline, type ResolvedTimeline } from "./timeline.js";

export interface LoadedProject {
  file: string;
  dir: string;
  project: Project;
}

export async function loadProject(file: string): Promise<LoadedProject> {
  const abs = path.resolve(file);
  let data: unknown;
  try {
    data = JSON.parse(await readFile(abs, "utf8"));
  } catch (e) {
    throw new Error(`cannot read ${abs}: ${(e as Error).message}`);
  }
  return { file: abs, dir: path.dirname(abs), project: parseProject(data) };
}

/** Validates, then writes atomically (temp file + rename). */
export async function saveProject(file: string, project: Project | ProjectInput): Promise<Project> {
  const parsed = parseProject(project);
  const abs = path.resolve(file);
  await mkdir(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(parsed, null, 2) + "\n", "utf8");
  await rename(tmp, abs);
  return parsed;
}

export function assetPath(dir: string, p: string): string {
  return path.resolve(dir, p);
}

/** Path to store in project.json: relative (with "/") when inside the project folder. */
export function portablePath(dir: string, file: string): string {
  const rel = path.relative(dir, path.resolve(file));
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) return rel.split(path.sep).join("/");
  return path.resolve(file);
}

/** Probes every asset of the project. */
export async function probeAssets(lp: LoadedProject, cache = new ProbeCache()): Promise<Map<string, MediaInfo>> {
  const out = new Map<string, MediaInfo>();
  await Promise.all(
    lp.project.assets.map(async (a) => {
      const file = assetPath(lp.dir, a.path);
      try {
        out.set(a.id, await cache.get(file));
      } catch (e) {
        throw new Error(`asset "${a.id}" (${file}): ${(e as Error).message}`);
      }
    }),
  );
  return out;
}

export async function resolveLoaded(lp: LoadedProject, cache?: ProbeCache): Promise<{ timeline: ResolvedTimeline; media: Map<string, MediaInfo> }> {
  const media = await probeAssets(lp, cache);
  return { timeline: resolveTimeline(lp.project, media), media };
}

/** Makes a safe, unique asset id from a file name. */
export function assetIdFor(file: string, taken: Set<string>): string {
  const base =
    path
      .basename(file, path.extname(file))
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9_.-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "asset";
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
  return id;
}

/** A new empty project with three tracks (CLI `init` and the desktop app). */
export function newProject(name: string, aspect: "9:16" | "16:9" = "9:16", fps = 30): ProjectInput {
  return {
    $schema: "https://raw.githubusercontent.com/christianoguedes/chris-editor-2000/main/schema/project.schema.json",
    name,
    format: { aspect, fps },
    // New projects start with the UFCAT animated subtitles (word by word, made with HyperFrames on export).
    subtitles: { style: ufcatCaptionStyle(aspect === "9:16" ? 1080 : 1920, aspect === "9:16" ? 1920 : 1080) },
    tracks: [
      { id: "v1", name: "Base" },
      { id: "v2", name: "Meio" },
      { id: "v3", name: "Topo" },
    ],
  };
}
