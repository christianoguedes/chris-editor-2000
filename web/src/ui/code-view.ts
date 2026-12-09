/**
 * The CodeMirror 6 part of the code editor (ui/code-editor.ts), in a chunk of
 * its own: loaded with a dynamic import the first time the "Código" panel
 * opens, so the rest of the interface does not carry it.
 *
 * One EditorView; each open file keeps its own EditorState (text, cursor,
 * scroll and undo history) while the panel lives. Highlighting uses Lezer's
 * class highlighter (`tok-*` classes, colours in style.css), so the theme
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
import { EditorState, Prec, Transaction, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";

/** Portuguese strings for CodeMirror's own panels (search, go to line, folding). */
const PHRASES: Record<string, string> = {
  Find: "Procurar",
  Replace: "Substituir",
  next: "próximo",
  previous: "anterior",
  all: "todos",
  "match case": "maiúsc./minúsc.",
  "by word": "palavra inteira",
  regexp: "regex",
  replace: "substituir",
  "replace all": "substituir todos",
  close: "fechar",
  "current match": "resultado atual",
  "on line": "na linha",
  "replaced match on line $": "substituído na linha $",
  "replaced $ matches": "$ substituições",
  "Go to line": "Ir para a linha",
  go: "ir",
  "Folded lines": "Linhas recolhidas",
  "Unfolded lines": "Linhas expandidas",
  to: "até",
  "folded code": "código recolhido",
  unfold: "expandir",
  "Fold line": "Recolher linha",
  "Unfold line": "Expandir linha",
  "Control character": "Caractere de controle",
  Completions: "Sugestões",
  Diagnostics: "Diagnósticos",
  "No diagnostics": "Sem diagnósticos",
};

function language(path: string): Extension {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "css") return css();
  if (ext === "js" || ext === "mjs") return javascript();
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
}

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
        syntaxHighlighting(classHighlighter),
        language(path),
        theme,
        EditorView.contentAttributes.of({ "aria-label": `Código de ${path}`, spellcheck: "false" }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && u.transactions.some((t) => !t.annotation(Transaction.remote))) this.events.change();
        }),
      ],
    });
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
