/**
 * Builds the libraries that ship with the app for HyperFrames animations
 * (three.js, Matter.js, cannon-es, D3) into assets/animation-libs/: one plain
 * browser script per library that defines one global (THREE, Matter, CANNON,
 * d3), plus manifest.json with the version of each. The app only reads those
 * files (src/server/animation-libs.ts), so the npm packages stay
 * devDependencies and out of the installer (three.js alone is ~24 MB).
 *
 *   npm run libs:build   rewrite assets/animation-libs/ from node_modules
 *   npm run libs:check   fail when the files are not what package.json pins (test/animation-libs.test.ts does the same)
 *
 * three.js and cannon-es only ship as ES modules: esbuild bundles them into
 * one script (the addons a video can use are exposed on THREE); Matter.js and
 * D3 ship ready-made browser builds, copied as they are.
 */
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const OUT = path.join(ROOT, "assets", "animation-libs");

/** three.js addons exposed on `THREE` (a video has no mouse: no controls). */
const THREE_ADDONS = [
  ["GLTFLoader", "three/examples/jsm/loaders/GLTFLoader.js"],
  ["RoundedBoxGeometry", "three/examples/jsm/geometries/RoundedBoxGeometry.js"],
  ["EffectComposer", "three/examples/jsm/postprocessing/EffectComposer.js"],
  ["RenderPass", "three/examples/jsm/postprocessing/RenderPass.js"],
  ["UnrealBloomPass", "three/examples/jsm/postprocessing/UnrealBloomPass.js"],
  ["ShaderPass", "three/examples/jsm/postprocessing/ShaderPass.js"],
  ["OutputPass", "three/examples/jsm/postprocessing/OutputPass.js"],
];

/** id, npm package, global, file name. */
export const LIBS = [
  { id: "three", pkg: "three", global: "THREE", file: "three.min.js" },
  { id: "matter", pkg: "matter-js", global: "Matter", file: "matter.min.js" },
  { id: "cannon", pkg: "cannon-es", global: "CANNON", file: "cannon-es.min.js" },
  { id: "d3", pkg: "d3", global: "d3", file: "d3.min.js" },
];

/** The folder of an installed package (not every package exports its package.json: walk up from its entry). */
function pkgDir(name) {
  let dir = path.dirname(require.resolve(name));
  for (;;) {
    const file = path.join(dir, "package.json");
    if (existsSync(file) && JSON.parse(readFileSync(file, "utf8")).name === name) return dir;
    const up = path.dirname(dir);
    if (up === dir) throw new Error(`Package ${name} is not installed (npm ci)`);
    dir = up;
  }
}
const version = (name) => JSON.parse(readFileSync(path.join(pkgDir(name), "package.json"), "utf8")).version;

async function iife(globalName, entry, resolveDir) {
  const r = await build({
    stdin: { contents: entry, resolveDir, loader: "js" },
    bundle: true,
    write: false,
    format: "iife",
    globalName,
    minify: true,
    legalComments: "inline",
    platform: "browser",
    target: "es2020",
    logLevel: "silent",
  });
  return Buffer.from(r.outputFiles[0].contents);
}

/** The scripts and the manifest, in memory: Map of file name → bytes. */
export async function buildLibs() {
  const out = new Map();
  for (const l of LIBS) {
    let body;
    if (l.id === "matter") body = await readFile(path.join(pkgDir("matter-js"), "build", "matter.min.js"));
    else if (l.id === "d3") body = await readFile(path.join(pkgDir("d3"), "dist", "d3.min.js"));
    else if (l.id === "cannon") body = await iife("CANNON", 'export * from "cannon-es";', pkgDir("cannon-es"));
    else body = await iife("THREE", ['export * from "three";', ...THREE_ADDONS.map(([n, p]) => `export { ${n} } from ${JSON.stringify(p)};`)].join("\n"), pkgDir("three"));
    out.set(l.file, body);
  }
  const manifest = Object.fromEntries(LIBS.map((l) => [l.id, { version: version(l.pkg), global: l.global, file: l.file, sha256: createHash("sha256").update(out.get(l.file)).digest("hex") }]));
  out.set("manifest.json", Buffer.from(JSON.stringify(manifest, null, 2) + "\n"));
  return out;
}

async function main() {
  const check = process.argv.includes("--check");
  const built = await buildLibs();
  if (check) {
    const bad = [];
    for (const [file, body] of built) {
      const p = path.join(OUT, file);
      if (!existsSync(p) || !(await readFile(p)).equals(body)) bad.push(file);
    }
    if (bad.length) {
      console.error(`assets/animation-libs/ is out of date (${bad.join(", ")}). Run: npm run libs:build`);
      process.exit(1);
    }
    console.log("assets/animation-libs/ matches package.json.");
    return;
  }
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  for (const [file, body] of built) await writeFile(path.join(OUT, file), body);
  console.log(`assets/animation-libs/: ${[...built.keys()].join(", ")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
