/**
 * Type checking and completions for a Remotion animation's code (the "Código"
 * panel): a TypeScript language service over the folder's scripts, with the
 * text being edited in place of the file on disk. TypeScript and React's types
 * come from the Remotion install (the kit), never from the app; the code is
 * only analyzed here, never run.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, statSync, type Dirent } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type * as TS from "typescript";

type Ts = typeof TS;

export interface TypeDiagnostic {
  /** 1-based line, 0-based column. */
  line: number;
  column: number;
  /** End of the range (same convention). */
  endLine: number;
  endColumn: number;
  text: string;
  severity: "error" | "warning" | "info";
}

export interface CompletionResult {
  /** Offset where the word being completed starts. */
  from: number;
  options: { label: string; type: string; detail?: string }[];
}

const SCRIPT = /\.(tsx?|jsx?|mts|cts|mjs|cjs)$/i;
const MAX_FILES = 300;
/** Imports of files esbuild bundles as assets: typed as their URL. */
const ASSETS_DTS = `${["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "mp3", "wav", "ogg", "m4a", "aac", "mp4", "webm", "mov", "ttf", "otf", "woff", "woff2", "json5"]
  .map((e) => `declare module "*.${e}" { const url: string; export default url; }`)
  .join("\n")}\ndeclare module "*.css";\n`;

function loadTs(kit: string): Ts | null {
  try {
    return createRequire(path.join(kit, "package.json"))("typescript") as Ts;
  } catch {
    return null;
  }
}

class Project {
  private versions = new Map<string, number>();
  private overlay = new Map<string, string>();
  private files: string[] = [];
  private listed = 0;
  readonly service: TS.LanguageService;
  private readonly assets: string;

  constructor(
    private readonly ts: Ts,
    private readonly root: string,
    private readonly kit: string,
  ) {
    this.assets = path.join(root, "__chris_assets__.d.ts");
    const mods = path.join(kit, "node_modules");
    const options: TS.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.ReactJSX,
      lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
      strict: true,
      noEmit: true,
      allowJs: true,
      checkJs: false,
      skipLibCheck: true,
      esModuleInterop: true,
      resolveJsonModule: true,
      allowImportingTsExtensions: true,
      isolatedModules: true,
      types: [],
      typeRoots: [path.join(mods, "@types")],
      // The folder has no node_modules: Remotion, React and their types are the kit's.
      baseUrl: root,
      // Types first: "react/jsx-runtime" is React's JavaScript in node_modules, its types are in @types/react.
      paths: { "*": [path.join(mods, "@types", "*"), path.join(mods, "*")] },
      // React.FC and the like without importing React, as Remotion's templates write them.
      allowUmdGlobalAccess: true,
    };
    const host: TS.LanguageServiceHost = {
      getCompilationSettings: () => options,
      getScriptFileNames: () => [...this.scripts(), this.assets],
      getScriptVersion: (f) => String(this.versions.get(path.resolve(f)) ?? this.mtime(f)),
      getScriptSnapshot: (f) => {
        const text = this.read(f);
        return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
      },
      getCurrentDirectory: () => root,
      getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
      fileExists: (f) => path.resolve(f) === this.assets || this.overlay.has(path.resolve(f)) || ts.sys.fileExists(f),
      readFile: (f) => this.read(f),
      readDirectory: ts.sys.readDirectory,
      directoryExists: ts.sys.directoryExists,
      getDirectories: ts.sys.getDirectories,
      realpath: ts.sys.realpath,
      useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    };
    this.service = ts.createLanguageService(host, ts.createDocumentRegistry());
  }

  private mtime(f: string): number {
    try {
      return statSync(f).mtimeMs;
    } catch {
      return 0;
    }
  }

  private read(f: string): string | undefined {
    const abs = path.resolve(f);
    if (abs === this.assets) return ASSETS_DTS;
    const o = this.overlay.get(abs);
    if (o !== undefined) return o;
    try {
      return readFileSync(abs, "utf8");
    } catch {
      return undefined;
    }
  }

  /** The folder's scripts (listed again every few seconds): no dot folders, dependencies or links. */
  private scripts(): string[] {
    if (Date.now() - this.listed < 3000) return this.files;
    const out: string[] = [];
    const walk = (dir: string, depth: number) => {
      let list: Dirent[] = [];
      try {
        list = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const d of list) {
        if (d.name.startsWith(".") || d.name === "node_modules" || d.isSymbolicLink() || out.length >= MAX_FILES) continue;
        const full = path.join(dir, d.name);
        if (d.isDirectory() && depth < 6) walk(full, depth + 1);
        else if (d.isFile() && SCRIPT.test(d.name)) out.push(full);
      }
    };
    walk(this.root, 0);
    for (const f of this.overlay.keys()) if (!out.includes(f)) out.push(f);
    this.files = out;
    this.listed = Date.now();
    return out;
  }

  /** The editor's text of `file` (absolute) in place of the one on disk. */
  setText(file: string, text: string): void {
    const abs = path.resolve(file);
    // One open file at a time: the others go back to their saved version.
    for (const f of [...this.overlay.keys()]) {
      if (f === abs) continue;
      this.overlay.delete(f);
      this.versions.set(f, (this.versions.get(f) ?? 0) + 1);
    }
    if (this.overlay.get(abs) === text) return;
    this.overlay.set(abs, text);
    this.versions.set(abs, (this.versions.get(abs) ?? 0) + 1);
    if (!this.files.includes(abs)) this.listed = 0;
  }
}

