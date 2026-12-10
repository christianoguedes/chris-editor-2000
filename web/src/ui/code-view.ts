/**
 * The CodeMirror 6 part of the code editor (ui/code-editor.ts), in a chunk of
 * its own: loaded with a dynamic import the first time the "Código" panel
 * opens, so the rest of the interface does not carry it.
 *
 * One EditorView; each open file keeps its own EditorState (text, cursor,
 * scroll and undo history) while the panel lives. Highlighting puts `tok-*`
 * classes on the tokens (colours in style.css), so the theme
 * follows the app's CSS variables.
 */
import { basicSetup } from "codemirror";
import { indentWithTab } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { indentUnit, syntaxHighlighting } from "@codemirror/language";
import { openSearchPanel } from "@codemirror/search";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { EditorState, Prec, Transaction, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tagHighlighter, tags as t } from "@lezer/highlight";
import { t as tr, type MessageKey } from "../../../src/i18n/index.js";

/**
 * Lezer tags → `tok-*` classes (coloured in style.css). Like Lezer's
 * classHighlighter, with HTML tags, attributes and function names apart.
 */
const highlighter = tagHighlighter([
  { tag: t.link, class: "tok-link" },
  { tag: t.heading, class: "tok-heading" },
  { tag: t.emphasis, class: "tok-emphasis" },
  { tag: t.strong, class: "tok-strong" },
  { tag: t.keyword, class: "tok-keyword" },
  { tag: t.controlKeyword, class: "tok-keyword tok-controlKeyword" },
  { tag: t.definitionKeyword, class: "tok-keyword tok-definitionKeyword" },
  { tag: t.moduleKeyword, class: "tok-keyword tok-moduleKeyword" },
  { tag: t.atom, class: "tok-atom" },
  { tag: t.bool, class: "tok-bool" },
  { tag: t.null, class: "tok-null" },
  { tag: t.url, class: "tok-url" },
  { tag: t.labelName, class: "tok-labelName" },
  { tag: t.string, class: "tok-string" },
  { tag: t.number, class: "tok-number" },
  { tag: [t.regexp, t.escape, t.special(t.string)], class: "tok-string2" },
  { tag: t.variableName, class: "tok-variableName" },
  { tag: t.definition(t.variableName), class: "tok-variableName tok-definition" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], class: "tok-function" },
  { tag: t.special(t.variableName), class: "tok-variableName2" },
  { tag: t.definition(t.propertyName), class: "tok-propertyName tok-definition" },
  { tag: t.typeName, class: "tok-typeName" },
  { tag: t.tagName, class: "tok-tagName" },
  { tag: t.attributeName, class: "tok-attributeName" },
  { tag: t.attributeValue, class: "tok-attributeValue" },
  { tag: t.namespace, class: "tok-namespace" },
  { tag: t.className, class: "tok-className" },
  { tag: t.macroName, class: "tok-macroName" },
  { tag: t.propertyName, class: "tok-propertyName" },
  { tag: t.operator, class: "tok-operator" },
  { tag: t.comment, class: "tok-comment" },
  { tag: [t.meta, t.documentMeta], class: "tok-meta" },
  { tag: t.invalid, class: "tok-invalid" },
  { tag: t.angleBracket, class: "tok-angleBracket" },
  { tag: t.punctuation, class: "tok-punctuation" },
  { tag: [t.color, t.unit], class: "tok-number" },
]);

/** CodeMirror's own panels (search, go to line, folding) in the app's language: English text → message key. */
const PHRASE_KEYS: [string, MessageKey][] = [
  ["Find", "codeView.find"],
  ["Replace", "codeView.replace"],
  ["next", "codeView.next"],
  ["previous", "codeView.previous"],
  ["all", "codeView.all"],
  ["match case", "codeView.matchCase"],
  ["by word", "codeView.byWord"],
  ["regexp", "codeView.regexp"],
  ["replace", "codeView.replaceLower"],
  ["replace all", "codeView.replaceAll"],
  ["close", "codeView.close"],
  ["current match", "codeView.currentMatch"],
  ["on line", "codeView.onLine"],
  ["replaced match on line $", "codeView.replacedMatchOnLineN"],
  ["replaced $ matches", "codeView.replacedNMatches"],
  ["Go to line", "codeView.goToLine"],
  ["go", "codeView.go"],
  ["Folded lines", "codeView.foldedLines"],
  ["Unfolded lines", "codeView.unfoldedLines"],
  ["to", "codeView.to"],
  ["folded code", "codeView.foldedCode"],
  ["unfold", "codeView.unfold"],
  ["Fold line", "codeView.foldLine"],
  ["Unfold line", "codeView.unfoldLine"],
  ["Control character", "codeView.controlCharacter"],
  ["Completions", "codeView.completions"],
  ["Diagnostics", "codeView.diagnostics"],
  ["No diagnostics", "codeView.noDiagnostics"],
];
const PHRASES: Record<string, string> = Object.fromEntries(PHRASE_KEYS.map(([en, k]) => [en, tr(k)]));

