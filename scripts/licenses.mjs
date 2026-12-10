// Generates the list of third-party software that ships with the app, shown in
// "Sobre o ChrisCut":
//   dist/licenses.json          name, version, license and link of each item
//   dist/THIRD-PARTY-NOTICES.txt the full license texts
// npm packages come from package-lock.json: every non-dev package that is
// installed in node_modules (electron-builder ships exactly the production
// dependencies, and npm only installs the optional platform packages of the
// machine that builds, which is the installer's platform in CI). Components
// that are not npm packages (Electron/Chromium, ffmpeg, fonts) are described
// below, with versions and texts read from disk whenever they exist.
//
// Usage: node scripts/licenses.mjs [--out <folder>]   (default: dist)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LICENSE_FILE = /^(licen[cs]e|copying|notice|unlicense)([-_.].*)?$/i;

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function readText(file) {
  try {
    return readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim();
  } catch {
    return null;
  }
}

/** "MIT", {type: "MIT"}, [{type}] or "SEE LICENSE IN x" → a short label. */
function licenseOf(pkg) {
  let l = pkg.license ?? pkg.licenses;
  if (Array.isArray(l)) l = l.map((x) => (typeof x === "string" ? x : x?.type)).filter(Boolean).join(" OR ");
  else if (l && typeof l === "object") l = l.type;
  if (typeof l !== "string" || !l.trim()) return "desconhecida";
  const see = /^SEE LICENSE IN (.+)$/i.exec(l.trim());
  return see ? `ver ${see[1]}` : l.trim();
}

