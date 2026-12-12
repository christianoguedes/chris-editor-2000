/**
 * Project export: the pure part. Works out
 * which source ranges of each video/audio file the edit uses, merges them with
 * a margin, and rewrites the project so its clips point at the exported (whole
 * or trimmed) files with relative paths.
 *
 * No Node imports: the UI imports the option/summary types from here.
 */
import { clipDuration, clipSpeed, type Asset, type Clip, type Project } from "../schema/project.js";
import { resolveTimeline, type SourceInfo } from "./timeline.js";
import { t } from "../i18n/index.js";

/** What can be taken along, as the dialog's checkboxes. */
export type ExportGroupKey = "video" | "audio" | "image" | "hyperframes" | "subtitles" | "fonts" | "renders" | "transcripts" | "memory";

export const EXPORT_GROUPS: { key: ExportGroupKey; label: string }[] = [
  { key: "video", get label() { return t("exportPlan.video"); } },
  { key: "audio", get label() { return t("exportPlan.audio"); } },
  { key: "image", get label() { return t("exportPlan.image"); } },
  { key: "hyperframes", get label() { return t("exportPlan.hyperframes"); } },
  { key: "subtitles", get label() { return t("exportPlan.subtitles"); } },
  { key: "fonts", get label() { return t("exportPlan.fonts"); } },
  { key: "renders", get label() { return t("exportPlan.renders"); } },
  { key: "transcripts", get label() { return t("exportPlan.transcripts"); } },
  { key: "memory", get label() { return t("exportPlan.memory"); } },
];

/** Groups that hold library assets (the others are extra files). */
export const ASSET_GROUPS: Record<Asset["type"], ExportGroupKey> = {
  video: "video",
  audio: "audio",
  image: "image",
  hyperframes: "hyperframes",
  remotion: "hyperframes",
};

export interface ExportOptions {
  groups: Record<ExportGroupKey, boolean>;
  /** Rendered videos to take, as paths relative to the project's out/ folder. Missing: the most recent one. */
  renders?: string[];
  /** Also take the library's assets that no clip uses. */
  includeUnused: boolean;
  /** "copy": whole files; "trim": only the used parts of videos/audio (re-encoded). */
  mode: "copy" | "trim";
  /** Trim mode: seconds kept before and after each used range (0–10). */
  margin: number;
  /** Export as a single .zip (`<dest>/<name>.zip`) instead of a folder: nothing else is left behind. */
  zip: boolean;
}

export const MAX_MARGIN = 10;

export function defaultExportOptions(): ExportOptions {
  // Exported videos start unticked (usually not wanted in a copy of the project); the rest ticked.
  return {
    groups: { video: true, audio: true, image: true, hyperframes: true, subtitles: true, fonts: true, renders: false, transcripts: true, memory: true },
    includeUnused: false,
    mode: "copy",
    margin: 1,
    zip: false,
  };
}

/** Fills defaults and clamps values of options coming from a request. */
export function normalizeExportOptions(raw: unknown): ExportOptions {
  const d = defaultExportOptions();
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<ExportOptions> & { groups?: Partial<Record<string, unknown>> };
  const groups = { ...d.groups };
  for (const g of EXPORT_GROUPS) if (typeof o.groups?.[g.key] === "boolean") groups[g.key] = o.groups[g.key] as boolean;
  const margin = Number(o.margin);
  return {
    groups,
    renders: Array.isArray(o.renders) ? o.renders.map(String) : undefined,
    includeUnused: o.includeUnused === true,
    mode: o.mode === "trim" ? "trim" : "copy",
    margin: Number.isFinite(margin) ? Math.min(MAX_MARGIN, Math.max(0, margin)) : d.margin,
    zip: o.zip === true,
  };
}

// ------------------------------------------------------------------ summary (POST /api/export/plan)

export interface ExportGroupSummary {
  key: ExportGroupKey;
  label: string;
  /** Files of the group (what it would take, checked or not). */
  count: number;
  bytes: number;
  /** Some sizes are estimates (trimmed files are re-encoded). */
  estimated: boolean;
  /** Checked in the options. */
  selected: boolean;
  /** Nothing to take: the checkbox is disabled. */
  empty: boolean;
  /** Assets of this group that clips use (excluding the group keeps their original paths). */
  usedAssets: number;
}

export interface ExportRenderFile {
  /** Relative to the project's out/ folder (also the id in `options.renders`). */
  path: string;
  bytes: number;
  mtimeMs: number;
  selected: boolean;
}

export interface ExportFileSummary {
  group: ExportGroupKey;
  /** Path inside the exported folder ("/" separators). */
  dest: string;
  bytes: number;
  estimated?: boolean;
  /** Trimmed file: the source range (seconds). */
  range?: Range;
}

export interface ExportPlanSummary {
  projectName: string;
  /** Default destination: the folder that holds the project folder. */
  defaultDest: string;
  /** Default name of the exported folder ("<name> - exportado"). */
  defaultFolderName: string;
  options: ExportOptions;
  groups: ExportGroupSummary[];
  renders: ExportRenderFile[];
  /** Files that will be written (checked groups only). */
  files: ExportFileSummary[];
  totalBytes: number;
  estimated: boolean;
  warnings: string[];
}