function language(path: string): Extension {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "css") return css();
  if (ext === "js" || ext === "mjs" || ext === "cjs") return javascript();
  if (ext === "jsx") return javascript({ jsx: true });
  if (ext === "ts" || ext === "mts" || ext === "cts") return javascript({ typescript: true });
  if (ext === "tsx") return javascript({ jsx: true, typescript: true });
  if (ext === "json") return json();
  if (ext === "md") return markdown();
  if (ext === "html" || ext === "htm" || ext === "svg") return html();
  return [];
}

const theme = EditorView.theme(
  {
    "&": { height: "100%", fontSize: "12.5px", backgroundColor: "var(--code-bg)", color: "var(--text)" },
    ".cm-scroller": { fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace', lineHeight: "1.55" },
    ".cm-content": { caretColor: "#ffd59a" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#ffd59a", borderLeftWidth: "2px" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { backgroundColor: "#c8622e55 !important" },
    ".cm-gutters": { backgroundColor: "var(--code-bg)", color: "#5d646e", border: "none", borderRight: "1px solid var(--line)" },
    ".cm-activeLineGutter": { backgroundColor: "#ffffff08", color: "var(--text)" },
    ".cm-activeLine": { backgroundColor: "#ffffff06" },
    ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": { backgroundColor: "#ffd59a2e", outline: "1px solid #ffd59a80", color: "inherit" },
    ".cm-nonmatchingBracket, &.cm-focused .cm-nonmatchingBracket": { backgroundColor: "#e5534b40", color: "inherit" },
    ".cm-selectionMatch": { backgroundColor: "#8fb8ff26" },
    ".cm-searchMatch": { backgroundColor: "#ffd34d33", outline: "1px solid #ffd34d80" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "#ffd34d66" },
    ".cm-foldPlaceholder": { backgroundColor: "#ffffff14", border: "none", color: "var(--muted)" },
    ".cm-panels": { backgroundColor: "var(--panel)", color: "var(--text)" },
    ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--line)" },
    ".cm-panel.cm-search": { padding: "6px 8px", fontSize: "12px" },
    ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-gotoLine input": { fontSize: "12px" },
    ".cm-textfield": { backgroundColor: "#0f1114", border: "1px solid var(--line)", color: "var(--text)", borderRadius: "5px", padding: "3px 6px" },
    ".cm-button": { backgroundImage: "none", backgroundColor: "#ffffff0d", border: "1px solid var(--line)", color: "var(--text)", borderRadius: "5px" },
    ".cm-tooltip": { backgroundColor: "var(--panel)", border: "1px solid var(--line)", color: "var(--text)" },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "#c8622e66", color: "var(--text)" },
  },
  { dark: true },
);

export interface CodeViewEvents {
  /** The text changed (typing, undo, paste; not `replace`). */
  change(): void;
  /** Ctrl/Cmd+S inside the editor. */
  save(): void;
  /** Completions at `pos` (Remotion scripts: the server's TypeScript), null for none. */
  complete?(path: string, text: string, pos: number): Promise<{ from: number; options: { label: string; type: string; detail?: string }[] } | null>;
}

const SCRIPT = /\.(tsx?|jsx?|mts|cts|mjs|cjs)$/i;

export class CodeView {
  readonly view: EditorView;

  constructor(parent: HTMLElement, private readonly events: CodeViewEvents) {
    this.view = new EditorView({ parent, state: this.newState("", "index.html") });
  }

