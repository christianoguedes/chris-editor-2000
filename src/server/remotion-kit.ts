/**
 * Installing Remotion (the "kit"): the user chooses to install it, in the
 * onboarding or in Configurações, and declares their license (a Company
 * License key, or the free license). Remotion never ships inside the app.
 *
 * The packages of the pinned lockfile (`src/core/remotion-kit-lock.ts`) are
 * downloaded from the npm registry, each checked against its sha512, and
 * unpacked in npm's own layout under `<dir>/<version>/node_modules`. No
 * install scripts run. The compiler (`src/core/remotion.ts`) resolves
 * imports from there. The official Remotion Agent Skills come along (under
 * `<dir>/<version>/skills`, each file checked against its sha256): the
 * assistants read them through the editor's tools (src/server/agent-skills.ts).
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import * as tar from "tar";
import { REMOTION_KIT, REMOTION_VERSION, type KitPackage } from "../core/remotion-kit-lock.js";
import { REMOTION_SKILLS, type SkillsLock } from "../core/remotion-skills-lock.js";
import { installSkills, skillsInstalled } from "./agent-skills.js";
import { t } from "../i18n/index.js";
import type { RegistryFetch } from "./agents.js";
import type { RemotionStatus } from "./types.js";

export type RemotionKitStatus = Omit<RemotionStatus, "license">;

export interface RemotionKitOptions {
  /** <settings>/remotion */
  dir: string;
  fetch?: RegistryFetch;
  /** Registry to download from (tests: a fake one); tarball URLs are rebased onto it. */
  registry?: string;
  /** The packages (tests: a small fake set). */
  packages?: KitPackage[];
  version?: string;
  /** The official Agent Skills to download along (null: none; tests: a small fake set). */
  skills?: SkillsLock | null;
  /** Where the skill files are downloaded from (tests: a fake server). */
  skillsBase?: string;
}

const NPM = "https://registry.npmjs.org";

export class RemotionKit {
  private readonly packages: KitPackage[];
  private readonly version: string;
  private readonly fetchFn: RegistryFetch;
  private progress: RemotionKitStatus["installing"] | null = null;
  private error: string | undefined;
  private listeners = new Set<() => void>();
  private readonly skills: SkillsLock | null;
  private skillsJob: Promise<void> | null = null;

  constructor(private readonly o: RemotionKitOptions) {
    this.packages = o.packages ?? REMOTION_KIT;
    this.version = o.version ?? REMOTION_VERSION;
    this.fetchFn = o.fetch ?? ((u) => fetch(u));
    this.skills = o.skills === undefined ? REMOTION_SKILLS : o.skills;
  }

  /** Folder of the official Agent Skills of the installed kit (null: not installed, or still missing). */
  skillsDir(): string | null {
    const root = this.root();
    if (!root || !this.skills) return null;
    const dir = path.join(root, "skills");
    return skillsInstalled(dir, this.skills) ? dir : null;
  }

