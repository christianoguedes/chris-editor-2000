/**
 * Google sign-in for Google Drive: OAuth 2.0 for installed apps.
 *
 * - The consent page opens in the system browser; Google redirects to a
 *   temporary listener on http://127.0.0.1:<random port>/callback (loopback
 *   redirect), with PKCE (S256) and a random `state`.
 * - The code is exchanged at the token endpoint; only the REFRESH token (and
 *   the account's email) is kept, in the settings' SecretStore. Access tokens
 *   live in memory and are refreshed when they expire.
 * - `invalid_grant` on refresh (revoked, or the 7-day expiry of apps in
 *   Google's "testing" mode) forgets the token: the UI shows "disconnected".
 *
 * The OAuth client (a "Desktop app" client of Google Cloud) comes from, in
 * order: Configurações (ID in settings.json, secret in the SecretStore), the
 * GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET environment variables, or
 * dist/google-oauth.json written at build time (scripts/google-oauth-config.mjs).
 * The Google Picker (choosing other folders/files of the user's Drive) also
 * needs an API key and the Cloud project number (app id), from the same places
 * (GOOGLE_PICKER_API_KEY, GOOGLE_CLOUD_PROJECT_NUMBER).
 */
import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DriveStatus } from "./drive-types.js";
import type { netFetch } from "./net.js";
import type { UserSettings } from "./settings.js";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
/**
 * Only files the app created or the user picked (Google Picker): a
 * "non-sensitive" scope, so the app can be published to Production without
 * Google's security assessment, and refresh tokens do not expire after 7 days.
 */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const GOOGLE_SCOPES = [DRIVE_SCOPE, "openid", "email"];

export type GoogleFetch = typeof netFetch;

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
  source: "settings" | "env" | "build";
}

/** What the Google Picker needs besides the access token. */
export interface PickerConfig {
  apiKey: string;
  appId: string;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** dist/google-oauth.json: next to dist/server when built, or under dist/ when running from src/. */
export const BUILD_CONFIG_FILES = [path.resolve(HERE, "..", "google-oauth.json"), path.resolve(HERE, "..", "..", "dist", "google-oauth.json")];

export const NOT_CONFIGURED = "O Google Drive não está configurado: informe o ID e o segredo do cliente OAuth em ⚙ Configurações → Google Drive.";
export const NOT_CONNECTED = "Conecte sua conta do Google em ⚙ Configurações → Google Drive.";
export const EXPIRED = "A conexão com o Google expirou ou foi revogada. Conecte de novo em ⚙ Configurações → Google Drive.";

/** Not signed in (or the sign-in expired): the routes answer 401. */
export class DriveAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DriveAuthError";
  }
}

const b64url = (b: Buffer) => b.toString("base64url");

interface BuildConfig {
  clientId?: string;
  clientSecret?: string;
  pickerApiKey?: string;
  appId?: string;
}

function readBuildConfig(files: string[]): BuildConfig {
  for (const f of files) {
    if (!existsSync(f)) continue;
    try {
      const j = JSON.parse(readFileSync(f, "utf8")) as Record<string, unknown>;
      const out: BuildConfig = {};
      for (const k of ["clientId", "clientSecret", "pickerApiKey", "appId"] as const) if (typeof j[k] === "string" && j[k]) out[k] = j[k] as string;
      return out;
    } catch {
      /* broken file: ignore */
    }
  }
  return {};
}

const page = (title: string, text: string) =>
  `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>${title}</title>` +
  `<body style="font:16px system-ui,sans-serif;background:#16181c;color:#e6e8eb;display:grid;place-items:center;height:100vh;margin:0">` +
  `<main style="max-width:480px"><h1 style="font-size:22px">${title}</h1><p>${text}</p></main></body></html>`;

interface Pending {
  server: Server;
  state: string;
  verifier: string;
  redirectUri: string;
  client: OAuthClient;
  timer: NodeJS.Timeout;
}

export interface GoogleAuthOptions {
  settings: UserSettings;
  fetch: GoogleFetch;
  /** Opens the consent page in the user's browser (desktop app). */
  openExternal?: (url: string) => void;
  /** Build-time client files (tests: []). */
  buildConfigFiles?: string[];
  /** How long the consent page may take (default 10 minutes). */
  timeoutMs?: number;
}

/** Emits "change" when the connection state changes. */
export class GoogleAuth extends EventEmitter {
  private pending: Pending | null = null;
  private lastError: string | undefined;
  private access: { token: string; expires: number } | null = null;
  private refreshing: Promise<string> | null = null;

  constructor(private readonly o: GoogleAuthOptions) {
    super();
  }