  /** A fresh state for a file (its own undo history). */
  newState(text: string, path: string): EditorState {
    return EditorState.create({
      doc: text,
      extensions: [
        basicSetup,
        Prec.highest(
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                this.events.save();
                return true;
              },
            },
          ]),
        ),
        keymap.of([indentWithTab]),
        indentUnit.of("  "),
        EditorState.tabSize.of(2),
        EditorState.phrases.of(PHRASES),
        syntaxHighlighting(highlighter),
        lintGutter(),
        language(path),
        this.completions(path),
        theme,
        // The panel is narrow next to the preview: long lines (attributes, minified CSS) wrap.
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": tr("codeView.codeOf", { path }), spellcheck: "false" }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && u.transactions.some((t) => !t.annotation(Transaction.remote))) this.events.change();
        }),
      ],
    });
  }

  /** A completion source for scripts, asking the host (typing a word, after ".", or Ctrl+Space). */
  private completions(path: string): Extension {
    const ask = this.events.complete;
    if (!ask || !SCRIPT.test(path)) return [];
    const source = async (ctx: CompletionContext): Promise<CompletionResult | null> => {
      const word = ctx.matchBefore(/[\w$]+/);
      const dot = ctx.state.sliceDoc(Math.max(0, ctx.pos - 1), ctx.pos) === ".";
      if (!ctx.explicit && !word && !dot) return null;
      const r = await ask(path, ctx.state.doc.toString(), ctx.pos).catch(() => null);
      if (!r || ctx.aborted || !r.options.length) return null;
      return { from: r.from, options: r.options.map((o) => ({ label: o.label, type: o.type, ...(o.detail ? { detail: o.detail } : {}) })), validFor: /^[\w$]*$/ };
    };
    return EditorState.languageData.of(() => [{ autocomplete: source }]);
  }

  get state(): EditorState {
    return this.view.state;
  }
  setState(state: EditorState): void {
    this.view.setState(state);
  }
  get text(): string {
    return this.view.state.doc.toString();
  }

  /**
   * Brings the buffer to `text` (a version saved by someone else) changing only
   * the part that differs, so the cursor, the selection and the scroll stay
   * where they were. Not an undo step of the editor.
   */
  replace(text: string): void {
    const cur = this.text;
    if (cur === text) return;
    let a = 0;
    const max = Math.min(cur.length, text.length);
    while (a < max && cur.charCodeAt(a) === text.charCodeAt(a)) a++;
    let b = 0;
    while (b < max - a && cur.charCodeAt(cur.length - 1 - b) === text.charCodeAt(text.length - 1 - b)) b++;
    this.view.dispatch({
      changes: { from: a, to: cur.length - b, insert: text.slice(a, text.length - b) },
      annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
    });
  }

  /**
   * Problems of this file (1-based line, 0-based column), shown under the code and in the gutter:
   * compile errors, and type errors as warnings (the code still compiles).
   */
  setErrors(errors: { line: number; column: number; endLine?: number; endColumn?: number; text: string; severity?: "error" | "warning" | "info" }[]): void {
    const doc = this.view.state.doc;
    const at = (l: number, c: number) => {
      const line = doc.line(Math.max(1, Math.min(doc.lines, l)));
      return Math.min(line.to, line.from + Math.max(0, c));
    };
    const list: Diagnostic[] = errors.map((e) => {
      const from = at(e.line, e.column);
      const end = e.endLine ? at(e.endLine, e.endColumn ?? 0) : from;
      const line = doc.lineAt(from);
      return { from, to: end > from ? end : Math.min(line.to, from + 1), severity: e.severity ?? "error", message: e.text };
    });
    this.view.dispatch(setDiagnostics(this.view.state, list));
  }

  /** Shows a line (1-based) in the middle and puts the cursor at its start (or at `column`). */
  reveal(line: number, column = 0): void {
    const doc = this.view.state.doc;
    const l = doc.line(Math.max(1, Math.min(doc.lines, line)));
    const pos = Math.min(l.to, l.from + Math.max(0, column));
    this.view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    this.view.focus();
  }

  focus(): void {
    this.view.focus();
  }
  search(): void {
    openSearchPanel(this.view);
  }
  destroy(): void {
    this.view.destroy();
  }
}
