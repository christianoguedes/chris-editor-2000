/**
 * Google Drive: OAuth (PKCE, state, refresh token kept as a secret,
 * invalid_grant → disconnected), folder listing, resumable upload in chunks
 * with retries, export to Drive (folder and .zip), project import (folder with
 * project.json or .chris, .zip) and the Google Picker sessions. Everything runs
 * against a fake Google (test/fake-google.ts): never the real endpoints.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeSample } from "../examples/make-sample.js";
import { DriveClient } from "../src/server/google-drive.js";
import type { DriveImportResult, DriveListing, DriveProject, DriveStatus, DriveUploadResult } from "../src/server/drive-types.js";
import type { JobSummary } from "../src/server/types.js";
import { startServer, type RunningServer } from "../src/server/server.js";
import { UserSettings } from "../src/server/settings.js";
import { extractZip } from "../src/server/unzip.js";
import { zipDirectory } from "../src/server/zip.js";
import { FakeGoogle } from "./fake-google.js";
import { freshDir } from "./helpers.js";
import { t } from "../src/i18n/index.js";

delete process.env.GOOGLE_OAUTH_CLIENT_ID;
delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
delete process.env.GOOGLE_PICKER_API_KEY;
delete process.env.GOOGLE_CLOUD_PROJECT_NUMBER;

let dir: string;
let srv: RunningServer;
let fake: FakeGoogle;
let settingsDir: string;
let projectFile: string;

async function api<T>(method: string, url: string, body?: unknown): Promise<{ status: number; data: T }> {
  const r = await fetch(srv.url + url, { method, headers: body !== undefined ? { "content-type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: r.status, data: (await r.json().catch(() => ({}))) as T };
}

async function waitJob(id: string): Promise<JobSummary> {
  for (let i = 0; i < 600; i++) {
    const { data } = await api<JobSummary>("GET", `/api/jobs/${id}`);
    if (data.status === "done" || data.status === "error" || data.status === "canceled") return data;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("job não terminou");
}

async function connect(): Promise<void> {
  const { data } = await api<{ url: string }>("POST", "/api/drive/connect", {});
  const r = await fetch(fake.authorize(data.url));
  expect(r.status).toBe(200);
  expect(await r.text()).toContain(t("oauthPage.done"));
}

beforeAll(async () => {
  dir = await freshDir("google-drive");
  settingsDir = path.join(dir, "config");
  const projDir = path.join(dir, "projeto");
  await mkdir(projDir, { recursive: true });
  projectFile = await makeSample(projDir, { long: false });
  fake = new FakeGoogle();
  const settings = await new UserSettings(path.join(settingsDir, "settings.json")).load();
  srv = await startServer({
    projectFile,
    port: 0,
    log: false,
    settings,
    googleFetch: fake.fetch as never,
    drive: { chunkSize: 256 * 1024, backoffMs: 1, importDir: path.join(dir, "importados"), buildConfigFiles: [] },
  });
});

afterAll(async () => {
  await srv?.close();
});

describe("Google Drive", () => {
  it("is not configured until the OAuth client is saved (secret kept out of settings.json)", async () => {
    let { data } = await api<DriveStatus>("GET", "/api/drive/status");
    expect(data).toMatchObject({ configured: false, connected: false, picker: false });
    expect((await api<{ error: string }>("POST", "/api/drive/connect", {})).status).toBe(400);
    ({ data } = await api<DriveStatus>("PUT", "/api/drive/client", { clientId: fake.clientId, clientSecret: fake.clientSecret }));
    expect(data).toMatchObject({ configured: true, source: "settings", clientId: fake.clientId, clientSecretHint: "…este" });
    const json = await readFile(path.join(settingsDir, "settings.json"), "utf8");
    expect(json).toContain(fake.clientId);
    expect(json).not.toContain(fake.clientSecret);
    expect(await readFile(path.join(settingsDir, "google-drive"), "utf8")).toContain(fake.clientSecret);
  });

  it("signs in with PKCE and state; the refresh token is a secret", async () => {
    const { data } = await api<{ url: string; opened: boolean }>("POST", "/api/drive/connect", {});
    const u = new URL(data.url);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/drive.file openid email");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect((await api<DriveStatus>("GET", "/api/drive/status")).data.pending).toBe(true);
    // A callback with another state is refused and the sign-in keeps waiting.
    const bad = await fetch(fake.authorize(data.url, { state: "outro" }));
    expect(bad.status).toBe(400);
    expect((await api<DriveStatus>("GET", "/api/drive/status")).data).toMatchObject({ pending: true, connected: false });
    const ok = await fetch(fake.authorize(data.url));
    expect(await ok.text()).toContain(t("oauthPage.done"));
    const st = await api<DriveStatus>("GET", "/api/drive/status");
    expect(st.data).toMatchObject({ connected: true, email: fake.email, pending: false });
    const rt = [...fake.refreshTokens][0];
    expect(JSON.stringify(st.data)).not.toContain(rt);
    expect(JSON.stringify((await api("GET", "/api/settings")).data)).not.toContain(rt);
    expect(await readFile(path.join(settingsDir, "settings.json"), "utf8")).not.toContain(rt);
    expect(await readFile(path.join(settingsDir, "google-drive"), "utf8")).toContain(rt);
  });

  it("lists the app folder, creates subfolders and shows the breadcrumb; refreshes an expired token", async () => {
    const a = await api<DriveListing>("GET", "/api/drive/list?folder=app");
    expect(a.status).toBe(200);
    expect(a.data.path).toEqual([{ id: "app", name: "ChrisCut" }]);
    const appFolders = [...fake.files.values()].filter((f) => f.name === "ChrisCut");
    expect(appFolders).toHaveLength(1);
    const sub = await api<{ id: string; name: string }>("POST", "/api/drive/folder", { parent: "app", name: "Clientes" });
    expect(sub.status).toBe(201);
    fake.expireNext = true; // the access token expired: refreshed once, transparently
    const b = await api<DriveListing>("GET", "/api/drive/list?folder=app");
    expect(b.data.items.map((i) => [i.name, i.kind])).toEqual([["Clientes", "folder"]]);
    const c = await api<DriveListing>(`GET`, `/api/drive/list?folder=${sub.data.id}`);
    expect(c.data.path.map((p) => p.name)).toEqual(["ChrisCut", "Clientes"]);
    expect([...fake.files.values()].filter((f) => f.name === "ChrisCut")).toHaveLength(1);
  });

  it("uploads in chunks and retries a 503 from where Google stopped", async () => {
    fake.accessTokens.add("direto");
    const drive = new DriveClient({ auth: { accessToken: async () => "direto" }, fetch: fake.fetch as never, chunkSize: 256 * 1024, backoffMs: 1 });
    const file = path.join(dir, "grande.bin");
    const data = Buffer.alloc(700_000);
    for (let i = 0; i < data.length; i++) data[i] = (i * 7) % 251;
    await writeFile(file, data);
    fake.failChunks = 1;
    const before = fake.log.length;
    let reported = 0;
    const item = await drive.upload(file, "root-id", "grande.bin", (n) => (reported += n));
    const puts = fake.log.slice(before).filter((l) => l.method === "PUT");
    expect(puts.length).toBeGreaterThanOrEqual(4); // 3 chunks + the failed one (+ status query)
    expect(puts.some((p) => p.headers["content-range"] === "bytes */700000")).toBe(true);
    expect(reported).toBe(700_000);
    expect(fake.files.get(item.id)!.data!.equals(data)).toBe(true);
    // Download back, streamed to disk.
    const back = path.join(dir, "baixado.bin");
    await drive.download(item.id, back);
    expect((await readFile(back)).equals(data)).toBe(true);
  });

  let folderExport: DriveUploadResult;
  let zipExport: DriveUploadResult;

  it("exports the project to a Drive folder (folder mode), without a local copy left", async () => {
    const { status, data: job } = await api<JobSummary>("POST", "/api/export", { folderName: "Exemplo no Drive", options: { drive: { folderId: "app" } } });
    expect(status).toBe(202);
    const done = await waitJob(job.id);
    expect(done.error).toBeUndefined();
    const r = done.result as { dir: string; drive: DriveUploadResult };
    folderExport = r.drive;
    expect(r.drive).toMatchObject({ kind: "folder", name: "Exemplo no Drive" });
    expect(existsSync(r.dir)).toBe(false);
    const top = fake.files.get(r.drive.id)!;
    expect(fake.files.get(top.parents[0])!.name).toBe("ChrisCut");
    const names = fake.childrenOf(top.id).map((f) => f.name).sort();
    expect(names).toContain("Exemplo.chris");
    expect(names).toContain("media");
    const media = fake.childrenOf(fake.childrenOf(top.id).find((f) => f.name === "media")!.id);
    expect(media.length).toBeGreaterThan(0);
  });

  it("exports as .zip: only the .zip goes to Drive", async () => {
    const sub = [...fake.files.values()].find((f) => f.name === "Clientes")!;
    const { data: job } = await api<JobSummary>("POST", "/api/export", { folderName: "Exemplo zip", options: { zip: true, drive: { folderId: sub.id } } });
    const done = await waitJob(job.id);
    expect(done.error).toBeUndefined();
    zipExport = (done.result as { drive: DriveUploadResult }).drive;
    expect(zipExport).toMatchObject({ kind: "file", name: "Exemplo zip.zip" });
    expect(fake.childrenOf(sub.id).map((f) => f.name)).toEqual(["Exemplo zip.zip"]);
  });

  it("lists the projects the app can see", async () => {
    const { data } = await api<DriveProject[]>("GET", "/api/drive/projects");
    expect(data.find((p) => p.kind === "folder" && p.folderId === folderExport.id)).toMatchObject({ name: "Exemplo no Drive", projectFile: "Exemplo.chris" });
    expect(data.find((p) => p.kind === "zip" && p.fileId === zipExport.id)).toMatchObject({ name: "Exemplo zip" });
  });

  it("imports a project folder (Docs-native files skipped) and opens it", async () => {
    fake.add({ name: "Roteiro", mimeType: "application/vnd.google-apps.document", parents: [folderExport.id] });
    const dest = path.join(dir, "baixado", "Exemplo");
    const { data: job } = await api<JobSummary>("POST", "/api/drive/import", { folderId: folderExport.id, dest });
    const done = await waitJob(job.id);
    expect(done.error).toBeUndefined();
    const r = done.result as DriveImportResult;
    expect(r.dir).toBe(dest);
    expect(r.project).toBe(path.join(dest, "Exemplo.chris"));
    expect(r.warnings.join(" ")).toContain("Roteiro");
    expect(existsSync(path.join(dest, "Roteiro"))).toBe(false);
    const open = await api<{ file: string }>("POST", "/api/project/open", { file: r.project });
    expect(open.status).toBe(200);
    expect(open.data.file).toBe(r.project);
    await api("POST", "/api/project/open", { file: projectFile });
  });

  it("imports a folder with a .chris project, choosing it among several", async () => {
    const folder = fake.add({ name: "Com chris" });
    const json = await readFile(projectFile);
    fake.add({ name: "media", parents: [folder.id] });
    fake.add({ name: "meu.chris", mimeType: "application/json", parents: [folder.id], data: json });
    fake.add({ name: "project.json", mimeType: "application/json", parents: [folder.id], data: json });
    const ins = await api<{ projects: { rel: string }[]; defaultDest: string }>("GET", `/api/drive/inspect?folder=${folder.id}`);
    expect(ins.data.projects.map((p) => p.rel)).toEqual(["meu.chris", "project.json"]);
    expect(ins.data.defaultDest).toBe(path.join(dir, "importados", "Com chris"));
    const { data: job } = await api<JobSummary>("POST", "/api/drive/import", { folderId: folder.id, project: "meu.chris" });
    const done = await waitJob(job.id);
    expect(done.error).toBeUndefined();
    expect((done.result as DriveImportResult).project).toBe(path.join(dir, "importados", "Com chris", "meu.chris"));
  });

  it("imports a .zip export: downloads, extracts and finds the project", async () => {
    const { data: job } = await api<JobSummary>("POST", "/api/drive/import", { zip: zipExport.id });
    const done = await waitJob(job.id);
    expect(done.error).toBeUndefined();
    const r = done.result as DriveImportResult;
    expect(r.dir).toBe(path.join(dir, "importados", "Exemplo zip"));
    expect(r.project).toBe(path.join(r.dir, "Exemplo.chris"));
    expect(existsSync(path.join(r.dir, "media"))).toBe(true);
    expect((await api("POST", "/api/project/open", { file: r.project })).status).toBe(200);
    await api("POST", "/api/project/open", { file: projectFile });
  });

  it("Google Picker: sessions, config only for the page, picked docs; hidden folder contents explained", async () => {
    expect((await api("POST", "/api/drive/picker", { mode: "folder" })).status).toBe(400);
    const st = await api<DriveStatus>("PUT", "/api/drive/client", { pickerApiKey: "chave-picker-1234", appId: "123456789" });
    expect(st.data).toMatchObject({ picker: true, appId: "123456789", pickerApiKeyHint: "…1234" });
    expect(await readFile(path.join(settingsDir, "settings.json"), "utf8")).not.toContain("chave-picker");
    const { data: s } = await api<{ session: string; url: string }>("POST", "/api/drive/picker", { mode: "import" });
    expect(s.url).toBe(`/drive-picker?session=${s.session}`);
    const page = await fetch(srv.url + s.url).then((r) => r.text());
    expect(page).toContain("https://apis.google.com/js/api.js");
    const cfg = await api<{ mode: string; token: string; apiKey: string; appId: string }>("GET", `/api/drive/picker/${s.session}/config`);
    expect(cfg.data).toMatchObject({ mode: "import", apiKey: "chave-picker-1234", appId: "123456789" });
    expect(fake.accessTokens.has(cfg.data.token)).toBe(true);
    expect((await api<{ state: string }>("GET", `/api/drive/picker/${s.session}`)).data).toEqual({ state: "waiting" });
    // A project uploaded by hand: the picked folder is visible, its files are not (drive.file).
    const hand = fake.add({ name: "Projeto manual" });
    fake.add({ name: "project.json", mimeType: "application/json", parents: [hand.id], data: Buffer.from("{}"), visible: false });
    await api("POST", `/api/drive/picker/${s.session}`, { docs: [{ id: hand.id, name: hand.name, mimeType: hand.mimeType, extra: "x" }] });
    const picked = await api<{ state: string; docs: unknown[] }>("GET", `/api/drive/picker/${s.session}`);
    expect(picked.data).toEqual({ state: "picked", docs: [{ id: hand.id, name: "Projeto manual", mimeType: hand.mimeType }] });
    // The session is used up.
    expect((await api("GET", `/api/drive/picker/${s.session}/config`)).status).toBe(404);
    const ins = await api<{ error: string }>("GET", `/api/drive/inspect?folder=${hand.id}`);
    expect(ins.status).toBe(400);
    expect(ins.data.error).toMatch(/\.zip/);
    // Canceling.
    const { data: s2 } = await api<{ session: string }>("POST", "/api/drive/picker", { mode: "folder" });
    await api("POST", `/api/drive/picker/${s2.session}`, { docs: null });
    expect((await api<{ state: string }>("GET", `/api/drive/picker/${s2.session}`)).data).toEqual({ state: "canceled" });
  });

  it("invalid_grant (revoked or expired) shows as disconnected", async () => {
    fake.revokeAll();
    const r = await api<{ error: string; auth?: boolean }>("GET", "/api/drive/list?folder=app");
    expect(r.status).toBe(401);
    expect(r.data.auth).toBe(true);
    expect(r.data.error).toMatch(/expired/);
    const st = await api<DriveStatus>("GET", "/api/drive/status");
    expect(st.data).toMatchObject({ connected: false });
    expect(st.data.error).toMatch(/Connect again/);
    expect(await readFile(path.join(settingsDir, "google-drive"), "utf8")).not.toContain("refresh-");
    const exp = await api<{ error: string }>("POST", "/api/export", { options: { drive: { folderId: "app" } } });
    expect(exp.status).toBe(401);
  });

  it("disconnects: revokes the token at Google and forgets it", async () => {
    await connect();
    const rt = [...fake.refreshTokens][0];
    const st = await api<DriveStatus>("POST", "/api/drive/disconnect", {});
    expect(st.data).toMatchObject({ connected: false, configured: true });
    expect(fake.revoked).toContain(rt);
    expect(await readFile(path.join(settingsDir, "google-drive"), "utf8")).not.toContain(rt);
  });
});

describe("unzip", () => {
  it("reads back the editor's own .zip (stored and deflated entries)", async () => {
    const d = await freshDir("unzip");
    const src = path.join(d, "Projeto");
    await mkdir(path.join(src, "media"), { recursive: true });
    await writeFile(path.join(src, "project.json"), JSON.stringify({ a: "x".repeat(5000) }));
    const bin = Buffer.alloc(300_000, 7);
    await writeFile(path.join(src, "media", "v.mp4"), bin);
    await zipDirectory(src, path.join(d, "p.zip"));
    const out = path.join(d, "out");
    const r = await extractZip(path.join(d, "p.zip"), out, { stripTop: true });
    expect(r.files).toBe(2);
    expect(JSON.parse(await readFile(path.join(out, "project.json"), "utf8")).a).toHaveLength(5000);
    expect((await readFile(path.join(out, "media", "v.mp4"))).equals(bin)).toBe(true);
  });
});
