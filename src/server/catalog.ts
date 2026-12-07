/**
 * Public catalogs of background music, searched on demand. Nothing is
 * downloaded until the user asks: the preview streams through the local
 * server, and "Baixar" saves one file into the recursos folder.
 *
 * - Kevin MacLeod / incompetech.com: ~1,400 tracks made for videos, CC BY 4.0.
 *   The whole index (pieces.json, ~900 KB) is fetched once and cached on disk.
 * - Openverse (api.openverse.org): Creative Commons music from Jamendo and
 *   others, searched on the API (anonymous, rate limited; answers are cached).
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CatalogQuery, CatalogResult, CatalogTrack } from "./types.js";
import { netFetch } from "./net.js";

const INCOMPETECH = "https://incompetech.com/music/royalty-free/";
const OPENVERSE = "https://api.openverse.org/v1/audio/";
const PAGE_SIZE = 30;
const INDEX_MAX_AGE = 7 * 24 * 3600 * 1000;

export class CatalogError extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

// ------------------------------------------------------------------ labels

const GENRES: Record<string, string> = {
  "2": "Africana", "3": "Blues", "4": "Clássica", "5": "Contemporânea", "6": "Disco", "7": "Eletrônica", "8": "Funk",
  "9": "Festas de fim de ano", "10": "Terror", "11": "Jazz", "12": "Latina", "13": "Moderna", "14": "Musical", "15": "Polca",
  "16": "Pop", "18": "Reggae", "19": "Rock", "20": "Cinema mudo", "21": "Ska", "22": "Trilha sonora", "23": "Vinhetas curtas",
  "24": "Outros", "25": "Mundo", "26": "Urbana",
};

const MOODS: Record<string, string> = {
  Uplifting: "Inspiradora", Bright: "Alegre", Bouncy: "Animada", Calming: "Calma", Relaxed: "Relaxante", Grooving: "Dançante",
  Driving: "Enérgica", Epic: "Épica", Action: "Ação", Intense: "Intensa", Humorous: "Engraçada", Mysterious: "Misteriosa",
  Mystical: "Mística", Somber: "Melancólica", Dark: "Sombria", Suspenseful: "Suspense", Eerie: "Assombrada",
  Unnerving: "Inquietante", Aggressive: "Agressiva",
};

/** Openverse has no fixed genre list: these are common Jamendo genres for background music. */
const OV_GENRES: Record<string, string> = {
  corporate: "Corporativa", ambient: "Ambiente", cinematic: "Cinematográfica", acoustic: "Acústica", pop: "Pop", rock: "Rock",
  electronic: "Eletrônica", lounge: "Lounge", hiphop: "Hip hop", jazz: "Jazz", classical: "Clássica", piano: "Piano",
  folk: "Folk", world: "Mundo", latin: "Latina",
};
const OV_MOODS: Record<string, string> = {
  happy: "Alegre", uplifting: "Inspiradora", calm: "Calma", relaxing: "Relaxante", energetic: "Enérgica", epic: "Épica",
  romantic: "Romântica", sad: "Melancólica", dark: "Sombria", funny: "Engraçada", motivational: "Motivacional", inspiring: "Inspiradora (inspiring)",
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// ------------------------------------------------------------------ incompetech

interface Piece {
  title: string;
  filename: string;
  length: string;
  instruments: string | null;
  genre: string | null;
  bpm: string | null;
  description: string | null;
  feel: string | null;
  uploaded: string | null;
  filmmusicURL: string | null;
}

function seconds(hms: string): number {
  return hms.split(":").reduce((acc, x) => acc * 60 + Number(x || 0), 0);
}

export function incompetechCredit(title: string): string {
  return `"${title}" Kevin MacLeod (incompetech.com)\nLicensed under Creative Commons: By Attribution 4.0 License\nhttp://creativecommons.org/licenses/by/4.0/`;
}

function pieceTrack(p: Piece): CatalogTrack {
  const moods = (p.feel ?? "").split(",").map((m) => m.trim()).filter(Boolean);
  return {
    id: `incompetech:${p.filename}`,
    provider: "incompetech",
    title: p.title,
    artist: "Kevin MacLeod",
    duration: seconds(p.length),
    genres: p.genre && GENRES[p.genre] ? [GENRES[p.genre]] : [],
    moods: moods.map((m) => MOODS[m] ?? m),
    bpm: p.bpm ? Number(p.bpm) || undefined : undefined,
    description: p.description ?? undefined,
    instruments: p.instruments ?? undefined,
    license: "CC BY 4.0",
    licenseUrl: "http://creativecommons.org/licenses/by/4.0/",
    commercial: true,
    credit: incompetechCredit(p.title),
    source: p.filmmusicURL ?? `${INCOMPETECH}music.html`,
  };
}

// ------------------------------------------------------------------ openverse

interface OvResult {
  id: string;
  title: string | null;
  url: string;
  creator: string | null;
  license: string;
  license_version: string | null;
  license_url: string | null;
  attribution: string | null;
  foreign_landing_url: string | null;
  genres: string[] | null;
  tags: { name: string }[] | null;
  duration: number | null;
  filetype: string | null;
}

function ovLicense(code: string, version: string | null): string {
  if (code === "cc0") return "CC0 (domínio público)";
  if (code === "pdm") return "Domínio público";
  return `CC ${code.toUpperCase()}${version ? ` ${version}` : ""}`;
}

function ovTrack(r: OvResult): CatalogTrack {
  const tags = (r.tags ?? []).map((t) => t.name).filter((t) => !t.startsWith("speed_"));
  return {
    id: `openverse:${r.id}`,
    provider: "openverse",
    title: r.title ?? "(sem título)",
    artist: r.creator ?? "",
    duration: (r.duration ?? 0) / 1000,
    genres: r.genres ?? [],
    moods: tags.slice(0, 8),
    license: ovLicense(r.license, r.license_version),
    licenseUrl: r.license_url ?? "",
    commercial: !r.license.includes("nc"),
    credit: r.attribution ?? `"${r.title}" by ${r.creator} (${ovLicense(r.license, r.license_version)})`,
    source: r.foreign_landing_url ?? "",
  };
}

// ------------------------------------------------------------------ catalog

interface Audio {
  url: string;
  ext: string;
}

export class MusicCatalog {
  private pieces: Piece[] | null = null;
  private loading: Promise<Piece[]> | null = null;
  private ovCache = new Map<string, { at: number; data: { result_count: number; page_count: number; results: OvResult[] } }>();
  /** Openverse tracks seen in searches: id → track + audio URL. */
  private ovSeen = new Map<string, { track: CatalogTrack; audio: Audio }>();

  constructor(
    /** Folder for the cached index. */
    private readonly cacheDir: string,
    private readonly fetchFn: typeof netFetch = netFetch,
  ) {}

  private async loadPieces(): Promise<Piece[]> {
    if (this.pieces) return this.pieces;
    this.loading ??= (async () => {
      const file = path.join(this.cacheDir, "incompetech.json");
      const st = existsSync(file) ? await stat(file) : null;
      if (st && Date.now() - st.mtimeMs < INDEX_MAX_AGE) return JSON.parse(await readFile(file, "utf8")) as Piece[];
      try {
        const r = await this.fetchFn(`${INCOMPETECH}pieces.json`, { signal: AbortSignal.timeout(30_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const text = await r.text();
        const data = JSON.parse(text) as Piece[];
        await mkdir(this.cacheDir, { recursive: true });
        await writeFile(file, text, "utf8");
        return data;
      } catch (e) {
        if (st) return JSON.parse(await readFile(file, "utf8")) as Piece[]; // offline: use the old copy
        throw new CatalogError(`Não foi possível baixar o catálogo do incompetech.com (${(e as Error).message}). Confira a internet.`);
      }
    })().finally(() => (this.loading = null));
    this.pieces = await this.loading;
    return this.pieces;
  }

  async search(q: CatalogQuery): Promise<CatalogResult> {
    return q.provider === "openverse" ? this.searchOpenverse(q) : this.searchIncompetech(q);
  }

  private async searchIncompetech(q: CatalogQuery): Promise<CatalogResult> {
    const pieces = await this.loadPieces();
    const terms = norm(q.q ?? "").split(/\s+/).filter(Boolean);
    const lenOk = (d: number) => !q.length || (q.length === "short" ? d < 60 : q.length === "medium" ? d >= 60 && d <= 180 : d > 180);
    const scored: { p: Piece; t: CatalogTrack; score: number }[] = [];
    for (const p of pieces) {
      const t = pieceTrack(p);
      if (q.genre && p.genre !== q.genre) continue;
      if (q.mood && !(p.feel ?? "").split(",").some((m) => m.trim() === q.mood)) continue;
      if (!lenOk(t.duration)) continue;
      let score = 0;
      if (terms.length) {
        const fields: [string, number][] = [
          [norm(p.title), 6],
          [norm(`${p.feel ?? ""} ${t.moods.join(" ")}`), 3],
          [norm(`${t.genres.join(" ")} ${p.genre ? "" : ""}`), 3],
          [norm(p.instruments ?? ""), 2],
          [norm(p.description ?? ""), 1],
        ];
        let all = true;
        for (const term of terms) {
          const s = fields.reduce((acc, [f, w]) => acc + (f.includes(term) ? w : 0), 0);
          if (!s) all = false;
          score += s;
        }
        if (!all) continue;
      }
      scored.push({ p, t, score });
    }
    const newest = (x: Piece) => x.uploaded ?? "";
    switch (q.sort ?? (terms.length ? "relevance" : "newest")) {
      case "relevance":
        scored.sort((a, b) => b.score - a.score || newest(b.p).localeCompare(newest(a.p)));
        break;
      case "newest":
        scored.sort((a, b) => newest(b.p).localeCompare(newest(a.p)));
        break;
      case "title":
        scored.sort((a, b) => a.t.title.localeCompare(b.t.title, "pt-BR"));
        break;
      case "duration":
        scored.sort((a, b) => a.t.duration - b.t.duration);
        break;
    }
    const page = Math.max(1, q.page ?? 1);
    const genreCount = new Map<string, number>();
    const moodCount = new Map<string, number>();
    for (const p of pieces) {
      if (p.genre) genreCount.set(p.genre, (genreCount.get(p.genre) ?? 0) + 1);
      for (const m of (p.feel ?? "").split(",").map((x) => x.trim()).filter((m) => MOODS[m])) moodCount.set(m, (moodCount.get(m) ?? 0) + 1);
    }
    return {
      provider: "incompetech",
      total: scored.length,
      page,
      pages: Math.max(1, Math.ceil(scored.length / PAGE_SIZE)),
      tracks: scored.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((x) => x.t),
      genres: Object.entries(GENRES)
        .filter(([id]) => genreCount.has(id))
        .map(([id, label]) => ({ id, label, count: genreCount.get(id) }))
        .sort((a, b) => a.label.localeCompare(b.label, "pt-BR")),
      moods: Object.entries(MOODS).map(([id, label]) => ({ id, label, count: moodCount.get(id) ?? 0 })),
    };
  }

  private async searchOpenverse(q: CatalogQuery): Promise<CatalogResult> {
    const page = Math.max(1, q.page ?? 1);
    const words = [q.q?.trim(), q.genre, q.mood].filter(Boolean).join(" ");
    const params = new URLSearchParams({ category: "music", page: String(page), page_size: "20", mature: "false" });
    if (words) params.set("q", words);
    if (q.commercial) params.set("license_type", "commercial");
    const url = `${OPENVERSE}?${params}`;
    let data = this.ovCache.get(url);
    if (!data || Date.now() - data.at > 3600_000) {
      let r: Response;
      try {
        r = await this.fetchFn(url, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } });
      } catch (e) {
        throw new CatalogError(`Sem conexão com o Openverse (${(e as Error).message}).`);
      }
      const body = (await r.json().catch(() => ({}))) as { detail?: string; result_count?: number; page_count?: number; results?: OvResult[] };
      if (r.status === 429) {
        const wait = /(\d+) seconds/.exec(body.detail ?? "")?.[1];
        throw new CatalogError(`O Openverse limita as buscas sem cadastro. Tente de novo ${wait ? `em ${wait} s` : "daqui a pouco"}.`, 429);
      }
      if (!r.ok) throw new CatalogError(`Openverse respondeu ${r.status}: ${body.detail ?? ""}`);
      data = { at: Date.now(), data: { result_count: body.result_count ?? 0, page_count: body.page_count ?? 0, results: body.results ?? [] } };
      this.ovCache.set(url, data);
    }
    const lenOk = (d: number) => !q.length || (q.length === "short" ? d < 60 : q.length === "medium" ? d >= 60 && d <= 180 : d > 180);
    const tracks: CatalogTrack[] = [];
    for (const r of data.data.results) {
      if (!r.url) continue;
      const t = ovTrack(r);
      this.ovSeen.set(t.id, { track: t, audio: { url: r.url, ext: ext(r.filetype, r.url) } });
      if (lenOk(t.duration)) tracks.push(t);
    }
    return {
      provider: "openverse",
      total: data.data.result_count,
      page,
      pages: Math.max(1, data.data.page_count),
      tracks,
      genres: Object.entries(OV_GENRES).map(([id, label]) => ({ id, label })),
      moods: Object.entries(OV_MOODS).map(([id, label]) => ({ id, label })),
    };
  }

  /** The track and where its audio is. */
  async get(id: string): Promise<{ track: CatalogTrack; audio: Audio }> {
    const [provider, key] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
    if (provider === "incompetech") {
      const p = (await this.loadPieces()).find((x) => x.filename === key);
      if (!p) throw new CatalogError("música não encontrada no catálogo", 404);
      return { track: pieceTrack(p), audio: { url: `${INCOMPETECH}mp3-royaltyfree/${encodeURIComponent(p.filename)}`, ext: "mp3" } };
    }
    if (provider === "openverse") {
      const seen = this.ovSeen.get(id);
      if (seen) return seen;
      if (!/^[0-9a-f-]{36}$/.test(key)) throw new CatalogError("id inválido", 400);
      const r = await this.fetchFn(`${OPENVERSE}${key}/`, { signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new CatalogError(`Openverse respondeu ${r.status}`, r.status === 404 ? 404 : 502);
      const o = (await r.json()) as OvResult;
      const v = { track: ovTrack(o), audio: { url: o.url, ext: ext(o.filetype, o.url) } };
      this.ovSeen.set(id, v);
      return v;
    }
    throw new CatalogError("catálogo desconhecido", 400);
  }

  /** Streams the remote audio (forwarding Range, so the player can seek). */
  async open(id: string, range?: string): Promise<Response> {
    const { audio } = await this.get(id);
    const r = await this.fetchFn(audio.url, { headers: range ? { range } : {} });
    if (!r.ok) throw new CatalogError(`o servidor da música respondeu ${r.status}`);
    return r;
  }
}

function ext(filetype: string | null, url: string): string {
  const f = (filetype ?? "").toLowerCase();
  if (f.startsWith("mp3")) return "mp3";
  if (["ogg", "oga", "wav", "flac", "m4a", "aac"].includes(f)) return f === "oga" ? "ogg" : f;
  const m = /\.(mp3|ogg|wav|flac|m4a|aac)(\?|$)/i.exec(url);
  return m ? m[1].toLowerCase() : "mp3";
}
