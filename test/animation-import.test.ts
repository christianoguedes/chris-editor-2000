/**
 * Importing animations (src/server/animation-import.ts): a HyperFrames or
 * Remotion script, checked without running it, gets its own folder in
 * <project>/animacoes/; an animation folder is copied only when every file
 * it uses is inside it. Unsafe names, Node modules, require(), computed
 * import(), files outside the folder and links are refused.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeSample } from "../examples/make-sample.js";
import { AnimationImportError, checkAnimationFolder, checkRemotionScript, htmlReferences, importAnimationFile, importAnimationFolder, importAnimationScript, safeName } from "../src/server/animation-import.js";
import { startServer, type RunningServer } from "../src/server/server.js";
import type { ProjectSnapshot } from "../src/server/types.js";
import { t } from "../src/i18n/index.js";
import { freshDir } from "./helpers.js";

const FIXTURE = path.resolve(import.meta.dirname, "fixtures", "remotion-tarja");

const HF = (body = "") => `<!doctype html><html><body>
<div id="root" data-composition-id="tarja" data-width="1080" data-height="1920" data-duration="3">
  <h1>Olá</h1>${body}
</div>
<script src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script>
</body></html>`;

const COMPONENT = `import { AbsoluteFill, useCurrentFrame } from "remotion";
export default function Caixa() {
  const f = useCurrentFrame();
  return <AbsoluteFill><div style={{ width: 200, height: 200, background: "#e85d04", opacity: Math.min(1, f / 10) }} /></AbsoluteFill>;
}
`;

const opts = (dest: string) => ({ dest, width: 1080, height: 1920, fps: 30 });

describe("names", () => {
  it("only safe characters: no separators, no '..', no hidden names, no control or bidi characters, no device names", () => {
    expect(safeName("../../etc/passwd")).toBe("etc-passwd");
    expect(safeName("..\\..\\Windows\\System32")).toBe("Windows-System32");
    expect(safeName(".hidden")).toBe("hidden");
    expect(safeName("Tarja\u202Egnp.tsx")).toBe("Tarjagnp.tsx");
    expect(safeName("a\u0000b\nc")).toBe("abc");
    expect(safeName("CON")).toBe("animacao");
    expect(safeName("nul.txt")).toBe("animacao");
    expect(safeName("")).toBe("animacao");
    expect(safeName("Tarja do Reitor (2026)")).toBe("Tarja do Reitor -2026");
    expect(safeName("Animação Ünïcode 字")).toBe("Animação Ünïcode 字");
  });
});

describe("Remotion scripts: parsed, never run", () => {
  const ok = (code: string, file = "A.tsx") => checkRemotionScript(code, file);
  const bad = async (code: string, msg: RegExp | string, file = "A.tsx") => {
    const p = checkRemotionScript(code, file);
    await expect(p).rejects.toBeInstanceOf(AnimationImportError);
    await expect(p).rejects.toThrow(msg);
  };

  it("recognizes a registerRoot() entry, a root with <Composition>s and a bare component", async () => {
    expect((await ok(`import { registerRoot } from "remotion"; import { Root } from "./Root"; registerRoot(Root);`, "index.ts")).mode).toBe("registerRoot");
    expect(await ok(`import { Composition } from "remotion"; const C = () => null; export const MeuRoot = () => <Composition id="a" component={C} width={10} height={10} fps={30} durationInFrames={10} />;`)).toMatchObject({ mode: "root", exportName: "MeuRoot" });
    expect(await ok(COMPONENT)).toMatchObject({ mode: "component", exportName: "default" });
    expect(await ok(`import { AbsoluteFill } from "remotion"; export const Tarja = () => <AbsoluteFill />; export const helper = 1;`)).toMatchObject({ mode: "component", exportName: "Tarja" });
    expect((await ok(`import { z } from "zod"; import { zColor } from "@remotion/zod-types"; import { Audio } from "@remotion/media"; import { useCurrentFrame } from "remotion"; export default () => null;`)).mode).toBe("component");
    expect((await ok(`import { loadFont } from "@remotion/google-fonts/Roboto"; import { AbsoluteFill } from "remotion"; const { fontFamily } = loadFont(); export default () => <AbsoluteFill style={{ fontFamily }} />;`)).mode).toBe("component");
  });

  it("refuses Node modules, require(), computed import(), URLs, absolute paths and unknown packages", async () => {
    await bad(`import fs from "fs"; import { AbsoluteFill } from "remotion"; export default () => null;`, t("animImport.nodeModule", { name: "fs" }));
    await bad(`import { execSync } from "node:child_process"; import "remotion"; export default () => null;`, /node:child_process/);
    await bad(`import p from "path/posix"; import "remotion"; export default () => null;`, /path\/posix/);
    // An unused import is still checked (TypeScript would drop it).
    await bad(`import type { X } from "remotion"; import os from "os"; export default () => null;`, /\(os\)/);
    await bad(`import "remotion"; const cp = require("child_process"); export default () => null;`, /require\(\)/);
    await bad(`import "remotion"; export default () => null; const m = "fs"; import(m);`, /import\(\)/);
    await bad(`import "remotion"; import x from "https://evil.example/x.js"; export default () => x;`, /https:\/\/evil/);
    await bad(`import "remotion"; import x from "/etc/passwd"; export default () => x;`, /\/etc\/passwd/);
    await bad(`import "remotion"; import _ from "lodash"; export default () => _;`, t("animImport.package", { name: "lodash" }));
    await bad(`import "remotion"; import x from "electron"; export default () => x;`, /electron/);
  });

  it("refuses syntax errors (with the line), non-Remotion code, and a root or component it cannot find", async () => {
    await bad(`import "remotion";\nexport default () => <div>;`, /A\.tsx has a syntax error: 2:\d+/);
    await bad(`export default function A() { return null; }`, t("animImport.notRemotion", { file: "A.tsx" }));
    await bad(`import { Composition } from "remotion"; const R = () => <Composition />;`, t("animImport.noRootExport", { file: "A.tsx" }));
    await bad(`import { interpolate } from "remotion"; export const valor = interpolate(1, [0, 1], [0, 1]);`, t("animImport.noExport", { file: "A.tsx" }));
  });
});

describe("importing a script into its own folder", () => {
  let dir: string;
  let dest: string;
  beforeAll(async () => {
    dir = await freshDir("anim-import");
    dest = path.join(dir, "animacoes");
  });

  it("a Remotion component: src/<name>.tsx, a generated entry with one composition at the project's frame, the marker", async () => {
    const a = await importAnimationScript("Caixa Laranja.tsx", Buffer.from(COMPONENT), opts(dest));
    expect(a).toMatchObject({ kind: "remotion", name: "Caixa Laranja", folder: path.join(dest, "Caixa Laranja"), entry: path.join(dest, "Caixa Laranja", "remotion.chris.json") });
    expect(JSON.parse(await readFile(a.entry, "utf8"))).toEqual({ entry: "src/index.tsx", composition: "" });
    expect(await readFile(path.join(a.folder, "src", "Caixa_Laranja.tsx"), "utf8")).toBe(COMPONENT);
    const index = await readFile(path.join(a.folder, "src", "index.tsx"), "utf8");
    expect(index).toContain('import Exported from "./Caixa_Laranja";');
    expect(index).toContain('id="Caixa-Laranja"');
    expect(index).toContain("width={1080} height={1920} fps={30} durationInFrames={150}");
    expect(existsSync(path.join(a.folder, "public"))).toBe(true);
    // The same name again: a new folder, never over the first.
    expect((await importAnimationScript("Caixa Laranja.tsx", Buffer.from(COMPONENT), opts(dest))).name).toBe("Caixa Laranja-2");
  });

  it("a file that registers its root is the entry itself", async () => {
    const code = `import { registerRoot, Composition } from "remotion";\nconst C = () => null;\nregisterRoot(() => <Composition id="x" component={C} width={10} height={10} fps={30} durationInFrames={10} />);\n`;
    const a = await importAnimationScript("raiz.jsx", Buffer.from(code), opts(dest));
    expect(JSON.parse(await readFile(a.entry, "utf8"))).toEqual({ entry: "src/raiz.jsx", composition: "" });
    expect(existsSync(path.join(a.folder, "src", "index.tsx"))).toBe(false);
  });

  it("names cannot escape animacoes/", async () => {
    const a = await importAnimationScript("../../../../tmp/evil.tsx", Buffer.from(COMPONENT), opts(dest));
    expect(path.dirname(a.folder)).toBe(dest);
    expect(a.name).toBe("evil");
    const b = await importAnimationScript("..\\..\\x.html", Buffer.from(HF()), opts(dest));
    expect(path.dirname(b.folder)).toBe(dest);
  });

  it("a HyperFrames composition: <name>/index.html; remote scripts are fine, local files it does not bring are refused", async () => {
    const a = await importAnimationScript("Tarja.html", Buffer.from(HF()), opts(dest));
    expect(a).toMatchObject({ kind: "hyperframes", entry: path.join(dest, "Tarja", "index.html") });
    await expect(importAnimationScript("b.html", Buffer.from(HF('<img src="../segredo.png">')), opts(dest))).rejects.toThrow(t("animImport.outside", { list: "../segredo.png" }));
    await expect(importAnimationScript("b.html", Buffer.from(HF('<img src="file:///etc/passwd">')), opts(dest))).rejects.toThrow(/file:\/\/\/etc\/passwd/);
    await expect(importAnimationScript("b.html", Buffer.from(HF('<div style="background:url(C:\\Windows\\x.png)"></div>')), opts(dest))).rejects.toThrow(/outside its folder/);
    await expect(importAnimationScript("b.html", Buffer.from(HF('<img src="logo.png">')), opts(dest))).rejects.toThrow(t("animImport.missing", { list: "logo.png" }));
    await expect(importAnimationScript("b.html", Buffer.from("<html><body>oi</body></html>"), opts(dest))).rejects.toThrow(/not a HyperFrames composition/);
    expect(htmlReferences(HF('<img src="data:image/png;base64,xx"><a href="#x"></a><video src="v.mp4" poster="p.jpg">'))).toEqual(["v.mp4", "p.jpg"]);
  });

  it("refused before anything is written: other types, binaries, big files, a script importing files it does not bring", async () => {
    const before = await readdir(dest);
    await expect(importAnimationScript("x.exe", Buffer.from("MZ"), opts(dest))).rejects.toThrow(/not an animation script/);
    await expect(importAnimationScript("x.tsx", Buffer.from([0x69, 0x00, 0x6d]), opts(dest))).rejects.toThrow(/not a text file/);
    await expect(importAnimationScript("x.tsx", Buffer.alloc(3 * 1024 * 1024, 0x20), opts(dest))).rejects.toThrow(/too big/);
    await expect(importAnimationScript("x.tsx", Buffer.from(`import { Outro } from "./Outro"; import "remotion"; export default Outro;`), opts(dest))).rejects.toThrow(t("animImport.relative", { list: "./Outro" }));
    await expect(importAnimationScript("x.tsx", Buffer.from(`import { Img, staticFile } from "remotion"; export default () => <Img src={staticFile("logo.png")} />;`), opts(dest))).rejects.toThrow(/logo\.png/);
    await expect(importAnimationScript("x.tsx", Buffer.from(`import fs from "node:fs"; import "remotion"; export default () => null;`), opts(dest))).rejects.toThrow(/node:fs/);
    expect(await readdir(dest)).toEqual(before);
  });
});

describe("importing an animation folder", () => {
  let dir: string;
  let dest: string;
  beforeAll(async () => {
    dir = await freshDir("anim-import-folder");
    dest = path.join(dir, "proj", "animacoes");
  });

  it("a self-contained Remotion folder is copied (without node_modules and caches)", async () => {
    const src = path.join(dir, "fora", "minha tarja");
    await cp(FIXTURE, src, { recursive: true });
    await mkdir(path.join(src, "node_modules", "x"), { recursive: true });
    await writeFile(path.join(src, "node_modules", "x", "index.js"), "");
    expect(await checkAnimationFolder(src)).toEqual([]);
    const a = await importAnimationFolder(src, opts(dest));
    expect(a).toMatchObject({ kind: "remotion", name: "minha tarja", entry: path.join(dest, "minha tarja", "remotion.chris.json") });
    expect(existsSync(path.join(a.folder, "public", "bip.mp3"))).toBe(true);
    expect(existsSync(path.join(a.folder, "node_modules"))).toBe(false);
    // Already under animacoes/: used where it is.
    expect((await importAnimationFolder(a.folder, opts(dest))).folder).toBe(a.folder);
  });

  it("refused when it uses files outside itself, imports Node modules, misses a public/ file or has links", async () => {
    const mk = async (name: string) => {
      const d = path.join(dir, "fora", name);
      await cp(FIXTURE, d, { recursive: true });
      return d;
    };
    const outside = await mk("fora-da-pasta");
    await writeFile(path.join(outside, "src", "Extra.tsx"), `export { x } from "../../segredo";\n`);
    await expect(importAnimationFolder(outside, opts(dest))).rejects.toThrow(/src\/Extra\.tsx: .*\.\.\/\.\.\/segredo/);
    const node = await mk("node");
    await writeFile(path.join(node, "src", "util.ts"), `import { readFileSync } from "fs";\nexport const s = readFileSync;\n`);
    await expect(importAnimationFolder(node, opts(dest))).rejects.toThrow(/src\/util\.ts: .*\(fs\)/);
    const missing = await mk("sem-som");
    await writeFile(path.join(missing, "public", "bip.mp3"), "");
    await writeFile(path.join(missing, "src", "Outro.tsx"), `import { staticFile } from "remotion";\nexport const s = staticFile("nao-tem.mp3");\n`);
    await expect(importAnimationFolder(missing, opts(dest))).rejects.toThrow(/public\/nao-tem\.mp3/);
    const link = await mk("com-link");
    await symlink(path.join(dir, "fora"), path.join(link, "public", "atalho"));
    await expect(importAnimationFolder(link, opts(dest))).rejects.toThrow(/link/);
    const hf = path.join(dir, "fora", "hf");
    await mkdir(hf, { recursive: true });
    await writeFile(path.join(hf, "index.html"), HF('<audio src="../musica.mp3"></audio>'));
    await expect(importAnimationFolder(hf, opts(dest))).rejects.toThrow(/\.\.\/musica\.mp3/);
    await expect(importAnimationFolder(path.join(dir, "fora"), opts(dest))).rejects.toThrow(/not an animation folder/);
    expect(existsSync(path.join(dest, "fora-da-pasta"))).toBe(false);
  });
});

describe("importing an animation file from the disk, with everything it uses", () => {
  let dir: string;
  let dest: string;
  beforeAll(async () => {
    dir = await freshDir("anim-import-file");
    dest = path.join(dir, "proj", "animacoes");
  });

  it("HyperFrames: the page becomes index.html with the images, CSS and the CSS's fonts it references; nothing else of its folder", async () => {
    const src = path.join(dir, "Downloads");
    await mkdir(path.join(src, "img"), { recursive: true });
    await mkdir(path.join(src, "css", "fonts"), { recursive: true });
    await writeFile(path.join(src, "img", "logo.png"), "png");
    await writeFile(path.join(src, "css", "estilo.css"), `@font-face { font-family: X; src: url("fonts/x.woff2"); }`);
    await writeFile(path.join(src, "css", "fonts", "x.woff2"), "font");
    await writeFile(path.join(src, "outra coisa.pdf"), "nada a ver");
    await writeFile(path.join(src, "Minha Tarja.html"), HF('<img src="img/logo.png"><link rel="stylesheet" href="css/estilo.css">'));
    const a = await importAnimationFile(path.join(src, "Minha Tarja.html"), opts(dest));
    expect(a).toMatchObject({ kind: "hyperframes", name: "Minha Tarja", entry: path.join(dest, "Minha Tarja", "index.html") });
    const files = async (d: string): Promise<string[]> =>
      (await readdir(d, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(d, path.join(e.parentPath, e.name)).split(path.sep).join("/")).sort();
    expect(await files(a.folder)).toEqual(["css/estilo.css", "css/fonts/x.woff2", "img/logo.png", "index.html"]);
    expect(await checkAnimationFolder(a.folder)).toEqual([]);
    // Outside its folder, or missing: refused, nothing written.
    await writeFile(path.join(src, "fora.html"), HF('<img src="../segredo.png">'));
    await expect(importAnimationFile(path.join(src, "fora.html"), opts(dest))).rejects.toThrow(/\.\.\/segredo\.png/);
    await writeFile(path.join(src, "falta.html"), HF('<img src="img/nao-tem.png">'));
    await expect(importAnimationFile(path.join(src, "falta.html"), opts(dest))).rejects.toThrow(t("animImport.missing", { list: "img/nao-tem.png" }));
    expect((await readdir(dest)).sort()).toEqual(["Minha Tarja"]);
  });

  it("Remotion: the picked script with the modules it imports and its public/ files, from the project root (package.json)", async () => {
    const proj = path.join(dir, "meu-projeto-remotion");
    await cp(FIXTURE, proj, { recursive: true });
    await rm(path.join(proj, "remotion.chris.json"));
    await writeFile(path.join(proj, "package.json"), `{ "dependencies": { "remotion": "4" } }`);
    await writeFile(path.join(proj, "public", "nao-usado.mp4"), "x");
    await mkdir(path.join(proj, "node_modules", "remotion"), { recursive: true });
    await writeFile(path.join(proj, "node_modules", "remotion", "index.js"), "");
    // The entry that registers the root.
    const a = await importAnimationFile(path.join(proj, "src", "index.ts"), opts(dest));
    expect(a).toMatchObject({ kind: "remotion", name: "index" });
    expect(JSON.parse(await readFile(a.entry, "utf8"))).toEqual({ entry: "src/index.ts", composition: "" });
    expect((await readdir(path.join(a.folder, "src"))).sort()).toEqual(["Root.tsx", "Tarja.tsx", "index.ts"]);
    expect(await readdir(path.join(a.folder, "public"))).toEqual(["bip.mp3"]);
    expect(existsSync(path.join(a.folder, "node_modules"))).toBe(false);
    expect(existsSync(path.join(a.folder, "package.json"))).toBe(false);
    // A component: a generated entry next to it.
    const b = await importAnimationFile(path.join(proj, "src", "Tarja.tsx"), opts(dest));
    expect(JSON.parse(await readFile(b.entry, "utf8"))).toEqual({ entry: "src/index.tsx", composition: "" });
    expect(await readFile(path.join(b.folder, "src", "index.tsx"), "utf8")).toContain('import { Tarja as Exported } from "./Tarja";');
    expect(await readdir(path.join(b.folder, "public"))).toEqual(["bip.mp3"]);
    expect(await checkAnimationFolder(b.folder)).toEqual([]);
    // A folder's remotion.chris.json: the whole folder.
    const c = await importAnimationFile(path.join(FIXTURE, "remotion.chris.json"), opts(dest));
    expect(c).toMatchObject({ kind: "remotion", name: "remotion-tarja" });
    // An import outside the project: refused.
    await writeFile(path.join(proj, "src", "Fora.tsx"), `import { AbsoluteFill } from "remotion";\nimport { x } from "../../segredo";\nexport default () => <AbsoluteFill>{x}</AbsoluteFill>;\n`);
    await expect(importAnimationFile(path.join(proj, "src", "Fora.tsx"), opts(dest))).rejects.toThrow(/\.\.\/\.\.\/segredo/);
  });
});

describe("importing animations in the editor", () => {
  let dir: string;
  let srv: RunningServer;
  const snap = async () => (await (await fetch(srv.url + "/api/project")).json()) as ProjectSnapshot;
  const upload = (name: string, body: string) => fetch(`${srv.url}/api/upload?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body });

  beforeAll(async () => {
    dir = await freshDir("anim-import-editor");
    const file = await makeSample(dir, { long: false });
    srv = await startServer({ projectFile: file, port: 0, log: false, renderHyperframes: false });
  }, 60_000);
  afterAll(async () => {
    await srv?.close();
  });

  it("a dropped Remotion script becomes an animation asset in animations/<name>/ (the app's language) (compiled and probed)", async () => {
    const r = await upload("Caixa.tsx", COMPONENT);
    expect(r.status).toBe(201);
    const { ids, folder } = (await r.json()) as { ids: string[]; folder: string };
    expect(folder).toBe("animations/Caixa");
    const s = await snap();
    expect(s.project.assets.find((a) => a.id === ids[0])).toMatchObject({ type: "remotion", path: path.join("animations", "Caixa", "remotion.chris.json"), name: "Caixa" });
    expect(s.media[ids[0]]).toMatchObject({ width: 1080, height: 1920, duration: 5 });
    const files = (await (await fetch(`${srv.url}/api/assets/${ids[0]}/files`)).json()) as { folder: string; own: boolean; files: { path: string }[]; problems: string[] };
    expect(files).toMatchObject({ folder: "animations/Caixa", own: true, problems: [] });
    expect(files.files.map((f) => f.path)).toEqual(["remotion.chris.json", "src/Caixa.tsx", "src/index.tsx"]);
  }, 60_000);

  it("a dropped HyperFrames page too; a malicious script is refused and leaves nothing behind", async () => {
    const r = await upload("Tarja.html", HF());
    expect(r.status).toBe(201);
    expect((await snap()).project.assets.find((a) => a.type === "hyperframes")).toMatchObject({ path: path.join("animations", "Tarja", "index.html") });
    const evil = await upload("../../evil.tsx", `import { execSync } from "child_process"; import "remotion"; execSync("rm -rf /"); export default () => null;`);
    expect(evil.status).toBe(400);
    expect(((await evil.json()) as { error: string }).error).toBe(t("animImport.nodeModule", { name: "child_process" }));
    expect((await readdir(path.join(dir, "animations"))).sort()).toEqual(["Caixa", "Tarja"]);
    expect(existsSync(path.join(dir, "..", "evil"))).toBe(false);
  });

  it("an animation folder picked on this computer is checked and copied", async () => {
    const src = path.join(dir, "..", "anim-import-editor-fora", "tarja-rm");
    await cp(FIXTURE, src, { recursive: true });
    const r = await fetch(srv.url + "/api/animations/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: src }) });
    expect(r.status).toBe(201);
    expect(((await r.json()) as { folder: string }).folder).toBe("animations/tarja-rm");
    expect((await snap()).project.assets.find((a) => a.name === "tarja-rm")).toMatchObject({ type: "remotion" });
    const bad = await fetch(srv.url + "/api/animations/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: path.join(dir, "Exemplo.chris") }) });
    expect(bad.status).toBe(400);
  }, 60_000);
});
