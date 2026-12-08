/**
 * A fake Google (OAuth token endpoint, userinfo, revoke and the parts of the
 * Drive API v3 the editor uses), in memory. Tests pass `fake.fetch` as
 * `googleFetch`: nothing ever reaches the real Google.
 */
import { createHash } from "node:crypto";

export interface FakeFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  data?: Buffer;
  modifiedTime: string;
  /** Visible to the app (created by it or picked): drive.file. */
  visible: boolean;
}

type Init = { method?: string; headers?: Record<string, string>; body?: Uint8Array | string; signal?: AbortSignal };

const FOLDER = "application/vnd.google-apps.folder";

export class FakeGoogle {
  files = new Map<string, FakeFile>();
  clientId = "cliente-teste.apps.googleusercontent.com";
  clientSecret = "segredo-teste";
  email = "pessoa@example.com";
  /** code → PKCE challenge and redirect URI (registered by `authorize`). */
  private codes = new Map<string, { challenge: string; redirect: string }>();
  refreshTokens = new Set<string>();
  accessTokens = new Set<string>();
  revoked: string[] = [];
  /** Every request: method + url. */
  log: { method: string; url: string; headers: Record<string, string> }[] = [];
  /** Upload sessions: id → state. */
  uploads = new Map<string, { name: string; parents: string[]; mime: string; size: number; data: Buffer; got: number }>();
  /** Fail the next N chunk PUTs with 503 (after the first chunk). */
  failChunks = 0;
  /** Answer the next Drive call with 401 (expired access token). */
  expireNext = false;
  private seq = 0;
  private chunkPuts = 0;

  constructor() {
    this.files.set("root-id", { id: "root-id", name: "Meu Drive", mimeType: FOLDER, parents: [], modifiedTime: new Date().toISOString(), visible: true });
  }

  newId(prefix = "f"): string {
    return `${prefix}${++this.seq}`;
  }

  add(f: Partial<FakeFile> & { name: string }): FakeFile {
    const file: FakeFile = {
      id: f.id ?? this.newId(),
      name: f.name,
      mimeType: f.mimeType ?? (f.data ? "application/octet-stream" : FOLDER),
      parents: f.parents ?? ["root-id"],
      data: f.data,
      modifiedTime: new Date().toISOString(),
      visible: f.visible ?? true,
    };
    this.files.set(file.id, file);
    return file;
  }

  childrenOf(id: string): FakeFile[] {
    return [...this.files.values()].filter((f) => f.parents.includes(id));
  }

  /** What the consent page does: Google calls the redirect URI with a code. Returns the callback URL. */
  authorize(authUrl: string, o: { state?: string; error?: string } = {}): string {
    const u = new URL(authUrl);
    const redirect = u.searchParams.get("redirect_uri")!;
    const code = `code-${++this.seq}`;
    this.codes.set(code, { challenge: u.searchParams.get("code_challenge")!, redirect });
    const cb = new URL(redirect);
    cb.searchParams.set("state", o.state ?? u.searchParams.get("state")!);
    if (o.error) cb.searchParams.set("error", o.error);
    else cb.searchParams.set("code", code);
    return cb.toString();
  }

  /** Simulates "Google revoked the token / the 7-day expiry". */
  revokeAll(): void {
    this.refreshTokens.clear();
    this.accessTokens.clear();
  }

