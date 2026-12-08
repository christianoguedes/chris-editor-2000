/**
 * Google Drive (API v3, plain fetch): browse folders, export a project to a
 * Drive folder and import a project folder from Drive.
 *
 *   GET  /api/drive/status                       → DriveStatus (never a token)
 *   PUT  /api/drive/client {clientId?, clientSecret?}   OAuth client typed in Configurações
 *   POST /api/drive/connect                      → {url, opened}: consent page (see google-oauth.ts)
 *   POST /api/drive/cancel | /api/drive/disconnect
 *   GET  /api/drive/list?folder=app|<folderId>&pageToken=   → DriveListing
 *   POST /api/drive/folder {parent, name}        → DriveItem (new folder)
 *   GET  /api/drive/projects                     → DriveProject[] (project folders and .zip files the app can see)
 *   GET  /api/drive/inspect?folder=<id>          → DriveInspect (projects, .zip files, size)
 *   POST /api/drive/import {folderId?|zip?, dest?, project?}   → job "drive" (result: DriveImportResult)
 *   POST /api/drive/picker {mode: folder|import} → {session, url}: the Google Picker page (/drive-picker)
 *   GET  /api/drive/picker/:session              → DrivePickerState (the UI polls it)
 *   GET  /api/drive/picker/:session/config | POST /api/drive/picker/:session {docs}   (used by the picker page)
 *
 * Scope drive.file: the app sees only files it created and files the user
 * picked in the Google Picker. Exports go by default to a "chris-editor"
 * folder it creates in Meu Drive; another folder is chosen with the Picker
 * (the app may create files inside a picked folder). A folder uploaded by
 * hand through the Drive website may not show its files to the app even when
 * picked: a .zip export is the reliable way to import those.
 *
 * Export: POST /api/export with options.drive = {folderId} exports into a
 * temporary folder, uploads it (the folder tree, or only the .zip) and deletes
 * the temporary copy (export-project.ts calls `exportToDrive`).
 *
 * Uploads are resumable and chunked (8 MB); 429/5xx and network errors are
 * retried with exponential backoff, asking Google where to resume. A 401
 * refreshes the access token once. Google Docs/Sheets/Slides files cannot be
 * downloaded as they are: imports skip them with a warning.
 */
import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import express, { type Express, type NextFunction, type Request as ExpressRequest, type Response as ExpressResponse } from "express";
import { loadProject } from "../core/project-io.js";
import {
  isProjectFileName,
  type DriveImportResult,
  type DriveInspect,
  type DriveItem,
  type DriveListing,
  type DrivePickedDoc,
  type DrivePickerState,
  type DriveProject,
  type DriveUploadResult,
} from "./drive-types.js";
import { DriveAuthError, GoogleAuth, type GoogleFetch } from "./google-oauth.js";
import { JobQueue } from "./jobs.js";
import type { UserSettings } from "./settings.js";
import { extractZip } from "./unzip.js";

export const DRIVE_API = "https://www.googleapis.com/drive/v3";
export const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";
/** The app's own folder in Meu Drive (default destination of exports). */
export const APP_FOLDER = "chris-editor";
const SHORTCUT_MIME = "application/vnd.google-apps.shortcut";
const ITEM_FIELDS = "id,name,mimeType,size,modifiedTime,shortcutDetails(targetId,targetMimeType)";

/** A Drive API failure, with a short Portuguese reason. */
export class DriveError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "DriveError";
  }
}

async function driveError(res: Response): Promise<DriveError> {
  let message = "";
  let reason = "";
  try {
    const j = (await res.json()) as { error?: { message?: string; errors?: { reason?: string }[] } };
    message = j.error?.message ?? "";
    reason = j.error?.errors?.[0]?.reason ?? "";
  } catch {
    /* not JSON */
  }
  const s = res.status;
  if (reason === "storageQuotaExceeded") return new DriveError("o Google Drive está sem espaço", s);
  if (s === 404) return new DriveError("pasta ou arquivo não encontrado no Google Drive (ou sem acesso)", s);
  if (s === 403 && /rateLimit/i.test(reason)) return new DriveError("limite de uso do Google Drive atingido; tente daqui a pouco", s);
  if (s === 403) return new DriveError(`sem permissão no Google Drive${message ? `: ${message.slice(0, 160)}` : ""}`, s);
  if (s >= 500) return new DriveError(`o Google Drive está com problemas (HTTP ${s})`, s);
  return new DriveError(`o Google Drive recusou o pedido (HTTP ${s}${message ? `: ${message.slice(0, 200)}` : ""})`, s);
}

const MIME: Record<string, string> = {
  ".json": "application/json",
  ".chris": "application/json",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".srt": "application/x-subrip",
  ".md": "text/markdown",
  ".html": "text/html",
  ".zip": "application/zip",
};
const mimeOf = (file: string) => MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";

/** A Drive name as a file name that works on Windows and macOS. */
export function localName(name: string): string {
  const clean = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/[. ]+$/, "")
    .trim();
  if (!clean || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(clean)) return `_${clean}`;
  return clean;
}

/** A folder that does not exist yet: "name", "name (2)"… */
export function uniqueLocalDir(parent: string, name: string): string {
  for (let i = 1; ; i++) {
    const p = path.join(parent, i > 1 ? `${name} (${i})` : name);
    if (!existsSync(p)) return p;
  }
}

/** Default parent of imported projects: Documents/chris-editor/Google Drive. */
export function defaultImportDir(): string {
  return path.join(os.homedir(), "Documents", "chris-editor", "Google Drive");
}

const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

interface RawFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  parents?: string[];
  driveId?: string;
  shortcutDetails?: { targetId?: string; targetMimeType?: string };
}

