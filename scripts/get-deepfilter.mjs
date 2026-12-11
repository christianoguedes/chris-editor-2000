#!/usr/bin/env node
/**
 * Downloads the DeepFilterNet command-line tool (`deep-filter`, the "Improve
 * voice" local engine) into vendor/deep-filter, for the installers (see
 * "extraResources" in package.json). A pinned release, checked by SHA-256.
 *
 *   node scripts/get-deepfilter.mjs                 this computer's platform
 *   node scripts/get-deepfilter.mjs <platform-arch> e.g. win32-x64, darwin-arm64
 *
 * DeepFilterNet: https://github.com/Rikorose/DeepFilterNet (MIT or Apache-2.0).
 * The model is built into the binary: nothing else is downloaded at run time.
 */
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "0.5.6";
const BUILDS = {
  "win32-x64": { file: `deep-filter-${VERSION}-x86_64-pc-windows-msvc.exe`, sha256: "75e11fa16445f560cb6b021521ddb89e89270d13b83089705d98776f58fd7915" },
  "darwin-arm64": { file: `deep-filter-${VERSION}-aarch64-apple-darwin`, sha256: "4601e7f4e4c03e59a4c5b5000216ef3add3e808799cfccd95e14e83ea4611081" },
  "darwin-x64": { file: `deep-filter-${VERSION}-x86_64-apple-darwin`, sha256: "d3be84003acb7c23e738ad7f70a158ec779a8d233a82e7fa3e717d112eb5b50f" },
  "linux-x64": { file: `deep-filter-${VERSION}-x86_64-unknown-linux-musl`, sha256: "70775e251eee44c0f2451a1e833326cf8bcbbe304d3e7cd12851e6fce72ef7da" },
};

const target = process.argv[2] ?? `${process.platform}-${process.arch}`;
const build = BUILDS[target];
if (!build) {
  console.error(`error: no DeepFilterNet build for ${target} (known: ${Object.keys(BUILDS).join(", ")})`);
  process.exit(1);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "vendor", "deep-filter");
const name = target.startsWith("win32") ? "deep-filter.exe" : "deep-filter";
const dest = path.join(out, name);
const sha = (buf) => createHash("sha256").update(buf).digest("hex");

if (existsSync(dest) && sha(readFileSync(dest)) === build.sha256) {
  console.log(`deep-filter ${VERSION} is already in ${out}`);
} else {
  const url = `https://github.com/Rikorose/DeepFilterNet/releases/download/v${VERSION}/${build.file}`;
  console.log(`Downloading ${url}`);
  let data;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": "chriscut-build" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = Buffer.from(await res.arrayBuffer());
      break;
    } catch (e) {
      if (attempt >= 5) throw e;
      console.warn(`  retrying (${e.message})`);
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
  const got = sha(data);
  if (got !== build.sha256) {
    console.error(`error: checksum of ${build.file} does not match (${got}, expected ${build.sha256})`);
    process.exit(1);
  }
  console.log(`  sha256 ok: ${got}`);
  mkdirSync(out, { recursive: true });
  writeFileSync(dest + ".tmp", data);
  renameSync(dest + ".tmp", dest);
  chmodSync(dest, 0o755);
}

if (process.platform === "darwin" && target.startsWith("darwin")) {
  // Downloaded files get the quarantine flag; Apple Silicon refuses an unsigned binary: ad-hoc sign it.
  try {
    execFileSync("xattr", ["-c", dest]);
  } catch {
    /* no flag */
  }
  try {
    execFileSync("codesign", ["--verify", dest], { stdio: "ignore" });
  } catch {
    execFileSync("codesign", ["--force", "--sign", "-", dest], { stdio: "inherit" });
  }
}

writeFileSync(
  path.join(out, "LICENSE-deep-filter.txt"),
  `deep-filter ${VERSION}: the command-line tool of DeepFilterNet (noise suppression for speech),
https://github.com/Rikorose/DeepFilterNet, by Hendrik Schröter.
Dual-licensed under the MIT license or the Apache License 2.0, at your option.
Release binary: https://github.com/Rikorose/DeepFilterNet/releases/tag/v${VERSION}
`,
  "utf8",
);
console.log(`deep-filter ${VERSION} (${target}) → ${dest}`);
