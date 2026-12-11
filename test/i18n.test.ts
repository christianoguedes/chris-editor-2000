import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fmtNumber, getLocale, LOCALES, resolveLocale, setLocale, t, tIn, tn } from "../src/i18n/index.js";
import { MESSAGES } from "../src/i18n/messages/index.js";
import { systemLanguages } from "../src/server/locale.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("i18n", () => {
  const entries = Object.entries(MESSAGES) as [string, { en: string; pt: string; es: string; zh: string }][];

  it("every message has the four languages, with the same placeholders", () => {
    const problems: string[] = [];
    for (const [key, m] of entries) {
      for (const f of ["en", "pt", "es", "zh"] as const) {
        if (typeof m[f] !== "string" || (!m[f].trim() && m.pt.trim())) problems.push(`${key}: ${f} is empty`);
        else if (placeholders(m[f]).join() !== placeholders(m.en).join()) problems.push(`${key}: ${f} has {${placeholders(m[f])}} but en has {${placeholders(m.en)}}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("plurals come in pairs and keys are unique across the message files", () => {
    const keys = new Set(entries.map(([k]) => k));
    for (const k of keys) {
      if (k.endsWith(".one")) expect(keys.has(k.replace(/\.one$/, ".other")), k).toBe(true);
    }
    // A key defined in two files would silently lose one of them in the spread.
    const dir = path.join(ROOT, "src/i18n/messages");
    const seen = new Map<string, string>();
    const dup: string[] = [];
    for (const f of readdirSync(dir)) {
      for (const m of readFileSync(path.join(dir, f), "utf8").matchAll(/^\s+"([\w.]+)":\s*\{/gm)) {
        if (seen.has(m[1])) dup.push(`${m[1]} (${seen.get(m[1])}, ${f})`);
        seen.set(m[1], f);
      }
    }
    expect(dup).toEqual([]);
  });

  it("every key used in the code exists", () => {
    const missing = new Set<string>();
    const walk = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ts|cts|html)$/.test(e.name) ? [path.join(d, e.name)] : []));
    for (const f of [...walk(path.join(ROOT, "src")), ...walk(path.join(ROOT, "web/src")), path.join(ROOT, "web/index.html"), path.join(ROOT, "web/onboarding.html"), path.join(ROOT, "web/drive.html"), path.join(ROOT, "electron/start.html")]) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/data-i18n(?:-[a-z-]+)?="([\w.]+)"/g)) if (!(m[1] in MESSAGES)) missing.add(`${m[1]} (${path.relative(ROOT, f)})`);
    }
    expect([...missing]).toEqual([]);
  });

  it("t, tn and number formats follow the language", () => {
    const before = getLocale();
    try {
      setLocale("pt-BR");
      expect(t("common.cancel")).toBe("Cancelar");
      expect(tn("common.files", 1)).toMatch(/^1 /);
      expect(fmtNumber(1234.5)).toBe("1.234,5");
      setLocale("zh-CN");
      expect(t("common.cancel")).toBe("取消");
      setLocale("en-US");
      expect(t("common.cancel")).toBe("Cancel");
      expect(fmtNumber(1234.5)).toBe("1,234.5");
      expect(tIn("es", "common.cancel")).toBe("Cancelar");
    } finally {
      setLocale(before);
    }
  });

  it("chooses the language from the setting or the system", () => {
    expect(resolveLocale("pt-BR", ["en-US"])).toBe("pt-BR");
    expect(resolveLocale("auto", ["fr-FR", "es-MX"])).toBe("es");
    expect(resolveLocale("auto", ["zh-Hans-CN"])).toBe("zh-CN");
    expect(resolveLocale("auto", ["pt_PT"])).toBe("pt-BR");
    expect(resolveLocale("auto", ["de-DE"])).toBe("en-US");
    expect(systemLanguages({ CHRISCUT_SYSTEM_LANGS: "es-ES,en", LANG: "pt_BR.UTF-8" })[0]).toBe("es-ES");
    expect(LOCALES.map((l) => l.id)).toEqual(["en-US", "pt-BR", "es", "zh-CN"]);
  });
});

describe("i18n: calls in the code", () => {
  it("every t()/tn() call names an existing key and passes exactly its placeholders", async () => {
    const ts = (await import("typescript")).default;
    const walk = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ts|cts)$/.test(e.name) && !e.name.endsWith(".d.ts") ? [path.join(d, e.name)] : []));
    const msgs = MESSAGES as Record<string, { en: string }>;
    const problems: string[] = [];
    for (const f of [...walk(path.join(ROOT, "src")), ...walk(path.join(ROOT, "web/src"))]) {
      if (f.includes(`${path.sep}i18n${path.sep}`)) continue;
      const src = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true);
      const where = (n: import("typescript").Node) => `${path.relative(ROOT, f)}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
      const visit = (n: import("typescript").Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ["t", "tn", "tr"].includes(n.expression.text) && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) {
          const plural = n.expression.text === "tn";
          const key = n.arguments[0].text;
          const msg = plural ? msgs[`${key}.other`] : msgs[key];
          if (!msg) problems.push(`${where(n)}: no message "${key}"`);
          else {
            const want = new Set(placeholders(msg.en));
            if (plural) want.delete("n");
            if (plural && msgs[`${key}.one`]) for (const p of placeholders(msgs[`${key}.one`].en)) if (p !== "n") want.add(p);
            const arg = n.arguments[plural ? 2 : 1];
            if (arg && !ts.isObjectLiteralExpression(arg)) return ts.forEachChild(n, visit); // built elsewhere: not checked
            const given = new Set<string>();
            for (const p of arg && ts.isObjectLiteralExpression(arg) ? arg.properties : []) {
              if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) given.add(p.name.text);
              else return ts.forEachChild(n, visit); // spread: not checked
            }
            const a = [...want].sort().join();
            const b = [...given].sort().join();
            if (a !== b) problems.push(`${where(n)}: "${key}" wants {${a}} but gets {${b}}`);
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(src);
    }
    expect(problems).toEqual([]);
  });

  it("the server and core read their texts at call time, never into a module constant (they would miss a language change)", async () => {
    const ts = (await import("typescript")).default;
    const walk = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ts|cts)$/.test(e.name) && !e.name.endsWith(".d.ts") ? [path.join(d, e.name)] : []));
    const problems: string[] = [];
    for (const f of walk(path.join(ROOT, "src"))) {
      if (f.includes(`${path.sep}i18n${path.sep}`)) continue;
      const src = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true);
      const eager = (n: import("typescript").Node): import("typescript").Node | undefined => {
        if (ts.isFunctionLike(n)) return undefined;
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ["t", "tn"].includes(n.expression.text)) return n;
        return ts.forEachChild(n, eager);
      };
      for (const st of src.statements) {
        if (!ts.isVariableStatement(st)) continue;
        for (const d of st.declarationList.declarations) {
          const hit = d.initializer && eager(d.initializer);
          if (hit) problems.push(`${path.relative(ROOT, f)}:${src.getLineAndCharacterOfPosition(hit.getStart()).line + 1}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