export interface ExportResult {
  /** The exported folder (absent when exported as a .zip). */
  dir?: string;
  /** Its project file (absent when exported as a .zip). */
  project?: string;
  /** The .zip, when exported as one (holds the folder). */
  zip?: string;
  files: number;
  bytes: number;
  warnings: string[];
}

// ------------------------------------------------------------------ used ranges

export interface Range {
  start: number;
  end: number;
}

/**
 * Source ranges (seconds of the source file) each video/audio asset plays,
 * one per clip, including the extra footage cross dissolves use around cuts.
 * Uses the same resolver as the render and the preview, so the trimmed files
 * hold exactly what both show.
 */
export function usedSourceRanges(project: Project, sources: Map<string, SourceInfo>): Map<string, Range[]> {
  const out = new Map<string, Range[]>();
  const tl = resolveTimeline(project, sources, { skipMissing: true });
  for (const c of tl.clips) {
    if (c.source.kind === "image") continue;
    const list = out.get(c.asset.id) ?? [];
    list.push({ start: Math.max(0, c.srcIn), end: c.srcIn + c.duration * c.speed });
    out.set(c.asset.id, list);
  }
  return out;
}

const EPS = 1e-6;
const round6 = (tt: number) => Math.round(tt * 1e6) / 1e6;

/**
 * Adds `margin` around each range, clamps to [0, duration], snaps the start
 * down to a frame boundary and merges ranges that overlap or touch.
 */
export function mergeRanges(ranges: Range[], o: { margin: number; duration: number; fps?: number }): Range[] {
  const fps = o.fps && o.fps > 0 ? o.fps : 0;
  const dur = o.duration > 0 ? o.duration : Infinity;
  const expanded = ranges
    .map((r) => {
      let start = Math.max(0, r.start - o.margin);
      if (fps) start = Math.floor(start * fps + EPS) / fps;
      return { start: round6(start), end: round6(Math.min(dur, r.end + o.margin)) };
    })
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start);
  const merged: Range[] = [];
  for (const r of expanded) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end + EPS) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

// ------------------------------------------------------------------ project rewrite

export interface TrimPiece {
  /** Asset id of the trimmed file. */
  id: string;
  /** Path in the exported project (relative, "/" separators). */
  path: string;
  name?: string;
  /** Source range the file holds. */
  start: number;
  end: number;
}

export type AssetDecision =
  /** Copied whole: new path. */
  | { kind: "copy"; path: string }
  /** Left where it is (group not taken, or missing file): absolute path. */
  | { kind: "keep"; path: string }
  /** Not taken (unused). */
  | { kind: "drop" }
  /** Cut into one file per used range. */
  | { kind: "trim"; pieces: TrimPiece[] };

/** Ids of the assets clips use. */
export function usedAssetIds(project: Project): Set<string> {
  return new Set(project.clips.map((c) => c.asset));
}

/** The piece that holds the clip's [in, in + duration] (most overlap when none holds it whole). */
function pieceFor(pieces: TrimPiece[], a: number, b: number): TrimPiece {
  let best = pieces[0];
  let bestOverlap = -Infinity;
  for (const p of pieces) {
    if (p.start <= a + 1e-4 && b <= p.end + 1e-4) return p;
    const overlap = Math.min(b, p.end) - Math.max(a, p.start);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = p;
    }
  }
  return best;
}

/**
 * The exported project: assets point at their new paths (or stay where they
 * are), trimmed assets become one asset per piece and their clips get the
 * piece's id with `in`/`out` shifted to the piece's start. Everything else
 * (tracks, transforms, keyframes, subtitles, editor state) is kept.
 */
export function rewriteProject(
  project: Project,
  decisions: Map<string, AssetDecision>,
  o: { sources?: Map<string, SourceInfo>; subtitlesSource?: string | null } = {},
): Project {
  const next = structuredClone(project);
  const assets: Asset[] = [];
  for (const a of project.assets) {
    const d = decisions.get(a.id) ?? { kind: "keep", path: a.path };
    if (d.kind === "drop") continue;
    if (d.kind === "trim") {
      for (const p of d.pieces) assets.push({ ...a, id: p.id, path: p.path, name: p.name ?? a.name });
    } else assets.push({ ...a, path: d.path });
  }
  next.assets = assets;
  next.clips = project.clips.map((c): Clip => {
    const d = decisions.get(c.asset);
    if (d?.kind !== "trim" || !d.pieces.length) return structuredClone(c);
    // Source seconds the clip plays (timeline length × speed: trimmed pieces are video/audio files).
    const dur = clipDuration(c, o.sources?.get(c.asset)?.duration) * clipSpeed(c);
    const p = pieceFor(d.pieces, c.in, c.in + dur);
    const clip = structuredClone(c);
    clip.asset = p.id;
    clip.in = round6(Math.max(0, c.in - p.start));
    if (c.out !== undefined) clip.out = round6(Math.max(clip.in + 1e-3, c.out - p.start));
    else if (c.duration === undefined) clip.out = round6(clip.in + dur); // played to the end of the source
    return clip;
  });
  if (o.subtitlesSource !== undefined) {
    if (o.subtitlesSource) next.subtitles.source = o.subtitlesSource;
    else delete next.subtitles.source;
  }
  return next;
}

/** A name that is valid as a file/folder name on Windows, macOS and Linux. */
export function safeFileName(name: string, fallback = "projeto"): string {
  const s = name
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 120);
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) || !s ? fallback : s;
}