  /**
   * Downloads the skills into an installed kit that does not have them (a kit
   * installed before they came along, or a newer pinned commit). Once at a time.
   */
  ensureSkills(): Promise<void> {
    const root = this.root();
    if (!root || !this.skills || this.skillsDir() || this.progress) return Promise.resolve();
    this.skillsJob ??= installSkills({ dest: path.join(root, "skills"), lock: this.skills, fetch: this.fetchFn, ...(this.o.skillsBase ? { base: this.o.skillsBase } : {}) }).finally(() => {
      this.skillsJob = null;
    });
    return this.skillsJob;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed(): void {
    for (const l of this.listeners) l();
  }

  /** Folder of the installed kit (its node_modules has the packages), or null. */
  root(): string | null {
    const dir = path.join(this.o.dir, this.version);
    return existsSync(path.join(dir, "installed.json")) ? dir : null;
  }

  async status(): Promise<RemotionKitStatus> {
    let installedVersion: string | undefined;
    if (!this.root()) {
      for (const e of await readdir(this.o.dir).catch(() => [] as string[])) if (existsSync(path.join(this.o.dir, e, "installed.json"))) installedVersion = e;
    }
    return {
      installed: !!this.root(),
      version: this.version,
      ...(installedVersion ? { installedVersion } : {}),
      ...(this.progress ? { installing: { ...this.progress } } : {}),
      ...(this.error ? { error: this.error } : {}),
    };
  }

  private url(p: KitPackage): string {
    return this.o.registry ? p.tarball.replace(NPM, this.o.registry.replace(/\/$/, "")) : p.tarball;
  }

  /** Downloads and unpacks every package (checked against the lockfile's sha512). */
  async install(): Promise<void> {
    if (this.progress) throw new Error(t("remotionKit.installing"));
    this.error = undefined;
    this.progress = { received: 0, total: 0, done: 0, count: this.packages.length + (this.skills ? 1 : 0) };
    this.changed();
    await mkdir(this.o.dir, { recursive: true });
    const tmp = path.join(this.o.dir, `.download-${process.pid}-${Date.now()}`);
    try {
      const nm = path.join(tmp, "node_modules");
      await mkdir(nm, { recursive: true });
      let last = 0;
      // A few downloads at a time.
      const queue = [...this.packages];
      const worker = async () => {
        for (let p = queue.shift(); p; p = queue.shift()) {
          const res = await this.fetchFn(this.url(p));
          if (!res.ok) throw new Error(t("remotionKit.downloadFailed", { name: p.path, status: res.status }));
          const buf = Buffer.from(await res.arrayBuffer());
          this.progress!.received += buf.length;
          const [algo, want] = p.integrity.split(/-(.*)/s);
          if (algo !== "sha512" || createHash("sha512").update(buf).digest("base64") !== want) throw new Error(t("remotionKit.badIntegrity", { name: p.path }));
          const parts = p.path.split("/");
          const out = path.join(nm, ...parts);
          const rel = path.relative(nm, out);
          if (parts.some((s) => !s || s === "." || s === "..") || !rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(t("remotionKit.badIntegrity", { name: p.path }));
          await mkdir(out, { recursive: true });
          const tgz = `${out}.tgz`;
          await writeFile(tgz, buf);
          await tar.x({ file: tgz, cwd: out, strip: 1, filter: (f) => !f.split(/[\\/]/).includes("..") });
          await rm(tgz, { force: true });
          this.progress!.done++;
          if (Date.now() - last > 200) {
            last = Date.now();
            this.changed();
          }
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (this.skills) {
        // Best effort: without them Remotion still works (ensureSkills() tries again later).
        await installSkills({
          dest: path.join(tmp, "skills"),
          lock: this.skills,
          fetch: this.fetchFn,
          ...(this.o.skillsBase ? { base: this.o.skillsBase } : {}),
          onBytes: (n) => {
            this.progress!.received += n;
          },
        }).catch(() => {});
        this.progress!.done++;
      }
      await writeFile(path.join(tmp, "package.json"), JSON.stringify({ name: "chriscut-remotion-kit", private: true, version: this.version }), "utf8");
      await writeFile(path.join(tmp, "installed.json"), JSON.stringify({ version: this.version, at: Date.now() }), "utf8");
      const final = path.join(this.o.dir, this.version);
      await rm(final, { recursive: true, force: true });
      await rename(tmp, final);
      // Other versions go away.
      for (const e of await readdir(this.o.dir).catch(() => [] as string[])) if (e !== this.version && !e.startsWith(".download-")) await rm(path.join(this.o.dir, e), { recursive: true, force: true }).catch(() => {});
    } catch (e) {
      this.error = (e as Error).message;
      throw e;
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => {});
      this.progress = null;
      this.changed();
    }
  }

  async uninstall(): Promise<void> {
    if (this.progress) throw new Error(t("remotionKit.installing"));
    await rm(this.o.dir, { recursive: true, force: true });
    this.error = undefined;
    this.changed();
  }

  /** The installed version (tests). */
  async installedInfo(): Promise<{ version: string } | null> {
    const r = this.root();
    return r ? (JSON.parse(await readFile(path.join(r, "installed.json"), "utf8")) as { version: string }) : null;
  }
}
