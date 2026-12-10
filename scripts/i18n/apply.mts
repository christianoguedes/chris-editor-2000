// usage: apply.mts <file> <area> <tsv>   tsv lines: id|key|en|es|zh   (pt = the original text)
//   id may be "12=other.key" to reuse an existing key; "12,14" applies the same message to several ids.
import { extract, type Cand } from "./lib.mts";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [file, area, tsv] = process.argv.slice(2);
const ROOT = "/home/user/ccut-next";
const { cands, text } = extract(file);
const byId = new Map(cands.map((c) => [c.id, c]));
const MSG_DIR = path.join(ROOT, "src/i18n/messages");
const esc = (s: string) => JSON.stringify(s);
const fileOf = (a: string) => path.join(MSG_DIR, `${a}.ts`);
const EMPTY = `import type { Msgs } from "./types.js";\n\nexport default {\n} satisfies Msgs;\n`;
const allMsgs = () => {
  let all = "";
  for (const f of readdirSync(MSG_DIR)) all += readFileSync(path.join(MSG_DIR, f), "utf8");
  return all + Object.values(pending).flat().join("\n");
};
const pending: Record<string, string[]> = {};
const chosen = new Map<number, { key: string }>();
const unescape = (s: string) => s.replace(/\\\|/g, "|").replace(/\\n/g, "\n");
for (const raw of readFileSync(tsv, "utf8").split("\n")) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  const parts = line.split(/(?<!\\)\|/);
  const idsPart = parts[0];
  if (idsPart.includes("=")) {
    const [ids, key] = idsPart.split("=");
    for (const id of ids.split(",")) chosen.set(Number(id), { key });
    continue;
  }
  const ids = idsPart.split(",").map(Number);
  const [k0, en, es, zh] = parts.slice(1).map(unescape);
  const [k, rename] = k0.split("@");
  const key = k.includes(".") ? k : `${area}.${k}`;
  const c = byId.get(ids[0]);
  if (!c) throw new Error(`no candidate ${ids[0]} in ${file}`);
  if (rename) {
    const names = rename.split(",");
    for (const id of ids) {
      const cc = byId.get(id)!;
      cc.params.forEach((p, i) => {
        if (names[i]) {
          cc.pt = cc.pt.replace(`{${p.name}}`, `{${names[i]}}`);
          p.name = names[i];
        }
      });
    }
  }
  const want = new Set([...c.pt.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
  for (const txt of [en, es, zh]) for (const m of txt.matchAll(/\{(\w+)\}/g)) if (!want.has(m[1])) throw new Error(`placeholder {${m[1]}} not in "${c.pt}" (${key})`);
  if (en === undefined || es === undefined || zh === undefined) throw new Error(`bad line: ${line}`);
  for (const id of ids) chosen.set(id, { key });
  if (allMsgs().includes(`${esc(key)}:`)) {
    if (!allMsgs().includes(`${esc(key)}: { en: ${esc(en)}`)) throw new Error(`key exists with other text: ${key}`);
    continue;
  }
  const a = key.split(".")[0];
  (pending[a] ??= []).push(`  ${esc(key)}: { en: ${esc(en)}, pt: ${esc(c.pt)}, es: ${esc(es)}, zh: ${esc(zh)} },`);
}
const sel = cands.filter((c) => chosen.has(c.id));
for (const c of sel) {
  const names = [...c.pt.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  void names;
}
function render(start: number, end: number): string {
  let out = "";
  let pos = start;
  for (const c of sel) {
    if (c.start < pos || c.end > end || c.start < start) continue;
    out += text.slice(pos, c.start);
    const key = chosen.get(c.id)!.key;
    const ps = c.params.map((p) => `${p.name}: ${render(p.start, p.end)}`);
    out += ps.length ? `t(${esc(key)}, { ${ps.join(", ")} })` : `t(${esc(key)})`;
    pos = c.end;
  }
  return out + text.slice(pos, end);
}
let result = render(0, text.length);
if (sel.length && !/import \{[^}]*\bt\b[^}]*\} from "[^"]*i18n\/index\.js"/.test(result)) {
  let rel = path.relative(path.dirname(file), path.join(ROOT, "src/i18n/index.js")).split(path.sep).join("/");
  if (!rel.startsWith(".")) rel = "./" + rel;
  const imports = [...result.matchAll(/^import [^;]*;$/gms)];
  const last = imports.at(-1);
  const at = last ? last.index! + last[0].length : 0;
  result = result.slice(0, at) + `\nimport { t } from "${rel}";` + result.slice(at);
}
writeFileSync(file, result);
for (const [a, lines] of Object.entries(pending)) {
  const f = fileOf(a);
  let cur = existsSync(f) ? readFileSync(f, "utf8") : EMPTY;
  cur = cur.replace(/\n\} satisfies Msgs;\n$/, `\n${lines.join("\n")}\n} satisfies Msgs;\n`);
  writeFileSync(f, cur);
  const idx = path.join(MSG_DIR, "index.ts");
  let it = readFileSync(idx, "utf8");
  const ident = a.replace(/-(\w)/g, (_, c) => c.toUpperCase()) + "Msgs";
  if (!it.includes(`from "./${a}.js"`)) {
    it = it.replace(/(import commonMsgs from "\.\/common\.js";)/, `$1\nimport ${ident} from "./${a}.js";`).replace("  ...commonMsgs,\n", `  ...commonMsgs,\n  ...${ident},\n`);
    writeFileSync(idx, it);
  }
}
const missing = cands.filter((c) => !chosen.has(c.id)).map((c) => `${c.id}`);
console.log(`${file}: ${sel.length} replaced, ${Object.values(pending).flat().length} new messages; left: ${missing.join(",")}`);