export interface TreeFile {
  id: string;
  rel: string;
  size: number;
  mimeType: string;
}

export interface DriveClientOptions {
  auth: Pick<GoogleAuth, "accessToken">;
  fetch: GoogleFetch;
  /** Upload chunk size (multiple of 256 KiB; default 8 MB). */
  chunkSize?: number;
  /** Retries of a failing request (default 6). */
  retries?: number;
  /** First backoff delay in ms (default 1000; doubles each time, with jitter). */
  backoffMs?: number;
}

type Progress = (bytes: number) => void;

export class DriveClient {
  private rootId: string | null = null;
  private appRootId: string | null = null;
  readonly chunkSize: number;
  private readonly retries: number;
  private readonly backoffMs: number;

  constructor(private readonly o: DriveClientOptions) {
    this.chunkSize = o.chunkSize ?? 8 * 1024 * 1024;
    this.retries = o.retries ?? 6;
    this.backoffMs = o.backoffMs ?? 1000;
  }

  private wait(attempt: number, signal?: AbortSignal): Promise<void> {
    const ms = this.backoffMs * 2 ** Math.min(attempt, 6) * (1 + Math.random() * 0.25);
    return new Promise((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => (clearTimeout(t), reject(new Error("cancelado"))), { once: true });
    });
  }

  /** An authorized request: refreshes the token once on 401, retries 429/5xx/rate limits and network errors. */
  async call(url: string, init: { method?: string; headers?: Record<string, string>; body?: Uint8Array | string; signal?: AbortSignal } = {}): Promise<Response> {
    let refreshed = false;
    let force = false;
    for (let attempt = 0; ; attempt++) {
      init.signal?.throwIfAborted();
      const token = await this.o.auth.accessToken(force);
      force = false;
      let res: Response;
      try {
        res = await this.o.fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } });
      } catch (e) {
        if (init.signal?.aborted || attempt >= this.retries) throw new DriveError(`não consegui falar com o Google Drive: ${(e as Error).message}`, 502);
        await this.wait(attempt, init.signal);
        continue;
      }
      if (res.status === 401 && !refreshed) {
        refreshed = force = true;
        attempt--;
        continue;
      }
      let retry = res.status === 429 || res.status >= 500;
      if (res.status === 403) {
        const body = await res.clone().text().catch(() => "");
        retry = /rateLimitExceeded|userRateLimitExceeded/.test(body);
      }
      if (retry && attempt < this.retries) {
        await res.body?.cancel().catch(() => {});
        await this.wait(attempt, init.signal);
        continue;
      }
      return res;
    }
  }

  private async json<T>(url: string, init: Parameters<DriveClient["call"]>[1] = {}): Promise<T> {
    const res = await this.call(url, { ...init, headers: { accept: "application/json", ...init.headers } });
    if (!res.ok) throw await driveError(res);
    return (await res.json()) as T;
  }

  private api(p: string, params: Record<string, string | undefined> = {}): string {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined) sp.set(k, v);
    return `${DRIVE_API}/${p}?${sp}`;
  }

  getFile(id: string): Promise<RawFile> {
    return this.json<RawFile>(this.api(`files/${encodeURIComponent(id)}`, { fields: "id,name,mimeType,parents,driveId", supportsAllDrives: "true" }));
  }

  private async myDriveRoot(): Promise<string> {
    this.rootId ??= (await this.getFile("root")).id;
    return this.rootId;
  }

  private toItem(f: RawFile): DriveItem | null {
    if (f.mimeType === SHORTCUT_MIME) {
      // A shortcut to a folder browses like the folder.
      if (f.shortcutDetails?.targetMimeType !== FOLDER_MIME || !f.shortcutDetails.targetId) return null;
      return { id: f.shortcutDetails.targetId, name: f.name, kind: "folder", mimeType: FOLDER_MIME, modifiedTime: f.modifiedTime };
    }
    return {
      id: f.id,
      name: f.name,
      kind: f.mimeType === FOLDER_MIME ? "folder" : "file",
      size: f.size !== undefined ? Number(f.size) : undefined,
      modifiedTime: f.modifiedTime,
      mimeType: f.mimeType,
    };
  }

  /**
   * The "chris-editor" folder in Meu Drive, where exports go by default
   * (created the first time). With drive.file only folders the app created
   * are found, so a folder of the same name made by hand is not reused.
   */
  async appRoot(signal?: AbortSignal): Promise<string> {
    if (this.appRootId) return this.appRootId;
    const r = await this.json<{ files?: RawFile[] }>(
      this.api("files", { q: `name='${q(APP_FOLDER)}' and mimeType='${FOLDER_MIME}' and 'root' in parents and trashed=false`, fields: "files(id)", orderBy: "createdTime", pageSize: "10" }),
      { signal },
    );
    this.appRootId = r.files?.[0]?.id ?? (await this.createFolder("root", APP_FOLDER, signal)).id;
    return this.appRootId;
  }

  /** The Drive folder id a reference stands for ("app" = the chris-editor folder). */
  async resolveFolder(ref: string, signal?: AbortSignal): Promise<string> {
    const r = ref.trim();
    if (!r || r === "app") return this.appRoot(signal);
    return r;
  }

  /** One page of a folder for the folder browser. */
  async list(folder: string, pageToken?: string): Promise<DriveListing> {
    const id = await this.resolveFolder(folder);
    const crumbs = folder === "app" || !folder ? [{ id: "app", name: APP_FOLDER }] : await this.breadcrumb(id);
    const r = await this.json<{ files?: RawFile[]; nextPageToken?: string }>(
      this.api("files", {
        q: `'${q(id)}' in parents and trashed=false`,
        fields: `nextPageToken,files(${ITEM_FIELDS})`,
        orderBy: "folder,name_natural",
        pageSize: "200",
        pageToken,
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      }),
    );
    const items = (r.files ?? []).map((f) => this.toItem(f)).filter((x): x is DriveItem => !!x);
    return { folder: folder || "app", path: crumbs, items, nextPageToken: r.nextPageToken, writable: true };
  }

  /** Path down to `id`, from the chris-editor folder, Meu Drive, or the highest folder the app can see. */
  async breadcrumb(id: string): Promise<DriveListing["path"]> {
    const appRoot = this.appRootId;
    const root = await this.myDriveRoot().catch(() => "");
    const chain: DriveListing["path"] = [];
    let cur: RawFile | null = await this.getFile(id);
    for (let depth = 0; cur && depth < 30; depth++) {
      if (cur.id === appRoot) return [{ id: "app", name: APP_FOLDER }, ...chain];
      if (cur.id === root) return [{ id: "root", name: "Meu Drive" }, ...chain];
      chain.unshift({ id: cur.id, name: cur.name });
      const parent: string | undefined = cur.parents?.[0];
      if (!parent) break;
      // With drive.file a parent the user did not pick is not visible: the chain stops there.
      cur = await this.getFile(parent).catch(() => null);
    }
    return chain;
  }

  async createFolder(parent: string, name: string, signal?: AbortSignal): Promise<DriveItem> {
    const clean = name.trim();
    if (!clean) throw new DriveError("dê um nome para a pasta", 400);
    const parentId = parent === "root" ? "root" : await this.resolveFolder(parent, signal);
    const f = await this.json<RawFile>(this.api("files", { supportsAllDrives: "true", fields: ITEM_FIELDS }), {
      method: "POST",
      headers: { "content-type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ name: clean, mimeType: FOLDER_MIME, parents: [parentId] }),
      signal,
    });
    return this.toItem(f)!;
  }

  /**
   * Projects the app can see: project files (.chris, project.json) and .zip
   * exports. Drive limits drive.file searches to files the app created or the
   * user picked.
   */
  async projects(signal?: AbortSignal): Promise<DriveProject[]> {
    const out: DriveProject[] = [];
    let pageToken: string | undefined;
    const files: RawFile[] = [];
    do {
      const r = await this.json<{ files?: RawFile[]; nextPageToken?: string }>(
        this.api("files", {
          q: "trashed=false and (mimeType='application/json' or mimeType='application/zip' or mimeType='application/x-zip-compressed' or mimeType='application/octet-stream')",
          fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime,parents)",
          orderBy: "modifiedTime desc",
          pageSize: "200",
          pageToken,
          supportsAllDrives: "true",
          includeItemsFromAllDrives: "true",
        }),
        { signal },
      );
      files.push(...(r.files ?? []));
      pageToken = r.nextPageToken;
    } while (pageToken && files.length < 1000);
    const folderNames = new Map<string, string>();
    for (const f of files) {
      if (/\.zip$/i.test(f.name)) {
        out.push({ kind: "zip", fileId: f.id, name: f.name.replace(/\.zip$/i, ""), modifiedTime: f.modifiedTime, size: f.size !== undefined ? Number(f.size) : undefined });
      } else if (isProjectFileName(f.name) && f.parents?.[0]) {
        const folderId = f.parents[0];
        if (!folderNames.has(folderId)) folderNames.set(folderId, await this.getFile(folderId).then((x) => x.name, () => ""));
        const folder = folderNames.get(folderId);
        // A project file whose folder the app cannot see cannot be imported with its media.
        if (!folder) continue;
        out.push({ kind: "folder", fileId: f.id, folderId, projectFile: f.name, name: folder, modifiedTime: f.modifiedTime });
      }
    }
    return out;
  }

  /** Every child of a folder (all pages). */
  async children(folderId: string, signal?: AbortSignal): Promise<RawFile[]> {
    const out: RawFile[] = [];
    let pageToken: string | undefined;
    do {
      const r = await this.json<{ files?: RawFile[]; nextPageToken?: string }>(
        this.api("files", {
          q: `'${q(folderId)}' in parents and trashed=false`,
          fields: `nextPageToken,files(${ITEM_FIELDS})`,
          pageSize: "1000",
          pageToken,
          supportsAllDrives: "true",
          includeItemsFromAllDrives: "true",
        }),
        { signal },
      );
      out.push(...(r.files ?? []));
      pageToken = r.nextPageToken;
    } while (pageToken);
    return out;
  }

  /** A name not used yet among a folder's children: "name", "name (2)"… */
  private async freeName(parentId: string, name: string, signal?: AbortSignal): Promise<string> {
    const taken = new Set((await this.children(parentId, signal)).map((f) => f.name.toLowerCase()));
    for (let i = 1; ; i++) {
      const n = i > 1 ? `${name} (${i})` : name;
      if (!taken.has(n.toLowerCase())) return n;
    }
  }

  /** Every file under a folder, with local relative paths; Docs-native files and shortcuts are skipped. */
  async tree(folderId: string, signal?: AbortSignal): Promise<{ files: TreeFile[]; skipped: string[] }> {
    const files: TreeFile[] = [];
    const skipped: string[] = [];
    const walk = async (id: string, rel: string, depth: number) => {
      if (depth > 30) return;
      const used = new Set<string>();
      for (const f of await this.children(id, signal)) {
        let name = localName(f.name);
        for (let i = 2; used.has(name.toLowerCase()); i++) {
          const ext = path.extname(localName(f.name));
          name = `${path.basename(localName(f.name), ext)} (${i})${ext}`;
        }
        used.add(name.toLowerCase());
        const r = rel ? `${rel}/${name}` : name;
        if (f.mimeType === FOLDER_MIME) await walk(f.id, r, depth + 1);
        else if (f.mimeType.startsWith("application/vnd.google-apps.")) skipped.push(r);
        else files.push({ id: f.id, rel: r, size: Number(f.size ?? 0), mimeType: f.mimeType });
      }
    };
    await walk(folderId, "", 0);
    return { files, skipped };
  }

  /** Downloads a file (streamed); a broken transfer resumes where it stopped. */
  async download(fileId: string, dest: string, onBytes: Progress = () => {}, signal?: AbortSignal): Promise<number> {
    const part = `${dest}.part`;
    await mkdir(path.dirname(dest), { recursive: true });
    let have = 0;
    await rm(part, { force: true });
    for (let attempt = 0; ; attempt++) {
      const res = await this.call(this.api(`files/${encodeURIComponent(fileId)}`, { alt: "media", supportsAllDrives: "true", acknowledgeAbuse: "false" }), {
        headers: have ? { range: `bytes=${have}-` } : {},
        signal,
      });
      if (!res.ok && res.status !== 206) {
        if (res.status === 416 && have) break; // already complete
        throw await driveError(res);
      }
      if (have && res.status !== 206) {
        onBytes(-have);
        have = 0;
      }
      try {
        await pipeline(
          Readable.fromWeb((res.body ?? new Blob([]).stream()) as never),
          new Transform({
            transform(chunk: Buffer, _enc, cb) {
              have += chunk.length;
              onBytes(chunk.length);
              cb(null, chunk);
            },
          }),
          createWriteStream(part, { flags: have ? "a" : "w" }),
          { signal },
        );
        break;
      } catch (e) {
        if (signal?.aborted || attempt >= this.retries) throw e;
        have = (await stat(part).catch(() => null))?.size ?? 0;
        await this.wait(attempt, signal);
      }
    }
    await rename(part, dest);
    return have;
  }

  /** Resumable upload in chunks; returns the new file. */
  async upload(file: string, parentId: string, name = path.basename(file), onBytes: Progress = () => {}, signal?: AbortSignal): Promise<DriveItem> {
    const size = (await stat(file)).size;
    const type = mimeOf(file);
    const start = async () => {
      const res = await this.call(`${DRIVE_UPLOAD_API}/files?uploadType=resumable&supportsAllDrives=true&fields=${encodeURIComponent(ITEM_FIELDS)}`, {
        method: "POST",
        headers: { "content-type": "application/json; charset=UTF-8", "x-upload-content-type": type, "x-upload-content-length": String(size) },
        body: JSON.stringify({ name, parents: [parentId] }),
        signal,
      });
      if (!res.ok) throw await driveError(res);
      const loc = res.headers.get("location");
      if (!loc) throw new DriveError("o Google Drive não abriu o envio", 502);
      return loc;
    };
    const fh = await open(file, "r");
    let reported = 0;
    const report = (to: number) => {
      if (to !== reported) onBytes(to - reported);
      reported = to;
    };
    try {
      let session = await start();
      let offset = 0;
      let failures = 0;
      let restarts = 0;
      const nextFrom = (res: Response) => {
        const m = /bytes=0-(\d+)/.exec(res.headers.get("range") ?? "");
        return m ? Number(m[1]) + 1 : 0;
      };
      for (;;) {
        signal?.throwIfAborted();
        const end = Math.min(offset + this.chunkSize, size);
        const body = Buffer.alloc(end - offset);
        if (body.length) await fh.read(body, 0, body.length, offset);
        let res: Response | null = null;
        try {
          res = await this.o.fetch(session, {
            method: "PUT",
            headers: { "content-type": type, "content-range": size === 0 ? "bytes */0" : `bytes ${offset}-${end - 1}/${size}` },
            body,
            signal,
          });
        } catch (e) {
          if (signal?.aborted) throw e;
        }
        if (res && (res.status === 200 || res.status === 201)) {
          report(size);
          return this.toItem((await res.json()) as RawFile)!;
        }
        if (res && res.status === 308) {
          offset = nextFrom(res);
          report(offset);
          failures = 0;
          continue;
        }
        if (res && (res.status === 404 || res.status === 410)) {
          // The upload session expired: start over.
          if (++restarts > 2) throw await driveError(res);
          session = await start();
          offset = 0;
          report(0);
          continue;
        }
        if (res && res.status !== 429 && res.status < 500) throw await driveError(res);
        await res?.body?.cancel().catch(() => {});
        if (++failures > this.retries) throw res ? await driveError(res) : new DriveError("a conexão com o Google Drive caiu durante o envio", 502);
        await this.wait(failures - 1, signal);
        // Ask Google how much it got, and go on from there.
        try {
          const st = await this.o.fetch(session, { method: "PUT", headers: { "content-range": `bytes */${size}` }, body: new Uint8Array(0), signal });
          if (st.status === 200 || st.status === 201) {
            report(size);
            return this.toItem((await st.json()) as RawFile)!;
          }
          if (st.status === 308) offset = nextFrom(st);
          else await st.body?.cancel().catch(() => {});
        } catch (e) {
          if (signal?.aborted) throw e;
        }
        report(offset);
      }
    } finally {
      await fh.close();
    }
  }

  /** Uploads a local folder as a new Drive folder (named `name`, or "name (2)" when taken). */
  async uploadTree(
    dir: string,
    parentId: string,
    name: string,
    progress: (filesDone: number, files: number, bytes: number, total: number) => void = () => {},
    signal?: AbortSignal,
  ): Promise<DriveUploadResult> {
    const files = await listLocal(dir);
    const sizes = await Promise.all(files.map(async (f) => (await stat(path.join(dir, ...f.split("/")))).size));
    const total = sizes.reduce((a, b) => a + b, 0);
    const top = await this.createFolder(parentId, await this.freeName(parentId, name, signal), signal);
    const folders = new Map<string, string>([["", top.id]]);
    const folderFor = async (rel: string): Promise<string> => {
      const known = folders.get(rel);
      if (known) return known;
      const parent = await folderFor(rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
      const f = await this.createFolder(parent, rel.slice(rel.lastIndexOf("/") + 1), signal);
      folders.set(rel, f.id);
      return f.id;
    };
    let bytes = 0;
    progress(0, files.length, 0, total);
    for (const [i, rel] of files.entries()) {
      const parent = await folderFor(rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
      await this.upload(path.join(dir, ...rel.split("/")), parent, rel.slice(rel.lastIndexOf("/") + 1), (n) => {
        bytes += n;
        progress(i, files.length, bytes, total);
      }, signal);
      progress(i + 1, files.length, bytes, total);
    }
    return { id: top.id, name: top.name, kind: "folder", url: `https://drive.google.com/drive/folders/${top.id}`, files: files.length, bytes: total };
  }
}

/** Every file under a local folder, relative paths with "/". */
async function listLocal(dir: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const it of (await readdir(path.join(dir, rel), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const r = rel ? `${rel}/${it.name}` : it.name;
    if (it.isDirectory()) out.push(...(await listLocal(dir, r)));
    else if (it.isFile()) out.push(r);
  }
  return out;
}

// ------------------------------------------------------------------ import

const depthOf = (rel: string) => rel.split("/").length;

/** The app cannot see inside a folder picked with the Picker (drive.file): suggest the .zip. */
export const FOLDER_NOT_VISIBLE =
  "Não consegui ver os arquivos dessa pasta: o Google só libera para o app os arquivos que ele mesmo criou ou que você escolheu. " +
  "Para um projeto enviado à mão pelo site do Drive, envie-o como .zip (Exportar projeto → .zip) e escolha o .zip.";

export async function inspectFolder(drive: DriveClient, folderId: string, importDir = defaultImportDir()): Promise<DriveInspect> {
  const meta = await drive.getFile(folderId);
  if (meta.mimeType !== FOLDER_MIME) throw new DriveError("escolha uma pasta do Drive", 400);
  const { files, skipped } = await drive.tree(folderId);
  const projects = files
    .filter((f) => isProjectFileName(path.basename(f.rel)) && depthOf(f.rel) <= 3)
    .sort((a, b) => depthOf(a.rel) - depthOf(b.rel) || Number(/\.chris$/i.test(b.rel)) - Number(/\.chris$/i.test(a.rel)) || a.rel.localeCompare(b.rel))
    .map((f) => ({ id: f.id, rel: f.rel }));
  const zips = files.filter((f) => /\.zip$/i.test(f.rel) && depthOf(f.rel) <= 2).map((f) => ({ id: f.id, rel: f.rel, size: f.size }));
  if (!projects.length && !zips.length) throw new DriveError(files.length ? "essa pasta do Drive não tem um projeto (.chris ou project.json) nem um .zip" : FOLDER_NOT_VISIBLE, 400);
  return {
    id: meta.id,
    name: meta.name,
    projects,
    zips,
    files: files.length,
    bytes: files.reduce((n, f) => n + f.size, 0),
    skipped,
    defaultDest: uniqueLocalDir(importDir, localName(meta.name)),
  };
}

/** The shallowest project file under a local folder (.chris before project.json). */
async function findProjectFile(dir: string): Promise<string | null> {
  const files = (await listLocal(dir)).filter((f) => isProjectFileName(path.basename(f)));
  files.sort((a, b) => depthOf(a) - depthOf(b) || Number(/\.chris$/i.test(b)) - Number(/\.chris$/i.test(a)));
  return files[0] ? path.join(dir, ...files[0].split("/")) : null;
}

export interface ImportRequest {
  /** Drive folder holding the project (the whole tree is downloaded). */
  folderId?: string;
  /** Local folder to create (must not exist or be empty); default Documents/chris-editor/Google Drive/<name>. */
  dest?: string;
  /** Relative path of the project file to open (when the folder has several). */
  project?: string;
  /** Id of a .zip export to download and extract instead of a folder. */
  zip?: string;
}

export async function importFromDrive(
  drive: DriveClient,
  req: ImportRequest,
  ctx: { progress?: (f: number, stage?: string) => void; signal?: AbortSignal; importDir?: string } = {},
): Promise<DriveImportResult> {
  const id = req.zip ?? req.folderId;
  if (!id) throw new DriveError("escolha o projeto no Drive", 400);
  const meta = await drive.getFile(id);
  const baseName = localName(req.zip ? meta.name.replace(/\.zip$/i, "") : meta.name);
  let dest = req.dest?.trim() ? path.resolve(req.dest.trim()) : uniqueLocalDir(ctx.importDir ?? defaultImportDir(), baseName);
  if (existsSync(dest) && (await readdir(dest)).length) dest = uniqueLocalDir(path.dirname(dest), path.basename(dest));
  const warnings: string[] = [];
  const progress = ctx.progress ?? (() => {});
  progress(0, "Lendo o Google Drive");
  await mkdir(dest, { recursive: true });
  try {
    if (req.zip) {
      const size = Number((meta as RawFile & { size?: string }).size ?? 0);
      const tmp = path.join(dest, `.download-${randomUUID().slice(0, 8)}.zip`);
      let got = 0;
      await drive.download(req.zip, tmp, (n) => {
        got += n;
        progress(0.8 * (size ? Math.min(1, got / size) : 0), `Baixando ${meta.name}`);
      }, ctx.signal);
      const r = await extractZip(tmp, dest, {
        stripTop: true,
        signal: ctx.signal,
        onProgress: (b, t) => progress(0.8 + 0.2 * (t ? b / t : 1), "Extraindo o .zip"),
      });
      await rm(tmp, { force: true });
      const project = await findProjectFile(dest);
      if (!project) throw new DriveError("o .zip não tem um projeto (.chris ou project.json)", 400);
      await loadProject(project);
      progress(1, "pronto");
      return { dir: dest, project, files: r.files, bytes: r.bytes, warnings };
    }
    const { files, skipped } = await drive.tree(id, ctx.signal);
    if (!files.length && !skipped.length) throw new DriveError(FOLDER_NOT_VISIBLE, 400);
    const candidates = files.filter((f) => isProjectFileName(path.basename(f.rel)));
    const chosen = req.project ? candidates.find((f) => f.rel === req.project) : candidates.sort((a, b) => depthOf(a.rel) - depthOf(b.rel))[0];
    if (!chosen) throw new DriveError(req.project ? `o projeto ${req.project} não está nessa pasta` : "essa pasta do Drive não tem um projeto (.chris ou project.json)", 400);
    if (skipped.length) warnings.push(`Arquivos do Google Docs/Planilhas/Apresentações e atalhos não foram baixados: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? "…" : ""}`);
    const total = Math.max(1, files.reduce((n, f) => n + f.size, 0));
    let done = 0;
    for (const [i, f] of files.entries()) {
      ctx.signal?.throwIfAborted();
      const stage = `Baixando do Google Drive (${i + 1} de ${files.length})`;
      progress(done / total, stage);
      await drive.download(f.id, path.join(dest, ...f.rel.split("/")), (n) => {
        done += n;
        progress(Math.min(0.99, done / total), stage);
      }, ctx.signal);
    }
    const project = path.join(dest, ...chosen.rel.split("/"));
    await loadProject(project);
    progress(1, "pronto");
    return { dir: dest, project, files: files.length, bytes: files.reduce((n, f) => n + f.size, 0), warnings };
  } catch (e) {
    await rm(dest, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

// ------------------------------------------------------------------ export

/** Where an export to Drive is written before the upload. */
export function driveStagingDir(): string {
  return path.join(os.tmpdir(), "chris-editor-drive", randomUUID());
}

/**
 * Uploads a finished export (the .zip when there is one, otherwise the folder)
 * into the Drive folder `folderRef` ("app" = the chris-editor folder), then
 * deletes the local staging folder.
 */
export async function exportToDrive(
  drive: DriveClient,
  result: { dir?: string; zip?: string },
  folderRef: string,
  staging: string,
  ctx: { progress?: (f: number, stage?: string) => void; signal?: AbortSignal } = {},
): Promise<DriveUploadResult> {
  const progress = ctx.progress ?? (() => {});
  try {
    const parentId = await drive.resolveFolder(folderRef, ctx.signal);
    if (result.zip && existsSync(result.zip)) {
      const size = (await stat(result.zip)).size;
      let sent = 0;
      const stage = "Enviando para o Google Drive (1 de 1)";
      progress(0, stage);
      const f = await drive.upload(result.zip, parentId, path.basename(result.zip), (n) => {
        sent += n;
        progress(size ? sent / size : 1, stage);
      }, ctx.signal);
      return { id: f.id, name: f.name, kind: "file", url: `https://drive.google.com/file/d/${f.id}/view`, files: 1, bytes: size };
    }
    if (!result.dir) throw new DriveError("a exportação não gerou nada para enviar", 500);
    return await drive.uploadTree(
      result.dir,
      parentId,
      path.basename(result.dir),
      (i, n, b, t) => progress(t ? b / t : n ? i / n : 1, `Enviando para o Google Drive (${Math.min(i + 1, n)} de ${n})`),
      ctx.signal,
    );
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

// ------------------------------------------------------------------ Google Picker

/**
 * The Google Picker is a web widget (apis.google.com) that needs the access
 * token: it runs in a small page of this local server (/drive-picker), opened
 * in its own window. The page gets the token for its session only, and posts
 * the chosen files back; the editor polls the session.
 */
interface PickerSession {
  mode: "folder" | "import";
  state: DrivePickerState;
  expires: number;
}

export class PickerSessions {
  private sessions = new Map<string, PickerSession>();

  create(mode: "folder" | "import"): string {
    const now = Date.now();
    for (const [k, v] of this.sessions) if (v.expires < now) this.sessions.delete(k);
    const id = randomUUID();
    this.sessions.set(id, { mode, state: { state: "waiting" }, expires: now + 15 * 60_000 });
    return id;
  }

  get(id: string): PickerSession | undefined {
    const s = this.sessions.get(id);
    return s && s.expires >= Date.now() ? s : undefined;
  }

  /** The page reports what was picked (or that it was closed). */
  finish(id: string, docs: DrivePickedDoc[] | null): boolean {
    const s = this.get(id);
    if (!s || s.state.state !== "waiting") return false;
    s.state = docs ? { state: "picked", docs } : { state: "canceled" };
    return true;
  }
}

/** The picker page: minimal and isolated (only Google's script and this inline one). */
function pickerPage(): string {
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Escolher no Google Drive</title>
<style>body{margin:0;height:100vh;display:grid;place-items:center;background:#16181c;color:#e6e8eb;font:15px system-ui,sans-serif}p{max-width:460px;text-align:center}</style>
</head><body><p id="msg">Abrindo o Google Drive…</p>
<script>
(async () => {
  const msg = document.getElementById("msg");
  const session = new URLSearchParams(location.search).get("session") || "";
  const done = async (docs) => {
    await fetch("/api/drive/picker/" + encodeURIComponent(session), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ docs }) }).catch(() => {});
    msg.textContent = docs ? "Pronto. Pode fechar esta janela." : "Cancelado. Pode fechar esta janela.";
    setTimeout(() => window.close(), 300);
  };
  window.addEventListener("beforeunload", () => navigator.sendBeacon("/api/drive/picker/" + encodeURIComponent(session), new Blob([JSON.stringify({ docs: null })], { type: "application/json" })));
  const r = await fetch("/api/drive/picker/" + encodeURIComponent(session) + "/config");
  const cfg = await r.json();
  if (!r.ok) { msg.textContent = cfg.error || "Não deu para abrir o Google Drive."; return; }
  const s = document.createElement("script");
  s.src = "https://apis.google.com/js/api.js";
  s.onerror = () => (msg.textContent = "Não consegui carregar o Google Picker (sem internet?).");
  s.onload = () => gapi.load("picker", () => {
    const P = google.picker;
    const view = new P.DocsView(cfg.mode === "folder" ? P.ViewId.FOLDERS : P.ViewId.DOCS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes(cfg.mode === "folder" ? "application/vnd.google-apps.folder" : "application/vnd.google-apps.folder,application/zip,application/x-zip-compressed,application/json,application/octet-stream");
    new P.PickerBuilder()
      .addView(view)
      .setOAuthToken(cfg.token)
      .setDeveloperKey(cfg.apiKey)
      .setAppId(cfg.appId)
      .setLocale("pt-BR")
      .setTitle(cfg.mode === "folder" ? "Escolha a pasta de destino" : "Escolha o projeto (.zip, pasta ou arquivo .chris)")
      .setCallback((data) => {
        if (data.action === P.Action.PICKED) done((data.docs || []).map((d) => ({ id: d.id, name: d.name, mimeType: d.mimeType, parentId: d.parentId })));
        else if (data.action === P.Action.CANCEL) done(null);
      })
      .build()
      .setVisible(true);
    msg.textContent = "";
  });
  document.head.appendChild(s);
})();
</script></body></html>`;
}

// ------------------------------------------------------------------ routes

export interface DriveService {
  auth: GoogleAuth;
  drive: DriveClient;
  pickers: PickerSessions;
  importDir?: string;
}

export interface DriveTuning {
  chunkSize?: number;
  retries?: number;
  backoffMs?: number;
  /** Parent folder of imported projects (default Documents/chris-editor/Google Drive). */
  importDir?: string;
  /** Build-time OAuth client files (tests: []). */
  buildConfigFiles?: string[];
}

export function createDriveService(o: { settings: UserSettings; fetch: GoogleFetch; openExternal?: (url: string) => void } & DriveTuning): DriveService {
  const auth = new GoogleAuth({ settings: o.settings, fetch: o.fetch, openExternal: o.openExternal, buildConfigFiles: o.buildConfigFiles });
  const drive = new DriveClient({ auth, fetch: o.fetch, chunkSize: o.chunkSize, retries: o.retries, backoffMs: o.backoffMs });
  return { auth, drive, pickers: new PickerSessions(), importDir: o.importDir };
}

export function sendDriveError(res: ExpressResponse, e: unknown): void {
  if (e instanceof DriveAuthError) res.status(401).json({ error: e.message, auth: true });
  else if (e instanceof DriveError) res.status(e.status >= 500 ? 502 : e.status).json({ error: e.message });
  else res.status(500).json({ error: (e as Error).message });
}

function needConnection(auth: GoogleAuth): void {
  if (!auth.client()) throw new DriveAuthError("O Google Drive não está configurado: veja ⚙ Configurações → Google Drive.");
  if (!auth.connected) throw new DriveAuthError(auth.status().error ?? "Conecte sua conta do Google em ⚙ Configurações → Google Drive.");
}

const pickDoc = (d: unknown): DrivePickedDoc | null => {
  const o = d as Record<string, unknown>;
  if (!o || typeof o.id !== "string" || !o.id) return null;
  return { id: o.id, name: String(o.name ?? ""), mimeType: String(o.mimeType ?? ""), parentId: typeof o.parentId === "string" ? o.parentId : undefined };
};

export function registerDriveRoutes(app: Express, svc: DriveService, ctx: { jobs: JobQueue }): void {
  const { auth, drive, pickers } = svc;
  const wrap =
    (fn: (req: ExpressRequest, res: ExpressResponse) => Promise<unknown>) => (req: ExpressRequest, res: ExpressResponse, _next: NextFunction) =>
      void fn(req, res).catch((e) => sendDriveError(res, e));
  app.get("/api/drive/status", (_req, res) => {
    res.json(auth.status());
  });
  app.put(
    "/api/drive/client",
    wrap(async (req, res) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const pick = (v: unknown) => (v === null ? null : typeof v === "string" ? v : undefined);
      const clientId = pick(b.clientId);
      if (clientId && /\s/.test(clientId.trim())) throw new DriveError("o ID do cliente não pode ter espaços", 400);
      const appId = pick(b.appId);
      if (appId && !/^\d+$/.test(appId.trim())) throw new DriveError("o número do projeto do Google Cloud tem só dígitos", 400);
      await auth.setClient({ clientId, clientSecret: pick(b.clientSecret), pickerApiKey: pick(b.pickerApiKey), appId });
      res.json(auth.status());
    }),
  );
  app.post(
    "/api/drive/connect",
    wrap(async (_req, res) => {
      if (!auth.client()) throw new DriveError("Informe antes o ID e o segredo do cliente OAuth (Configurações → Google Drive).", 400);
      res.json(await auth.start());
    }),
  );
  app.post("/api/drive/cancel", (_req, res) => {
    auth.cancel();
    res.json(auth.status());
  });
  app.post(
    "/api/drive/disconnect",
    wrap(async (_req, res) => {
      await auth.disconnect();
      res.json(auth.status());
    }),
  );
  app.get(
    "/api/drive/list",
    wrap(async (req, res) => {
      needConnection(auth);
      res.json(await drive.list(String(req.query.folder ?? "app"), req.query.pageToken ? String(req.query.pageToken) : undefined));
    }),
  );
  app.post(
    "/api/drive/folder",
    wrap(async (req, res) => {
      needConnection(auth);
      res.status(201).json(await drive.createFolder(String(req.body?.parent ?? "app"), String(req.body?.name ?? "")));
    }),
  );
  app.get(
    "/api/drive/projects",
    wrap(async (_req, res) => {
      needConnection(auth);
      res.json(await drive.projects());
    }),
  );
  app.get(
    "/api/drive/inspect",
    wrap(async (req, res) => {
      needConnection(auth);
      const id = String(req.query.folder ?? "");
      if (!id || id === "app") throw new DriveError("escolha a pasta do projeto", 400);
      res.json(await inspectFolder(drive, id, svc.importDir));
    }),
  );
  app.post(
    "/api/drive/import",
    wrap(async (req, res) => {
      needConnection(auth);
      const b = (req.body ?? {}) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
      const body: ImportRequest = { folderId: str(b.folderId), dest: str(b.dest), project: str(b.project), zip: str(b.zip) };
      if (!body.folderId && !body.zip) throw new DriveError("escolha o projeto no Drive", 400);
      if (body.dest && !path.isAbsolute(body.dest)) throw new DriveError("use o caminho completo da pasta de destino", 400);
      const meta = await drive.getFile((body.zip ?? body.folderId)!);
      const job = ctx.jobs.add("drive", meta.name, ({ progress, signal }) => importFromDrive(drive, body, { progress, signal, importDir: svc.importDir }));
      res.status(202).json(job);
    }),
  );

  // Google Picker
  app.post(
    "/api/drive/picker",
    wrap(async (req, res) => {
      needConnection(auth);
      if (!auth.picker()) throw new DriveError("Para escolher outras pastas e arquivos do Drive, informe a chave de API do Google Picker e o número do projeto em ⚙ Configurações → Google Drive.", 400);
      const session = pickers.create(req.body?.mode === "folder" ? "folder" : "import");
      res.json({ session, url: `/drive-picker?session=${session}` });
    }),
  );
  app.get(
    "/api/drive/picker/:session/config",
    wrap(async (req, res) => {
      const s = pickers.get(String(req.params.session));
      if (!s || s.state.state !== "waiting") throw new DriveError("esta janela de escolha expirou; tente de novo", 404);
      const cfg = auth.picker();
      if (!cfg) throw new DriveError("o Google Picker não está configurado", 400);
      // Short-lived access token, only for this local page.
      res.setHeader("cache-control", "no-store");
      res.json({ mode: s.mode, token: await auth.accessToken(), apiKey: cfg.apiKey, appId: cfg.appId });
    }),
  );
  app.get("/api/drive/picker/:session", (req, res) => {
    const s = pickers.get(String(req.params.session));
    if (!s) res.status(404).json({ error: "esta janela de escolha expirou" });
    else res.json(s.state);
  });
  app.post("/api/drive/picker/:session", (req, res) => {
    const raw = req.body?.docs;
    const docs = Array.isArray(raw) ? raw.map(pickDoc).filter((d): d is DrivePickedDoc => !!d) : null;
    res.json({ ok: pickers.finish(String(req.params.session), docs?.length ? docs : null) });
  });
  app.get("/drive-picker", (_req, res) => {
    res.setHeader("cache-control", "no-store");
    res.type("html").send(pickerPage());
  });
}

/** Checks the connection before an export to Drive starts (throws the message to show). */
export function assertDriveReady(svc: DriveService, folderRef: unknown): string {
  needConnection(svc.auth);
  return String(folderRef ?? "").trim() || "app";
}

// ------------------------------------------------------------------ standalone (desktop start screen)

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dist", "web");

/**
 * A small local server with only the Drive routes and the jobs, for the
 * desktop app's start screen (no project open yet): it serves drive.html.
 */
export async function startDriveServer(o: { settings: UserSettings; fetch: GoogleFetch; openExternal?: (url: string) => void } & DriveTuning): Promise<{ url: string; close: () => Promise<void> }> {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  if (existsSync(WEB_DIR)) app.use(express.static(WEB_DIR));
  const jobs = new JobQueue(1);
  const svc = createDriveService(o);
  registerDriveRoutes(app, svc, { jobs });
  app.get("/api/jobs/:id", (req, res) => {
    const j = jobs.get(String(req.params.id));
    if (j) res.json(j);
    else res.status(404).json({ error: "job não encontrado" });
  });
  app.post("/api/jobs/:id/cancel", (req, res) => {
    res.json({ ok: jobs.cancel(String(req.params.id)) });
  });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      svc.auth.cancel();
      for (const j of jobs.list()) jobs.cancel(j.id);
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
