// usage: tests.mts <test files…>
// Replaces Portuguese UI texts in tests with t("key", params): whole string
// literals equal to a message's pt text (placeholders matched), and texts
// inside selectors (has-text('…'), text=…, aria-label="…", hasText).
// Prints what it could not decide.
import ts from "typescript";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MESSAGES } from "../../src/i18n/messages/index.js";

const msgs = MESSAGES as Record<string, { en: string; pt: string }>;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const compiled = Object.entries(msgs)
  .filter(([k, m]) => m.pt.trim() && !/\.(one|other)$/.test(k))
  .map(([k, m]) => {
    const names: string[] = [];
    const re = new RegExp(`^${m.pt.split(/(\{\w+\})/).map((p) => { const mm = /^\{(\w+)\}$/.exec(p); if (mm) { names.push(mm[1]); return "(.+?)"; } return esc(p); }).join("")}$`, "s");
    return { k, m, re, names };
  });

/** The t(...) expression for a text, or null (no match / ambiguous). */
function lookup(text: string): string | null | "ambiguous" {
  if (!/[A-Za-zÀ-ÿ]{2,}/.test(text)) return null;
  const exact = compiled.filter((c) => !c.names.length && c.m.pt === text);
  const pick = (list: typeof compiled, render: (c: (typeof compiled)[0]) => string) => {
    const outs = new Set(list.map((c) => c.m.en));
    if (outs.size > 1) return "ambiguous" as const;
    // Prefer common.* keys, then the shortest key.
    const c = [...list].sort((a, b) => Number(!a.k.startsWith("common.")) - Number(!b.k.startsWith("common.")) || a.k.length - b.k.length)[0];
    return render(c);
  };
  if (exact.length) return pick(exact, (c) => `t(${JSON.stringify(c.k)})`);
  // Placeholders: only messages with enough fixed text ("{n} de {length}" would match anything).
  const withParams = compiled.filter((c) => c.names.length && c.m.pt.replace(/\{\w+\}/g, "").replace(/[^A-Za-zÀ-ÿ]/g, "").length >= 8 && c.re.test(text));
  if (withParams.length === 1) {
    const c = withParams[0];
    const mm = c.re.exec(text)!;
    const params = c.names.map((n, i) => `${n}: ${JSON.stringify(mm[i + 1])}`).join(", ");
    return `t(${JSON.stringify(c.k)}, { ${params} })`;
  }
  return withParams.length ? "ambiguous" : null;
}

const SELECTOR_PARTS = [/(has-text\((['"]))(.+?)(\2\))/g, /(aria-label=(["']))(.+?)(\2)/g, /(^text=)()(.+)()$/g, /(data-tip=(["']))(.+?)(\2)/g];

// Optional: only these lines (file:line, from the failures of a test run).
const onlyLines = process.env.LINES ? new Set(readFileSync(process.env.LINES, "utf8").split("\n").filter(Boolean).map((l) => l.replace(/^.*\//, ""))) : null;

const SELECTOR_CALLS = new Set(["locator", "click", "dblclick", "hover", "waitForSelector", "textContent", "innerText", "isVisible", "count", "getByText", "getByRole", "$", "$$", "check", "selectOption", "inputValue"]);
const MATCHERS = new Set(["expect", "poll", "toBe", "toEqual", "toContain", "toMatch", "toMatchObject", "toThrow", "toStrictEqual", "rejects", "arrayContaining", "objectContaining", "stringContaining"]);
/** In an assertion or a selector (not test data)? */
function inCheck(n: ts.Node): boolean {
  for (let p = n.parent, child: ts.Node = n; p; child = p, p = p.parent) {
    if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "hasText") return true;
    if (ts.isCallExpression(p)) {
      const callee = p.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
      if (MATCHERS.has(name) && p.arguments.includes(child as ts.Expression)) return true;
      if (SELECTOR_CALLS.has(name) && p.arguments[0] === child) return true;
      if (["join", "resolve", "writeFile", "writeFileSync", "mkdir", "fill", "type", "press", "push"].includes(name)) return false;
    }
    if (ts.isArrowFunction(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p)) return false;
  }
  return false;
}

for (const file of process.argv.slice(2)) {
  const text = readFileSync(file, "utf8");
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const edits: { start: number; end: number; out: string }[] = [];
  const notes: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !ts.isImportDeclaration(n.parent) && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n)) {
      const s = n.text;
      const line = src.getLineAndCharacterOfPosition(n.getStart()).line + 1;
      if (onlyLines && !onlyLines.has(`${path.basename(file)}:${line}`)) return ts.forEachChild(n, visit);
      if (!onlyLines && !inCheck(n)) return ts.forEachChild(n, visit);
      const whole = lookup(s);
      if (whole === "ambiguous") notes.push(`${line}: ambiguous "${s}"`);
      else if (whole) edits.push({ start: n.getStart(), end: n.getEnd(), out: whole });
      else {
        let out = s;
        let changed = false;
        for (const re of SELECTOR_PARTS) {
          out = out.replace(re, (all, a: string, _q: string, inner: string, b: string) => {
            const r = lookup(inner);
            if (!r || r === "ambiguous") return all;
            changed = true;
            return `${a}\${${r}}${b}`;
          });
        }
        if (changed) edits.push({ start: n.getStart(), end: n.getEnd(), out: "`" + out.replace(/`/g, "\\`").replace(/\$(?!\{t\()/g, "\\$") + "`" });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  let out = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.out + out.slice(e.end);
  if (edits.length && !/import \{[^}]*\bt\b[^}]*\} from "\.\.\/src\/i18n\/index\.js"/.test(out)) {
    const lastImport = [...out.matchAll(/^import .*;$/gm)].pop()!;
    const at = lastImport.index! + lastImport[0].length;
    out = `${out.slice(0, at)}\nimport { t } from "../src/i18n/index.js";${out.slice(at)}`;
  }
  writeFileSync(file, out);
  console.log(`${path.basename(file)}: ${edits.length} replaced`);
  for (const n of notes) console.log("  " + n);
}
