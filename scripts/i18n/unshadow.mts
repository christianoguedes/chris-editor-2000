// Renames local variables/parameters named `t` (or `tn`) that shadow the i18n import, in the given files.
import ts from "typescript";
import { readFileSync, writeFileSync } from "node:fs";

for (const file of process.argv.slice(2)) {
  let text = readFileSync(file, "utf8");
  for (;;) {
    const host: ts.LanguageServiceHost = {
      getScriptFileNames: () => [file],
      getScriptVersion: () => "1",
      getScriptSnapshot: (f) => (f === file ? ts.ScriptSnapshot.fromString(text) : ts.sys.fileExists(f) ? ts.ScriptSnapshot.fromString(ts.sys.readFile(f)!) : undefined),
      getCurrentDirectory: () => process.cwd(),
      getCompilationSettings: () => ({ allowJs: false, noResolve: true }),
      getDefaultLibFileName: ts.getDefaultLibFilePath,
      fileExists: ts.sys.fileExists,
      readFile: ts.sys.readFile,
    };
    const ls = ts.createLanguageService(host);
    const src = ls.getProgram()!.getSourceFile(file)!;
    let target: ts.Identifier | undefined;
    const visit = (n: ts.Node) => {
      if (target) return;
      if ((ts.isParameter(n) || ts.isVariableDeclaration(n) || ts.isBindingElement(n)) && ts.isIdentifier(n.name) && (n.name.text === "t" || n.name.text === "tn")) {
        if (!(ts.isVariableDeclaration(n) && n.parent.parent && ts.isVariableStatement(n.parent.parent) && n.parent.parent.parent === src)) target = n.name;
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
    if (!target) break;
    const locs = ls.findRenameLocations(file, target.getStart(src), false, false, { providePrefixAndSuffixTextForRename: true }) ?? [];
    const base = target.text === "t" ? "tt" : "tnn";
    let nn = base;
    for (let k = 2; new RegExp(`\\b${nn}\\b`).test(text); k++) nn = `${base}${k}`;
    for (const l of [...locs].sort((a, b) => b.textSpan.start - a.textSpan.start)) {
      text = text.slice(0, l.textSpan.start) + (l.prefixText ?? "") + nn + (l.suffixText ?? "") + text.slice(l.textSpan.start + l.textSpan.length);
    }
    if (!locs.length) throw new Error(`cannot rename in ${file}`);
  }
  // calls of the i18n t() inside the shadowed scope were renamed with it: they take a string key.
  writeFileSync(file, text.replace(/\btt\d*\("/g, 't("').replace(/\btnn\d*\("/g, 'tn("'));
}
