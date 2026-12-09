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
 *   POST /api/sequence/:assetId/separate          → {path, name}: copies the animation folder
 *        (`<pasta>-2`, `-3`…) for "Separar este clipe"; the client adds the asset and
 *        repoints the clip (one undo step in the project)
 *
 * Live compositions (same origin as the editor, so the editor can drive the
 * GSAP timeline and, later, the HTML-in-Canvas engine can paint it):
 *
 *   GET /hf/:assetId/<file>   files of the animation's folder; an .html gets the
 *                             HyperFrames runtime injected (window.__player, clip
 *                             windows, media sync), like `hyperframes preview` does
 *   GET /hf-runtime.js        that runtime, from the pinned `hyperframes` package
 *   GET /api/sequence/:assetId/waveform?src=   peaks of a sound inside the composition
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { Express, NextFunction, Request, Response } from "express";
import { applySequenceOp, readSequence, SequenceEditError, type SequenceOp } from "../core/hf-edit.js";
import { compositionEntry } from "../core/hyperframes.js";
import { ProbeCache } from "../core/probe.js";
import { ensureWaveform } from "../core/waveform.js";
import { assetPath, portablePath, type LoadedProject } from "../core/project-io.js";

const require = createRequire(import.meta.url);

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

  app.get("/hf-runtime.js", (_req, res) => {
    res.type("application/javascript").sendFile(hyperframesRuntimePath(), { dotfiles: "allow", headers: { "cache-control": "no-cache" } });
  });

  app.get(
    "/hf/:assetId/*file",
    wrap(async (req, res) => {
      const file = folderFile(String(req.params.assetId), ([] as string[]).concat((req.params as Record<string, string | string[]>).file ?? []));
      if (/\.html?$/i.test(file)) {
        const text = await read(file);
        res.set("cache-control", "no-store").type("html").send(withRuntime(text));
        return;
      }
      if (!existsSync(file)) throw new RouteError(404, "arquivo não encontrado");
      res.sendFile(file, { dotfiles: "allow", headers: { "cache-control": "no-cache" } });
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
