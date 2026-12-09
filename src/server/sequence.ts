/**
 * Sequence routes: read a HyperFrames composition (asset of type
 * "hyperframes") as a timeline model and apply edits to its HTML
 * (src/core/hf-edit.ts).
 *
 *   GET  /api/sequence/:assetId?file=          → {file, hash, text, model}
 *   POST /api/sequence/:assetId/op  {hash, op, file?}
 *        → {hash, before, after, model}; 409 {error, hash, text, model} when the file changed since `hash`;
 *          422 {error} when the edit cannot be done (read-only target, invalid value)
 *   PUT  /api/sequence/:assetId     {hash, text, file?}   (undo/redo: writes `text` if the file is still `hash`)
 *
 * `file` (optional) is a composition inside the asset's folder (a nested
 * composition, `data-composition-src`), relative to it. Writes are atomic
 * (temp file + rename) and serialized per file; the client keeps
 * {file, before, after} for undo.
 *
 * Code editor (web/src/ui/code-editor.ts): the text files of the animation's
 * folder, strictly inside it (no `..`, absolute paths, dot files or symlinks
 * that lead out), up to 1 MB each:
 *
 *   GET /api/sequence/:assetId/files               → {entry, files: [{path, size}]} (the entry first)
 *   GET /api/sequence/:assetId/file?path=          → {path, hash, text}
 *   PUT /api/sequence/:assetId/file  {path, hash, text} → {path, hash}; 409 {error, hash, text} when the
 *        file changed since `hash` (the entry HTML is saved with PUT /api/sequence/:assetId instead,
 *        so it joins the sequence's undo history and is checked as a composition)
 *
 *   POST /api/sequence/:assetId/separate          → {path, name}: copies the animation folder
 *        (`<pasta>-2`, `-3`…) for "Separar este clipe"; the client adds the asset and
 *        repoints the clip (one undo step in the project)
 *
 * Live compositions (same origin as the editor, so the editor can drive the
 * GSAP timeline and, later, the HTML-in-Canvas engine can paint it):
 *
 *   GET /hf/:assetId/<file>   served by server.ts (src/core/hf-live.ts), with the
 *                             HyperFrames runtime injected
 *   GET /api/sequence/:assetId/waveform?src=   peaks of a sound inside the composition
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, lstat, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { Express, NextFunction, Request, Response } from "express";
import { applySequenceOp, readSequence, SequenceEditError, type SequenceOp } from "../core/hf-edit.js";
import { compositionEntry } from "../core/hyperframes.js";
import { ProbeCache } from "../core/probe.js";
import { ensureWaveform } from "../core/waveform.js";
import { assetPath, portablePath, type LoadedProject } from "../core/project-io.js";

const require = createRequire(import.meta.url);

/** Files the code editor opens (text only). */
const TEXT_FILE = /\.(html?|css|m?js|json|svg|md|txt)$/i;
/** Largest file the code editor reads or writes. */
export const CODE_FILE_MAX = 1024 * 1024;
const LIST_MAX = 300;

/** The HyperFrames runtime script, from the same pinned package as the CLI. */
export function hyperframesRuntimePath(): string {
  return path.join(path.dirname(require.resolve("hyperframes/package.json")), "dist", "hyperframe.runtime.iife.js");
}

/** Same attribute `hyperframes preview` marks its runtime tag with. */
const RUNTIME_TAG = `<script data-hyperframes-preview-runtime="1" src="/hf-runtime.js"></script>`;

/** Puts the runtime first in <head>, so it runs before the composition's scripts. */
export function withRuntime(html: string): string {
  const head = html.match(/<head\b[^>]*>/i);
  if (head?.index !== undefined) return html.slice(0, head.index + head[0].length) + RUNTIME_TAG + html.slice(head.index + head[0].length);
  const open = html.match(/<html\b[^>]*>/i);
  if (open?.index !== undefined) return `${html.slice(0, open.index + open[0].length)}<head>${RUNTIME_TAG}</head>${html.slice(open.index + open[0].length)}`;
  return RUNTIME_TAG + html;
}

/** Content hash the client sends back with each edit (optimistic concurrency). */
export function sequenceHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

class RouteError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) {
    super(message);
  }
}