/** Repository web page: "github:a/b", "a/b", "git+https://…/b.git", {url}; else homepage; else npm. */
function urlOf(pkg) {
  let r = pkg.repository;
  if (r && typeof r === "object") r = r.url;
  if (typeof r === "string" && r.trim()) {
    r = r.trim();
    const short = /^(?:(github|gitlab|bitbucket):)?([\w.-]+\/[\w.-]+)$/.exec(r);
    if (short) return `https://${short[1] ?? "github"}.${short[1] === "bitbucket" ? "org" : "com"}/${short[2]}`;
    r = r.replace(/^git\+/, "").replace(/^git:\/\//, "https://").replace(/^ssh:\/\/git@/, "https://").replace(/^git@([^:]+):/, "https://$1/");
    r = r.replace(/\.git$/, "").replace(/#.*$/, "");
    if (/^https?:\/\//.test(r)) return r;
  }
  if (typeof pkg.homepage === "string" && /^https?:\/\//.test(pkg.homepage)) return pkg.homepage;
  return `https://www.npmjs.com/package/${pkg.name}`;
}

/** License texts in a folder (LICENSE, LICENSE.md, COPYING, NOTICE…), plus a "SEE LICENSE IN" file. */
function licenseTexts(dir, pkg) {
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => LICENSE_FILE.test(n) && statSync(path.join(dir, n)).isFile());
  } catch {
    return [];
  }
  const see = typeof pkg?.license === "string" ? /^SEE LICENSE IN (.+)$/i.exec(pkg.license.trim()) : null;
  if (see && !names.includes(see[1]) && existsSync(path.join(dir, see[1]))) names.push(see[1]);
  return names.sort().map((n) => readText(path.join(dir, n))).filter(Boolean);
}

/** Production npm packages that are installed (deduplicated by name@version). */
export function npmPackages(root = ROOT) {
  const lock = readJson(path.join(root, "package-lock.json"));
  if (!lock?.packages) throw new Error("package-lock.json não encontrado (rode npm install)");
  const seen = new Map();
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key || entry.dev || entry.link) continue;
    const dir = path.join(root, ...key.split("/"));
    const pkg = readJson(path.join(dir, "package.json"));
    if (!pkg?.name) continue; // optional package of another platform: not installed, not shipped
    // Claude Code's binary: left out of the installers (package.json build.files), downloaded on demand.
    if (/^@anthropic-ai\/claude-agent-sdk-/.test(pkg.name)) continue;
    const id = `${pkg.name}@${pkg.version}`;
    if (seen.has(id)) continue;
    seen.set(id, { name: pkg.name, version: pkg.version ?? "", license: licenseOf(pkg), url: urlOf(pkg), texts: licenseTexts(dir, pkg) });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** Version line of the ffmpeg that goes into the installers (vendor/ffmpeg), if it was downloaded here. */
function ffmpegVersion(root) {
  for (const exe of ["ffmpeg.exe", "ffmpeg"]) {
    const file = path.join(root, "vendor", "ffmpeg", exe);
    if (!existsSync(file)) continue;
    try {
      const out = execFileSync(file, ["-hide_banner", "-version"], { encoding: "utf8", timeout: 10_000 });
      return /ffmpeg version (\S+)/.exec(out)?.[1] ?? "";
    } catch {
      return ""; // binary for another platform (e.g. the Mac one on Linux)
    }
  }
  return "";
}

/** Bundled software that is not an npm dependency of the app (or deserves to be highlighted). */
export function components(root = ROOT, packages = npmPackages(root)) {
  const pkg = (name) => packages.find((p) => p.name === name);
  const list = [];
  const electronDir = path.join(root, "node_modules", "electron");
  const electron = readJson(path.join(electronDir, "package.json"));
  if (electron) {
    const chromiumFile = path.join(electronDir, "dist", "LICENSES.chromium.html");
    list.push({
      name: "Electron",
      version: electron.version,
      license: licenseOf(electron),
      url: "https://www.electronjs.org",
      note: "Base do app para Windows e Mac.",
      texts: licenseTexts(electronDir, electron),
    });
    list.push({
      name: "Chromium",
      version: `do Electron ${electron.version}`,
      license: "BSD-3-Clause e outras",
      url: "https://www.chromium.org",
      note: "Navegador embutido no Electron. As licenças de todos os componentes do Chromium vêm com o app, no arquivo LICENSES.chromium.html (na pasta de instalação no Windows; em ChrisCut.app/Contents/Frameworks no Mac).",
      texts: existsSync(chromiumFile)
        ? ["A lista completa das licenças do Chromium acompanha o app em LICENSES.chromium.html."]
        : [],
    });
  }
  const ffLicense = readText(path.join(root, "vendor", "ffmpeg", "LICENSE-ffmpeg.txt"));
  list.push({
    name: "FFmpeg (ffmpeg e ffprobe)",
    version: ffmpegVersion(root),
    license: "GPL (Windows: GPL-3.0-or-later; Mac: GPL)",
    url: "https://ffmpeg.org",
    note:
      "Vem nos instaladores. O FFmpeg em si é LGPL-2.1-or-later, mas os builds embutidos incluem componentes GPL (como o x264), então valem os termos da GPL. " +
      "Windows: build win64-gpl do BtbN/FFmpeg-Builds (https://github.com/BtbN/FFmpeg-Builds). " +
      "Mac: build estático arm64 de https://ffmpeg.martin-riedl.de (scripts em https://git.martin-riedl.de/ffmpeg/build-script). " +
      "Código-fonte do FFmpeg: https://ffmpeg.org/download.html.",
    texts: ffLicense ? [ffLicense] : [],
  });
  for (const name of ["hyperframes", "gsap"]) {
    const p = pkg(name);
    if (!p) continue;
    list.push({
      ...p,
      name: name === "gsap" ? "GSAP" : "HyperFrames",
      note: name === "gsap" ? "Animações das legendas e dos clipes HyperFrames." : "Animações em HTML renderizadas em vídeo.",
      texts: [], // already in the npm list
    });
  }
  const fontsDir = path.join(root, "assets", "fonts");
  const fonts = existsSync(fontsDir) ? readdirSync(fontsDir).filter((n) => /^WorkSans-.*\.(ttf|otf)$/i.test(n)) : [];
  if (fonts.length) {
    list.push({
      name: "Work Sans",
      version: fonts.map((f) => f.replace(/^WorkSans-|\.\w+$/g, "")).join(", "),
      license: "OFL-1.1",
      url: "https://github.com/weiweihuanghuang/Work-Sans",
      note: "Fonte das legendas animadas, vem com o app.",
      texts: [readText(path.join(fontsDir, "OFL.txt"))].filter(Boolean),
    });
  }
  const browsers = readJson(path.join(root, "node_modules", "@puppeteer", "browsers", "package.json"));
  if (browsers) {
    list.push({
      name: "Chrome Headless Shell",
      version: "",
      license: "BSD-3-Clause e outras",
      url: "https://developer.chrome.com/blog/chrome-headless-shell",
      note: "Não vem no instalador: o HyperFrames baixa na primeira animação renderizada, com as suas próprias licenças.",
      texts: [],
    });
  }
  return list;
}

function noticesText(app, comps, packages) {
  const line = "=".repeat(78);
  const block = (it) =>
    [line, `${it.name}${it.version ? ` ${it.version}` : ""}`, `Licença: ${it.license}`, `Link: ${it.url}`, it.note ? `\n${it.note}` : "", "", ...(it.texts.length ? it.texts : ["(o pacote não traz o texto da licença; veja o link acima)"]), ""]
      .filter((x) => x !== undefined)
      .join("\n");
  return [
    `${app.productName} ${app.version}: software de terceiros`,
    "",
    `O ${app.productName} usa e distribui os programas abaixo, cada um sob a sua própria licença.`,
    "",
    "COMPONENTES EMBUTIDOS",
    ...comps.map(block),
    "PACOTES NPM",
    ...packages.map(block),
  ].join("\n");
}

/** Writes licenses.json and THIRD-PARTY-NOTICES.txt into `outDir`; returns the JSON written. */
export function generate({ root = ROOT, outDir = path.join(ROOT, "dist") } = {}) {
  const pkgJson = readJson(path.join(root, "package.json")) ?? {};
  const app = { name: pkgJson.name, productName: pkgJson.productName ?? pkgJson.name, version: pkgJson.version };
  const packages = npmPackages(root);
  const comps = components(root, packages);
  const strip = ({ texts: _t, ...rest }) => rest;
  const json = { app, components: comps.map(strip), packages: packages.map(strip) };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "licenses.json"), JSON.stringify(json, null, 2) + "\n");
  writeFileSync(path.join(outDir, "THIRD-PARTY-NOTICES.txt"), noticesText(app, comps, packages) + "\n");
  return json;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--out");
  const outDir = i > 0 ? path.resolve(process.argv[i + 1]) : path.join(ROOT, "dist");
  const json = generate({ outDir });
  console.log(`licenças: ${json.packages.length} pacotes npm e ${json.components.length} componentes em ${outDir}`);
}
