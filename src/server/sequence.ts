/**
 * Sequence routes: read a HyperFrames composition (asset of type
 * "hyperframes") as a timeline model and apply edits to its HTML
 * (src/core/hf-edit.ts).
 *
 *   GET  /api/sequence/:assetId?file=          → {file, hash, model}
 *   POST /api/sequence/:assetId/op  {hash, op, file?}
 *        → {hash, before, after, model}; 409 {error, hash, model} when the file changed since `hash`;
 *          422 {error} when the edit cannot be done (read-only target, invalid value)
 *   PUT  /api/sequence/:assetId     {hash, text, file?}   (undo/redo: writes `text` if the file is still `hash`)
 *
 * `file` (optional) is a composition inside the asset's folder (a nested
 * composition, `data-composition-src`), relative to it. Writes are atomic
 * (temp file + rename) and serialized per file; the client keeps
 * {file, before, after} for undo.
 */
import { createHash } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Express, NextFunction, Request, Response } from "express";
import { applySequenceOp, readSequence, SequenceEditError, type SequenceOp } from "../core/hf-edit.js";
import { compositionEntry } from "../core/hyperframes.js";
import { assetPath, type LoadedProject } from "../core/project-io.js";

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

  app.get(
    "/api/sequence/:assetId",
    wrap(async (req, res) => {
      const file = fileOf(String(req.params.assetId), req.query.file);
      const text = await read(file);
      res.json({ file: label(file), hash: sequenceHash(text), model: modelOf(text) });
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
        if (req.body?.hash !== hash) throw new RouteError(409, "a animação foi alterada por outro programa", { hash, model: modelOf(before) });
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
        if (req.body?.hash !== hash) throw new RouteError(409, "a animação foi alterada por outro programa", { hash, model: modelOf(current) });
        if (text !== current) await writeAtomic(file, text);
        return { hash: sequenceHash(text), model };
      });
      res.json({ file: label(file), ...result });
    }),
  );
}