  /** The OAuth client to use, or null when none is configured. */
  client(): OAuthClient | null {
    const id = this.o.settings.value.googleClientId?.trim();
    const secret = this.o.settings.googleSecrets.clientSecret;
    if (id) return { clientId: id, clientSecret: secret ?? "", source: "settings" };
    const envId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
    if (envId) return { clientId: envId, clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() ?? "", source: "env" };
    const built = readBuildConfig(this.o.buildConfigFiles ?? BUILD_CONFIG_FILES);
    return built.clientId ? { clientId: built.clientId, clientSecret: built.clientSecret ?? "", source: "build" } : null;
  }

  /** API key and app id of the Google Picker (each from Configurações, the environment or the build), or null. */
  picker(): PickerConfig | null {
    const built = readBuildConfig(this.o.buildConfigFiles ?? BUILD_CONFIG_FILES);
    const apiKey = this.o.settings.googleSecrets.pickerApiKey || process.env.GOOGLE_PICKER_API_KEY?.trim() || built.pickerApiKey;
    const appId = this.o.settings.value.googleAppId || process.env.GOOGLE_CLOUD_PROJECT_NUMBER?.trim() || built.appId;
    return apiKey && appId ? { apiKey, appId } : null;
  }

  get connected(): boolean {
    return !!this.o.settings.googleSecrets.refreshToken;
  }

  status(): DriveStatus {
    const c = this.client();
    const g = this.o.settings.googleSecrets;
    return {
      configured: !!c,
      connected: !!g.refreshToken,
      email: g.refreshToken ? g.email : undefined,
      source: c?.source,
      clientId: this.o.settings.value.googleClientId,
      clientSecretHint: g.clientSecret ? `…${g.clientSecret.slice(-4)}` : undefined,
      picker: !!this.picker(),
      appId: this.o.settings.value.googleAppId,
      pickerApiKeyHint: g.pickerApiKey ? `…${g.pickerApiKey.slice(-4)}` : undefined,
      pending: !!this.pending,
      error: this.lastError,
    };
  }

  private changed(): void {
    this.emit("change", this.status());
  }

  /** Saves the client typed in Configurações (`null`/"" clears a field). */
  async setClient(o: { clientId?: string | null; clientSecret?: string | null; pickerApiKey?: string | null; appId?: string | null }): Promise<void> {
    const before = this.client();
    if (o.clientId !== undefined || o.appId !== undefined) {
      await this.o.settings.update({
        ...(o.clientId !== undefined ? { googleClientId: o.clientId?.trim() ?? "" } : {}),
        ...(o.appId !== undefined ? { googleAppId: o.appId?.trim() ?? "" } : {}),
      });
    }
    if (o.clientSecret !== undefined || o.pickerApiKey !== undefined) {
      await this.o.settings.setGoogleSecrets({
        ...(o.clientSecret !== undefined ? { clientSecret: o.clientSecret?.trim() || null } : {}),
        ...(o.pickerApiKey !== undefined ? { pickerApiKey: o.pickerApiKey?.trim() || null } : {}),
      });
    }
    const after = this.client();
    // A token belongs to the client that issued it.
    if (before?.clientId !== after?.clientId && this.connected) {
      await this.o.settings.setGoogleSecrets({ refreshToken: null, email: null });
      this.access = null;
    }
    this.changed();
  }