/** Language services by animation folder (the most recent few). */
export class RemotionTypes {
  private projects = new Map<string, Project>();

  constructor(private readonly kit: () => string | null) {}

  /** Whether TypeScript is in the Remotion install. */
  available(): boolean {
    const k = this.kit();
    return !!k && existsSync(path.join(k, "node_modules", "typescript", "package.json"));
  }

  private project(root: string): { p: Project; ts: Ts } | null {
    const kit = this.kit();
    if (!kit) return null;
    const ts = loadTs(kit);
    if (!ts) return null;
    const key = `${kit}|${root}`;
    let p = this.projects.get(key);
    if (p) this.projects.delete(key);
    else p = new Project(ts, root, kit);
    this.projects.set(key, p);
    while (this.projects.size > 4) {
      const [old, proj] = this.projects.entries().next().value!;
      proj.service.dispose();
      this.projects.delete(old);
    }
    return { p, ts };
  }

  /** Type errors of `file` with `text` (null: TypeScript is not installed). */
  diagnostics(root: string, file: string, text: string): TypeDiagnostic[] | null {
    if (!SCRIPT.test(file) || !lstatSync(root).isDirectory()) return [];
    const got = this.project(root);
    if (!got) return null;
    const { p, ts } = got;
    p.setText(file, text);
    const all = [...p.service.getSyntacticDiagnostics(file), ...p.service.getSemanticDiagnostics(file)];
    const sf = p.service.getProgram()?.getSourceFile(file);
    const out: TypeDiagnostic[] = [];
    for (const d of all.slice(0, 200)) {
      if (d.start === undefined || !sf) continue;
      const a = sf.getLineAndCharacterOfPosition(d.start);
      const b = sf.getLineAndCharacterOfPosition(d.start + (d.length ?? 0));
      out.push({
        line: a.line + 1,
        column: a.character,
        endLine: b.line + 1,
        endColumn: b.character,
        text: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
        severity: d.category === ts.DiagnosticCategory.Error ? "error" : d.category === ts.DiagnosticCategory.Warning ? "warning" : "info",
      });
    }
    return out;
  }

  /** Completions at `pos` (offset in `text`), null when TypeScript is not installed. */
  complete(root: string, file: string, text: string, pos: number): CompletionResult | null {
    if (!SCRIPT.test(file)) return { from: pos, options: [] };
    const got = this.project(root);
    if (!got) return null;
    const { p, ts } = got;
    p.setText(file, text);
    const at = Math.max(0, Math.min(text.length, pos));
    const info = p.service.getCompletionsAtPosition(file, at, { includeCompletionsWithInsertText: true, includeCompletionsForModuleExports: false });
    let from = at;
    while (from > 0 && /[\w$]/.test(text[from - 1])) from--;
    if (!info) return { from, options: [] };
    const kind = (k: string): string => {
      const E = ts.ScriptElementKind;
      if (k === E.functionElement || k === E.localFunctionElement) return "function";
      if (k === E.memberFunctionElement) return "method";
      if (k === E.memberVariableElement || k === E.memberGetAccessorElement || k === E.memberSetAccessorElement || k === E.jsxAttribute) return "property";
      if (k === E.classElement) return "class";
      if (k === E.interfaceElement || k === E.typeElement || k === E.typeParameterElement) return "type";
      if (k === E.enumElement) return "enum";
      if (k === E.keyword) return "keyword";
      if (k === E.alias) return "variable";
      if (k === E.constElement || k === E.letElement || k === E.variableElement || k === E.localVariableElement || k === E.parameterElement) return "variable";
      if (k === E.moduleElement || k === E.externalModuleName) return "namespace";
      return "text";
    };
    const options = info.entries
      .slice()
      .sort((a, b) => (a.sortText === b.sortText ? a.name.localeCompare(b.name) : a.sortText < b.sortText ? -1 : 1))
      .slice(0, 300)
      .map((e) => ({ label: e.name, type: kind(e.kind), ...(e.source ? { detail: e.source } : {}) }));
    return { from, options };
  }

  dispose(): void {
    for (const p of this.projects.values()) p.service.dispose();
    this.projects.clear();
  }
}