  fetch = async (url: string, init: Init = {}): Promise<Response> => {
    const method = (init.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = v;
    this.log.push({ method, url, headers });
    const u = new URL(url);
    const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...extra } });
    const form = () => new URLSearchParams(typeof init.body === "string" ? init.body : Buffer.from(init.body ?? []).toString());

    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      const f = form();
      if (f.get("client_id") !== this.clientId || f.get("client_secret") !== this.clientSecret) return json(401, { error: "invalid_client" });
      if (f.get("grant_type") === "authorization_code") {
        const c = this.codes.get(f.get("code") ?? "");
        if (!c) return json(400, { error: "invalid_grant" });
        const challenge = createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url");
        if (challenge !== c.challenge || f.get("redirect_uri") !== c.redirect) return json(400, { error: "invalid_grant", error_description: "PKCE/redirect" });
        this.codes.delete(f.get("code")!);
        const rt = `refresh-${++this.seq}`;
        const at = `access-${++this.seq}`;
        this.refreshTokens.add(rt);
        this.accessTokens.add(at);
        return json(200, { access_token: at, refresh_token: rt, expires_in: 3599, scope: "https://www.googleapis.com/auth/drive.file openid https://www.googleapis.com/auth/userinfo.email", token_type: "Bearer" });
      }
      if (f.get("grant_type") === "refresh_token") {
        if (!this.refreshTokens.has(f.get("refresh_token") ?? "")) return json(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
        const at = `access-${++this.seq}`;
        this.accessTokens.add(at);
        return json(200, { access_token: at, expires_in: 3599, token_type: "Bearer" });
      }
      return json(400, { error: "unsupported_grant_type" });
    }
    if (url.startsWith("https://oauth2.googleapis.com/revoke")) {
      const t = form().get("token") ?? "";
      this.revoked.push(t);
      this.refreshTokens.delete(t);
      return new Response("", { status: 200 });
    }
    // Everything else needs an access token.
    const token = (headers.authorization ?? "").replace(/^Bearer /, "");
    const isSession = u.pathname.startsWith("/upload/drive/v3/files") && u.searchParams.has("upload_id");
    if (!isSession) {
      if (this.expireNext) {
        this.expireNext = false;
        this.accessTokens.delete(token);
      }
      if (!this.accessTokens.has(token)) return json(401, { error: { code: 401, message: "Invalid Credentials" } });
    }
    if (url.startsWith("https://www.googleapis.com/oauth2/v3/userinfo")) return json(200, { sub: "1", email: this.email, email_verified: true });

    const meta = (f: FakeFile) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      size: f.data ? String(f.data.length) : undefined,
      modifiedTime: f.modifiedTime,
      parents: f.parents,
    });
    const visible = (id: string) => {
      const f = this.files.get(id === "root" ? "root-id" : id);
      return f && f.visible ? f : undefined;
    };

    if (u.pathname === "/drive/v3/files" && method === "GET") {
      const qs = u.searchParams.get("q") ?? "";
      let list = [...this.files.values()].filter((f) => f.visible && f.id !== "root-id");
      const parent = /'([^']+)' in parents/.exec(qs)?.[1];
      if (parent) list = list.filter((f) => f.parents.includes(parent === "root" ? "root-id" : parent));
      const name = /name='([^']+)'/.exec(qs)?.[1];
      if (name) list = list.filter((f) => f.name === name);
      if (/mimeType='application\/vnd.google-apps.folder'/.test(qs)) list = list.filter((f) => f.mimeType === FOLDER);
      if (/\(mimeType='application\/json'/.test(qs)) list = list.filter((f) => /^application\/(json|zip|x-zip-compressed|octet-stream)$/.test(f.mimeType));
      return json(200, { files: list.map(meta) });
    }
    if (u.pathname === "/drive/v3/files" && method === "POST") {
      const body = JSON.parse(Buffer.from(init.body as Uint8Array).toString()) as { name: string; mimeType: string; parents: string[] };
      const parents = body.parents.map((p) => (p === "root" ? "root-id" : p));
      if (!parents.every((p) => visible(p))) return json(404, { error: { message: "File not found" } });
      return json(200, meta(this.add({ name: body.name, mimeType: body.mimeType, parents })));
    }
    const m = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (m && method === "GET") {
      const f = visible(decodeURIComponent(m[1]));
      if (!f) return json(404, { error: { message: "File not found", errors: [{ reason: "notFound" }] } });
      if (u.searchParams.get("alt") !== "media") return json(200, meta(f));
      if (!f.data) return json(403, { error: { message: "Only files with binary content can be downloaded", errors: [{ reason: "fileNotDownloadable" }] } });
      const range = /bytes=(\d+)-/.exec(headers.range ?? "");
      if (range) return new Response(new Uint8Array(f.data.subarray(Number(range[1]))), { status: 206 });
      return new Response(new Uint8Array(f.data), { status: 200 });
    }
    if (u.pathname === "/upload/drive/v3/files" && method === "POST" && u.searchParams.get("uploadType") === "resumable") {
      const body = JSON.parse(String(init.body)) as { name: string; parents: string[] };
      if (!body.parents.every((p) => visible(p))) return json(404, { error: { message: "File not found" } });
      const id = `up${++this.seq}`;
      const size = Number(headers["x-upload-content-length"]);
      this.uploads.set(id, { name: body.name, parents: body.parents, mime: headers["x-upload-content-type"] ?? "", size, data: Buffer.alloc(size), got: 0 });
      return new Response("", { status: 200, headers: { location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${id}` } });
    }
    if (isSession && method === "PUT") {
      const up = this.uploads.get(u.searchParams.get("upload_id")!);
      if (!up) return json(404, {});
      const cr = headers["content-range"] ?? "";
      const done = () => {
        const f = this.add({ name: up.name, parents: up.parents, mimeType: up.mime, data: up.data });
        return json(200, meta(f));
      };
      const range = () => (up.got ? { range: `bytes=0-${up.got - 1}` } : ({} as Record<string, string>));
      if (/^bytes \*\//.test(cr)) {
        if (up.got >= up.size && up.size > 0) return done();
        if (up.size === 0) return done();
        return new Response("", { status: 308, headers: range() });
      }
      const r = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(cr);
      if (!r) return json(400, { error: { message: "bad range" } });
      this.chunkPuts++;
      if (this.failChunks > 0 && this.chunkPuts > 1) {
        this.failChunks--;
        return json(503, { error: { message: "backend error" } });
      }
      const start = Number(r[1]);
      const data = Buffer.from(init.body as Uint8Array);
      if (start !== up.got) return new Response("", { status: 308, headers: range() });
      data.copy(up.data, start);
      up.got = start + data.length;
      if (up.got >= up.size) return done();
      return new Response("", { status: 308, headers: range() });
    }
    return json(404, { error: { message: `fake: não sei ${method} ${u.pathname}` } });
  };
}
