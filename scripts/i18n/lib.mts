import ts from "typescript";
import { readFileSync } from "node:fs";

export interface Cand { id: number; start: number; end: number; line: number; pt: string; params: { name: string; start: number; end: number }[]; tpl: boolean }

const SKIP_PROPS = new Set(["class", "id", "type", "name", "value", "role", "href", "rel", "target", "autocomplete", "style", "src", "for", "cls", "method", "accept", "mode", "inputmode", "viewBox", "d", "fill", "stroke", "op", "kind", "status", "state", "event", "icon", "ico", "tag", "dir", "lang", "loading", "preload", "crossorigin", "draggable", "contenteditable", "spellcheck", "wrap", "pattern", "step", "min", "max", "accesskey", "tabindex", "path", "file", "url", "key", "provider", "env", "category", "source", "via"]);
const SKIP_CALLS = new Set(["addEventListener", "removeEventListener", "querySelector", "querySelectorAll", "getElementById", "closest", "add", "remove", "toggle", "contains", "setAttribute", "getAttribute", "removeAttribute", "hasAttribute", "inlineIcon", "setIcon", "icon", "t", "tn", "require", "import", "createElement", "matchMedia", "getItem", "setItem", "removeItem", "fetch", "req", "get", "post", "put", "delete", "use", "all", "on", "once", "emit", "send", "invoke", "handle", "join", "resolve", "split", "replace", "startsWith", "endsWith", "includes", "indexOf", "test", "exec", "match", "padStart", "toFixed", "spawn", "execFile", "execFileSync", "has", "set", "debug", "log", "warn", "info", "error", "trace", "postMessage", "dispatchEvent", "Event", "CustomEvent", "RegExp", "selectOption", "locator", "waitForSelector", "click", "fill", "press", "evaluate", "readFile", "writeFile", "mkdir", "stat", "rm", "existsSync", "assertNever", "normalize", "extname", "basename", "dirname", "relative", "sep", "env", "Symbol", "describe", "it", "ws", "keyOf", "cssVar", "getPropertyValue", "setProperty", "toLocaleString", "toLocaleDateString", "toLocaleTimeString", "Intl", "Date", "encodeURIComponent", "toHaveAttribute", "parse", "stringify"]);

export function isHuman(s: string): boolean {
  const plain = s.replace(/\{\w+\}/g, " ");
  if (!/[A-Za-zÀ-ÿ]{2,}/.test(plain)) return false;
  if (/^(https?:|\/|\.\/|\.\.\/|#|\.[a-z]|[a-z]+:\/\/)/.test(s)) return false;
  if (/^[a-z0-9_-]+$/.test(s)) return false; // identifiers, css classes, event names
  if (/^[a-z][a-zA-Z0-9]*$/.test(s)) return false;
  if (/^[\w-]+(\.[\w-]+)+$/.test(s)) return false; // file names, dotted keys
  if (/^[.#]?[\w-]+([ >.#:\[\]=",'-]+[\w-]*)*$/.test(s) && !/[A-ZÀ-ÿ]/.test(s) && !/ (de|da|do|e|o|a|para|com|um|uma|no|na|em|que|não|se|por) /.test(` ${s} `)) return false;
  if (/^[A-Z0-9_]+$/.test(s)) return false; // CONSTANTS, env vars
  if (/=>|function\s*\(|;\s*$/.test(s)) return false;
  if (/^(application|text|image|video|audio)\//.test(s)) return false;
  return true;
}

function callName(e: ts.Expression): string | undefined {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return undefined;
}

function paramName(e: ts.Expression, src: ts.SourceFile): string {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  if (ts.isCallExpression(e)) {
    const n = callName(e.expression);
    if (n && !["fmtTime", "String", "Math", "round", "toFixed", "join", "slice", "map", "length"].includes(n)) return n;
    if (e.arguments[0]) return paramName(e.arguments[0], src);
  }
  if (ts.isNonNullExpression(e) || ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) return paramName(e.expression, src);
  if (ts.isElementAccessExpression(e)) return paramName(e.expression, src);
  if (ts.isBinaryExpression(e)) return paramName(e.left, src);
  if (ts.isConditionalExpression(e)) return paramName(e.condition, src);
  return "";
}

export function extract(file: string): { cands: Cand[]; text: string } {
  const text = readFileSync(file, "utf8");
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const cands: Cand[] = [];
  const skip = (n: ts.Node): boolean => {
    const p = n.parent;
    if (!p) return true;
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p) || ts.isLiteralTypeNode(p) || ts.isImportTypeNode(p)) return true;
    if (ts.isPropertyAssignment(p) && p.name === n) return true;
    if (ts.isPropertyAssignment(p)) {
      const nm = ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : "";
      if (SKIP_PROPS.has(nm) || (nm.startsWith("data-") && nm !== "data-tip") || nm === "aria-hidden") return true;
    }
    if (ts.isPropertyDeclaration(p) && p.name === n) return true;
    if (ts.isElementAccessExpression(p) && p.argumentExpression === n) return true;
    if (ts.isCaseClause(p)) return true;
    if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InKeyword].includes(p.operatorToken.kind)) return true;
    if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.arguments) {
      const nm = callName(p.expression);
      if (nm && SKIP_CALLS.has(nm)) return true;
      if ((nm === "h" || nm === "iconButton") && p.arguments[0] === n) return true;
      if (p.expression.getText(src).startsWith("console.")) return true;
    }
    // inside a type
    for (let a: ts.Node | undefined = p; a; a = a.parent) if (ts.isTypeNode(a) && !ts.isTypeQueryNode(a)) return true;
    return false;
  };
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      if (!skip(n) && isHuman(n.text)) cands.push({ id: 0, start: n.getStart(src), end: n.end, line: src.getLineAndCharacterOfPosition(n.getStart(src)).line + 1, pt: n.text, params: [], tpl: false });
    } else if (ts.isTemplateExpression(n)) {
      if (!skip(n)) {
        let pt = n.head.text;
        const params: Cand["params"] = [];
        const used = new Set<string>();
        n.templateSpans.forEach((sp, i) => {
          let nm = paramName(sp.expression, src) || `p${i}`;
          if (/^(t|tn|s|e|x|i|k|v|n)$/.test(nm) && nm !== "n") nm = nm === "t" ? "time" : `${nm}${i}`;
          while (used.has(nm)) nm += "2";
          used.add(nm);
          params.push({ name: nm, start: sp.expression.getStart(src), end: sp.expression.end });
          pt += `{${nm}}` + sp.literal.text;
        });
        if (isHuman(pt.replace(/\{\w+\}/g, ""))) cands.push({ id: 0, start: n.getStart(src), end: n.end, line: src.getLineAndCharacterOfPosition(n.getStart(src)).line + 1, pt, params, tpl: true });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  cands.sort((a, b) => a.start - b.start).forEach((c, i) => (c.id = i + 1));
  return { cands, text };
}
