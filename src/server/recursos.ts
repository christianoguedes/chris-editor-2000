/**
 * Recursos: a folder of reusable media shared by every project (transitions,
 * logos, vinhetas, downloaded music). Files live in category subfolders; extra
 * info (credits and licenses of downloaded music) in `.recursos.json`.
 *
 * Default folder: <Documents>/ChrisCut/Recursos (override with
 * CHRISCUT_RECURSOS or `serve --recursos <pasta>`).
 */
import { createWriteStream, existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { appDocumentsDir } from "./app-dirs.js";
import type { ProbeCache } from "../core/probe.js";
import type { MusicCatalog } from "./catalog.js";
import type { RecursoCategory, RecursoItem, RecursosState } from "./types.js";

export const MEDIA_EXT = /\.(mp4|mov|m4v|mkv|webm|avi|mts|m2ts|mxf|png|jpe?g|webp|bmp|gif|tiff?|wav|mp3|m4a|aac|flac|ogg)$/i;

export const CATEGORIES: { id: RecursoCategory; label: string; folder: string; hint: string }[] = [
  { id: "transicoes", label: "Transições", folder: "Transições", hint: "Vídeos com fundo verde/azul: entram com chroma key, centrados no corte mais perto do cursor." },
  { id: "logos", label: "Logos", folder: "Logos", hint: "PNG com fundo transparente: entram por cima de tudo, no canto, durante o vídeo inteiro." },
  { id: "vinhetas", label: "Vinhetas", folder: "Vinhetas", hint: "Aberturas e encerramentos: entram no início ou no fim do vídeo." },
  { id: "musicas", label: "Músicas", folder: "Músicas", hint: "Trilhas de fundo: entram numa trilha de áudio, baixas (30%) e com fade no fim. Busque mais na aba Músicas." },
];

export function defaultRecursosDir(): string {
  return process.env.CHRISCUT_RECURSOS || process.env.CHRIS_EDITOR_RECURSOS || path.join(appDocumentsDir(), "Recursos");
}

interface Meta {
  credit?: string;
  license?: string;
  source?: string;
  catalogId?: string;
}
type Sidecar = { files: Record<string, Meta> };

export class RecursosError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export class Recursos {
  constructor(
    readonly dir: string,
    private readonly probes: ProbeCache,
  ) {}

  private get sidecarFile(): string {
    return path.join(this.dir, ".recursos.json");
  }
  private async sidecar(): Promise<Sidecar> {
    try {
      return JSON.parse(await readFile(this.sidecarFile, "utf8")) as Sidecar;
    } catch {
      return { files: {} };
    }
  }
  private async setMeta(rel: string, meta: Meta | undefined): Promise<void> {
    const s = await this.sidecar();
    if (meta) s.files[rel] = meta;
    else delete s.files[rel];
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.sidecarFile, JSON.stringify(s, null, 2), "utf8");
  }

  async ensureFolders(): Promise<void> {
    for (const c of CATEGORIES) await mkdir(path.join(this.dir, c.folder), { recursive: true });
  }

  /** Absolute path of a recursos-relative path; refuses anything outside the folder. */
  resolve(rel: string): string {
    const abs = path.resolve(this.dir, rel);
    const r = path.relative(this.dir, abs);
    if (!r || r.startsWith("..") || path.isAbsolute(r)) throw new RecursosError("caminho fora da pasta de recursos", 403);
    return abs;
  }

  private rel(abs: string): string {
    return path.relative(this.dir, abs).split(path.sep).join("/");
  }

  folderOf(category: string): string {
    const c = CATEGORIES.find((x) => x.id === category);
    if (!c) throw new RecursosError(`categoria desconhecida: ${category}`);
    return path.join(this.dir, c.folder);
  }

  /** Every file, with media info; `assetOf` tells which are already in the project. */
  async list(assetOf: (abs: string) => string | undefined): Promise<RecursosState> {
    await this.ensureFolders();
    const meta = (await this.sidecar()).files;
    const categories = [];
    for (const c of CATEGORIES) {
      const folder = path.join(this.dir, c.folder);
      const names = (await readdir(folder).catch(() => [] as string[])).filter((n) => !n.startsWith(".") && MEDIA_EXT.test(n));
      names.sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
      const items: RecursoItem[] = [];
      for (const name of names) {
        const abs = path.join(folder, name);
        const rel = this.rel(abs);
        const size = (await stat(abs).catch(() => null))?.size ?? 0;
        const info = await this.probes.get(abs).catch(() => null);
        items.push({
          category: c.id,
          path: rel,
          name: path.parse(name).name,
          kind: info?.kind ?? null,
          size,
          duration: info?.duration || undefined,
          width: info?.width || undefined,
          height: info?.height || undefined,
          ...meta[rel],
          assetId: assetOf(abs),
        });
      }
      categories.push({ ...c, items });
    }
    return { dir: this.dir, categories };
  }

  /** Copies files from this computer into a category. */
  async addFiles(category: string, files: string[]): Promise<string[]> {
    const folder = this.folderOf(category);
    await mkdir(folder, { recursive: true });
    const out: string[] = [];
    for (const f of files) {
      if (!existsSync(f)) throw new RecursosError(`arquivo não encontrado: ${f}`);
      if (!MEDIA_EXT.test(f)) throw new RecursosError(`tipo de arquivo não suportado: ${path.basename(f)}`);
      const dest = freeName(folder, path.basename(f));
      if (path.resolve(f) !== path.resolve(dest)) await copyFile(f, dest);
      out.push(this.rel(dest));
    }
    return out;
  }

  /** Saves an uploaded stream (drag & drop from the OS) into a category. */
  async addStream(category: string, name: string, body: NodeJS.ReadableStream): Promise<string> {
    const clean = path.basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
    if (!clean || !MEDIA_EXT.test(clean)) throw new RecursosError(`tipo de arquivo não suportado: ${name}`);
    const folder = this.folderOf(category);
    await mkdir(folder, { recursive: true });
    const dest = freeName(folder, clean);
    const tmp = `${dest}.upload`;
    try {
      await pipeline(body, createWriteStream(tmp));
      await rename(tmp, dest);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
    return this.rel(dest);
  }

  async remove(rel: string): Promise<void> {
    await rm(this.resolve(rel), { force: true });
    await this.setMeta(rel, undefined);
  }

  async meta(rel: string): Promise<Meta> {
    return (await this.sidecar()).files[rel] ?? {};
  }

  /** Where a catalog track was saved, if it was. */
  async downloaded(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const [rel, m] of Object.entries((await this.sidecar()).files)) {
      if (m.catalogId && existsSync(path.join(this.dir, rel))) out.set(m.catalogId, rel);
    }
    return out;
  }

  /** Downloads a catalog track into Músicas (once). Returns its recursos path. */
  async download(catalog: MusicCatalog, id: string, signal?: AbortSignal): Promise<string> {
    const already = (await this.downloaded()).get(id);
    if (already) return already;
    const { track, audio } = await catalog.get(id);
    const folder = this.folderOf("musicas");
    await mkdir(folder, { recursive: true });
    const base = `${track.title}${track.artist ? ` - ${track.artist}` : ""}`.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 120).trim();
    const dest = freeName(folder, `${base}.${audio.ext}`);
    const r = await catalog.open(id);
    if (!r.body) throw new RecursosError("resposta vazia do servidor da música", 502);
    const tmp = `${dest}.download`;
    try {
      await pipeline(Readable.fromWeb(r.body as never), createWriteStream(tmp), { signal });
      await rename(tmp, dest);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
    const rel = this.rel(dest);
    await this.setMeta(rel, { credit: track.credit, license: track.license, source: track.source, catalogId: id });
    return rel;
  }
}

/** "a.mp3", or "a_2.mp3" if taken. */
function freeName(folder: string, name: string): string {
  const { name: n, ext } = path.parse(name);
  let f = path.join(folder, name);
  for (let i = 2; existsSync(f); i++) f = path.join(folder, `${n}_${i}${ext}`);
  return f;
}