/** Atomic write: a temp file in the same folder, then rename over the original. */
async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`);
  try {
    await writeFile(tmp, text, "utf8");
    await rename(tmp, file);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}

export function registerSequenceRoutes(app: Express, ctx: { project: () => LoadedProject }): void {
  const probes = new ProbeCache();
  const locks = new Map<string, Promise<unknown>>();
  const serial = <T>(file: string, fn: () => Promise<T>): Promise<T> => {
    const run = (locks.get(file) ?? Promise.resolve()).then(fn, fn);
    const settled = run.catch(() => {});
    locks.set(file, settled);
    void settled.then(() => locks.get(file) === settled && locks.delete(file));
    return run;
  };

  /** The composition file of an asset (or a file inside its folder). */
  const fileOf = (assetId: string, rel: unknown): string => {
    const lp = ctx.project();
    const asset = lp.project.assets.find((a) => a.id === assetId);
    if (!asset) throw new RouteError(404, "asset não existe");
    if (asset.type !== "hyperframes") throw new RouteError(400, "o asset não é uma animação HyperFrames");
    const entry = compositionEntry(assetPath(lp.dir, asset.path));
    if (rel === undefined || rel === null || rel === "") return entry;
    const root = path.dirname(entry);
    const file = path.resolve(root, String(rel));
    const inside = path.relative(root, file);
    if (inside.startsWith("..") || path.isAbsolute(inside) || !/\.html?$/i.test(file)) throw new RouteError(400, "arquivo fora da pasta da animação");
    return file;
  };
  const read = async (file: string): Promise<string> => {
    try {
      return await readFile(file, "utf8");
    } catch {
      throw new RouteError(404, "arquivo da composição não encontrado");
    }
  };
  const modelOf = (text: string) => {
    try {
      return readSequence(text);
    } catch (e) {
      throw new RouteError(422, (e as Error).message);
    }
  };
  const label = (file: string) => path.relative(ctx.project().dir, file).split(path.sep).join("/");

  const wrap =
    (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
      fn(req, res).catch((e) => {
        if (e instanceof RouteError) res.status(e.status).json({ error: e.message, ...e.body });
        else if (e instanceof SequenceEditError) res.status(422).json({ error: e.message });
        else next(e);
      });

  /** A file inside the animation's folder (`parts`: path segments, no dot files, never outside). */
  const folderFile = (assetId: string, parts: string[]): string => {
    const root = path.dirname(fileOf(assetId, undefined));
    const file = path.resolve(root, ...parts);
    const inside = path.relative(root, file);
    if (!inside || inside.startsWith("..") || path.isAbsolute(inside) || parts.some((p) => p.startsWith("."))) throw new RouteError(404, "arquivo não encontrado");
    return file;
  };

  /** Folder of the animation (null when the entry sits in the project folder itself: only the entry is editable). */
  const codeRoot = (assetId: string): { root: string; entry: string; own: boolean } => {
    const entry = fileOf(assetId, undefined);
    const root = path.dirname(entry);
    return { root, entry, own: path.resolve(root) !== path.resolve(ctx.project().dir) };
  };
  const relOf = (root: string, file: string) => path.relative(root, file).split(path.sep).join("/");

  /**
   * A text file of the animation for the code editor: `rel` is relative to the
   * animation's folder ("/" or "\\"); never outside it, not even through a symlink.
   */
  const codeFile = async (assetId: string, rel: unknown): Promise<{ file: string; path: string }> => {
    const { root, entry, own } = codeRoot(assetId);
    if (typeof rel !== "string" || !rel.trim()) throw new RouteError(400, "falta `path`");
    const parts = rel.split(/[\\/]+/);
    if (path.isAbsolute(rel) || /^[a-z]:/i.test(rel) || parts.some((p) => !p || p === "." || p === ".." || p.startsWith(".") || p.includes("\0")))
      throw new RouteError(400, "caminho inválido: só arquivos dentro da pasta da animação");
    if (!TEXT_FILE.test(rel)) throw new RouteError(400, "só arquivos de texto (.html, .css, .js, .json, .svg, .md, .txt)");
    const file = path.resolve(root, ...parts);
    const inside = path.relative(root, file);
    if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) throw new RouteError(400, "caminho inválido: só arquivos dentro da pasta da animação");
    if (!own && path.resolve(file) !== path.resolve(entry)) throw new RouteError(403, "a animação não está numa pasta própria: só o HTML dela pode ser editado");
    let real: string;
    try {
      real = await realpath(file);
    } catch {
      throw new RouteError(404, "arquivo não encontrado");
    }
    const realInside = path.relative(await realpath(root), real);
    if (!realInside || realInside.startsWith("..") || path.isAbsolute(realInside)) throw new RouteError(400, "caminho inválido: o arquivo aponta para fora da pasta da animação");
    const st = await stat(real);
    if (!st.isFile()) throw new RouteError(404, "arquivo não encontrado");
    if (st.size > CODE_FILE_MAX) throw new RouteError(413, "arquivo grande demais para o editor de código (máximo 1 MB)");
    return { file, path: relOf(root, file) };
  };

  app.get(
    "/api/sequence/:assetId/files",
    wrap(async (req, res) => {
      const { root, entry, own } = codeRoot(String(req.params.assetId));
      const files: { path: string; size: number }[] = [];
      const walk = async (dir: string, depth: number): Promise<void> => {
        const list = await readdir(dir, { withFileTypes: true }).catch(() => []);
        list.sort((a, b) => a.name.localeCompare(b.name));
        for (const d of list) {
          if (files.length >= LIST_MAX) return;
          // Dot files, dependencies and links (which could lead out of the folder) stay out.
          if (d.name.startsWith(".") || d.name === "node_modules" || d.isSymbolicLink()) continue;
          const full = path.join(dir, d.name);
          if (d.isDirectory()) {
            if (depth < 4) await walk(full, depth + 1);
          } else if (d.isFile() && TEXT_FILE.test(d.name)) {
            const st = await lstat(full).catch(() => null);
            if (st && st.size <= CODE_FILE_MAX) files.push({ path: relOf(root, full), size: st.size });
          }
        }
      };
      if (own) await walk(root, 0);
      const entryRel = relOf(root, entry);
      // HTML, then CSS, then scripts…; minified libraries (gsap.min.js) last.
      const rank = (p: string) => (/\.min\.\w+$/i.test(p) ? 10 : ["html", "htm", "css", "js", "mjs", "json", "svg", "md", "txt"].indexOf(p.split(".").pop()!.toLowerCase()));
      const rest = files.filter((f) => f.path !== entryRel).sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
      const size = existsSync(entry) ? (await stat(entry)).size : 0;
      res.json({ entry: entryRel, files: [{ path: entryRel, size }, ...rest] });
    }),
  );

  app.get(
    "/api/sequence/:assetId/file",
    wrap(async (req, res) => {
      const f = await codeFile(String(req.params.assetId), req.query.path);
      const text = await read(f.file);
      res.set("cache-control", "no-cache").json({ path: f.path, hash: sequenceHash(text), text });
    }),
  );

  app.put(
    "/api/sequence/:assetId/file",
    wrap(async (req, res) => {
      const f = await codeFile(String(req.params.assetId), req.body?.path);
      const text = req.body?.text;
      if (typeof text !== "string") throw new RouteError(400, "falta `text`");
      if (Buffer.byteLength(text, "utf8") > CODE_FILE_MAX) throw new RouteError(413, "arquivo grande demais para o editor de código (máximo 1 MB)");
      const result = await serial(f.file, async () => {
        const current = await read(f.file);
        const hash = sequenceHash(current);
        if (req.body?.hash !== hash) throw new RouteError(409, "o arquivo foi alterado por outro programa", { hash, text: current });
        if (text !== current) await writeAtomic(f.file, text);
        return { hash: sequenceHash(text) };
      });
      res.json({ path: f.path, ...result });
    }),
  );

  // Waveform of a sound inside the composition (an <audio>/<video> src), for the sequence timeline.
  app.get(
    "/api/sequence/:assetId/waveform",
    wrap(async (req, res) => {
      const file = folderFile(String(req.params.assetId), String(req.query.src ?? "").split(/[\\/]+/).filter(Boolean));
      if (!existsSync(file)) throw new RouteError(404, "arquivo não encontrado");
      const info = await probes.get(file);
      res.set("cache-control", "no-cache").json(await ensureWaveform(ctx.project().dir, info));
    }),
  );

  app.post(
    "/api/sequence/:assetId/separate",
    wrap(async (req, res) => {
      const lp = ctx.project();
      const entry = fileOf(String(req.params.assetId), undefined);
      const folder = path.dirname(entry);
      if (path.resolve(folder) === path.resolve(lp.dir)) throw new RouteError(422, "a animação não está numa pasta própria; não dá para separar");
      let n = 2;
      let dest = `${folder}-${n}`;
      while (existsSync(dest)) dest = `${folder}-${++n}`;
      await cp(folder, dest, { recursive: true, preserveTimestamps: true });
      res.json({ path: portablePath(lp.dir, path.join(dest, path.basename(entry))), name: path.basename(dest) });
    }),
  );

  app.get(
    "/api/sequence/:assetId",
    wrap(async (req, res) => {
      const file = fileOf(String(req.params.assetId), req.query.file);
      const text = await read(file);
      res.json({ file: label(file), hash: sequenceHash(text), text, model: modelOf(text) });
    }),
  );

  app.post(
    "/api/sequence/:assetId/op",
    wrap(async (req, res) => {
      const file = fileOf(String(req.params.assetId), req.body?.file);
      const op = req.body?.op as SequenceOp | undefined;
      if (!op || typeof op !== "object" || typeof op.op !== "string") throw new RouteError(400, "falta `op`");
      const result = await serial(file, async () => {
        const before = await read(file);
        const hash = sequenceHash(before);
        if (req.body?.hash !== hash) throw new RouteError(409, "a animação foi alterada por outro programa", { hash, text: before, model: modelOf(before) });
        const after = applySequenceOp(before, op);
        if (after !== before) await writeAtomic(file, after);
        return { hash: sequenceHash(after), before, after, model: modelOf(after) };
      });
      res.json({ file: label(file), ...result });
    }),
  );

  app.put(
    "/api/sequence/:assetId",
    wrap(async (req, res) => {
      const file = fileOf(String(req.params.assetId), req.body?.file);
      const text = req.body?.text;
      if (typeof text !== "string") throw new RouteError(400, "falta `text`");
      const model = modelOf(text);
      const result = await serial(file, async () => {
        const current = await read(file);
        const hash = sequenceHash(current);
        if (req.body?.hash !== hash) throw new RouteError(409, "a animação foi alterada por outro programa", { hash, text: current, model: modelOf(current) });
        if (text !== current) await writeAtomic(file, text);
        return { hash: sequenceHash(text), model };
      });
      res.json({ file: label(file), ...result });
    }),
  );
}