  /** Starts the sign-in: returns the consent page URL (also opened with `openExternal` when there is one). */
  async start(): Promise<{ url: string; opened: boolean }> {
    const client = this.client();
    if (!client) throw new Error(NOT_CONFIGURED);
    this.cancel();
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash("sha256").update(verifier).digest());
    const state = b64url(randomBytes(16));
    const server = createServer((req, res) => void this.callback(req.url ?? "/", res));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const port = (server.address() as { port: number }).port;
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const timer = setTimeout(() => {
      if (this.pending?.state !== state) return;
      this.lastError = "O tempo para entrar com o Google acabou. Tente de novo.";
      this.cancel();
    }, this.o.timeoutMs ?? 10 * 60_000);
    timer.unref?.();
    this.pending = { server, state, verifier, redirectUri, client, timer };
    this.lastError = undefined;
    const url =
      `${GOOGLE_AUTH_URL}?` +
      new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: GOOGLE_SCOPES.join(" "),
        access_type: "offline",
        // Always ask, so Google sends a refresh token every time.
        prompt: "consent",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
      }).toString();
    this.changed();
    let opened = false;
    if (this.o.openExternal) {
      try {
        this.o.openExternal(url);
        opened = true;
      } catch {
        /* the UI shows the link */
      }
    }
    return { url, opened };
  }

  /** Stops waiting for the consent page. */
  cancel(): void {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    clearTimeout(p.timer);
    p.server.close();
    p.server.closeAllConnections?.();
    this.changed();
  }

  private async callback(url: string, res: import("node:http").ServerResponse): Promise<void> {
    const send = (status: number, title: string, text: string) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", connection: "close" });
      res.end(page(title, text));
    };
    const u = new URL(url, "http://127.0.0.1");
    const p = this.pending;
    if (u.pathname !== "/callback" || !p) return send(404, "Página não encontrada", "Volte ao chris-editor-2000.");
    if (u.searchParams.get("state") !== p.state) return send(400, "Pedido inválido", "Este link de login não é o que o chris-editor-2000 abriu. Tente conectar de novo.");
    const err = u.searchParams.get("error");
    if (err) {
      this.lastError = err === "access_denied" ? "Você não autorizou o acesso ao Google Drive." : `O Google recusou o login (${err}).`;
      send(200, "Login cancelado", "O chris-editor-2000 não recebeu acesso ao Google Drive. Pode fechar esta aba.");
      this.cancel();
      return;
    }
    const code = u.searchParams.get("code");
    if (!code) return send(400, "Pedido inválido", "Faltou o código de autorização.");
    try {
      await this.exchange(p, code);
      this.lastError = undefined;
      send(200, "Pronto!", "O chris-editor-2000 está conectado ao seu Google Drive. Pode fechar esta aba e voltar ao app.");
    } catch (e) {
      this.lastError = (e as Error).message;
      send(500, "Não deu certo", `${(e as Error).message} Volte ao app e tente de novo.`);
    }
    this.cancel();
  }

  private async tokenCall(body: Record<string, string>): Promise<{ status: number; json: Record<string, unknown> }> {
    const res = await this.o.fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(body).toString(),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  }

  private async exchange(p: Pending, code: string): Promise<void> {
    const { status, json } = await this.tokenCall({
      code,
      client_id: p.client.clientId,
      client_secret: p.client.clientSecret,
      redirect_uri: p.redirectUri,
      grant_type: "authorization_code",
      code_verifier: p.verifier,
    });
    if (status !== 200 || typeof json.access_token !== "string") {
      const what = String(json.error_description ?? json.error ?? `HTTP ${status}`);
      if (json.error === "invalid_client") throw new Error("O ID ou o segredo do cliente OAuth estão errados (confira em Configurações → Google Drive).");
      throw new Error(`O Google recusou o login: ${what}.`);
    }
    const scope = String(json.scope ?? "");
    if (scope && !scope.split(" ").includes(DRIVE_SCOPE)) throw new Error("O acesso ao Google Drive não foi autorizado: marque a permissão do Drive na tela do Google.");
    if (typeof json.refresh_token !== "string") throw new Error("O Google não devolveu um token de atualização.");
    const access = json.access_token;
    this.access = { token: access, expires: Date.now() + Number(json.expires_in ?? 3600) * 1000 };
    let email: string | null = null;
    try {
      const r = await this.o.fetch(GOOGLE_USERINFO_URL, { headers: { authorization: `Bearer ${access}`, accept: "application/json" } });
      if (r.ok) email = String(((await r.json()) as { email?: string }).email ?? "") || null;
    } catch {
      /* the email is only shown */
    }
    await this.o.settings.setGoogleSecrets({ refreshToken: json.refresh_token, email });
  }

  /** A valid access token (refreshed when it expires or `force`). */
  async accessToken(force = false): Promise<string> {
    if (!force && this.access && this.access.expires - 60_000 > Date.now()) return this.access.token;
    this.refreshing ??= this.refresh().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async refresh(): Promise<string> {
    const refreshToken = this.o.settings.googleSecrets.refreshToken;
    const client = this.client();
    if (!client) throw new DriveAuthError(NOT_CONFIGURED);
    if (!refreshToken) throw new DriveAuthError(this.lastError ?? NOT_CONNECTED);
    const { status, json } = await this.tokenCall({
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });
    if (status === 200 && typeof json.access_token === "string") {
      this.access = { token: json.access_token, expires: Date.now() + Number(json.expires_in ?? 3600) * 1000 };
      return json.access_token;
    }
    if (json.error === "invalid_grant" || json.error === "unauthorized_client" || json.error === "invalid_client") {
      // Revoked, expired (7 days in "testing" mode) or issued by another client.
      this.access = null;
      this.lastError = EXPIRED;
      await this.o.settings.setGoogleSecrets({ refreshToken: null, email: null });
      this.changed();
      throw new DriveAuthError(EXPIRED);
    }
    throw new Error(`Não consegui renovar o acesso ao Google (${String(json.error_description ?? json.error ?? `HTTP ${status}`)}).`);
  }

  /** Revokes the token at Google (best effort) and forgets it. */
  async disconnect(): Promise<void> {
    this.cancel();
    const token = this.o.settings.googleSecrets.refreshToken;
    if (token) {
      try {
        await this.o.fetch(GOOGLE_REVOKE_URL, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token }).toString(),
        });
      } catch {
        /* offline: forget it anyway */
      }
    }
    this.access = null;
    this.lastError = undefined;
    await this.o.settings.setGoogleSecrets({ refreshToken: null, email: null });
    this.changed();
  }
}
