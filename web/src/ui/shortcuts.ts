/**
 * Keyboard shortcuts (inspired by Premiere Pro's defaults) and the help panel
 * listing them. The dispatch itself lives in main.ts; this table is what the
 * help panel (?) shows, so keep both in sync.
 */
import { icon } from "./icons.js";
import { t } from "../../../src/i18n/index.js";
export interface ShortcutGroup {
  title: string;
  items: [keys: string, what: string][];
}

export const SHORTCUTS: ShortcutGroup[] = [
  {
    title: t("shortcuts.playback"),
    items: [
      [t("shortcuts.keySpace"), t("shortcuts.playPause")],
      ["L", t("shortcuts.playFwd")],
      ["J", t("shortcuts.playBack")],
      ["K", t("chat.stop")],
      ["← / →", t("shortcuts.frame")],
      ["Shift + ← / →", t("shortcuts.frame5")],
      ["↑ / ↓", t("shortcuts.editPoint")],
      ["Home / End", t("shortcuts.startEnd")],
    ],
  },
  {
    title: t("shortcuts.marks"),
    items: [
      ["I / O", t("shortcuts.markInOut")],
      ["Shift + I / O", t("shortcuts.goInOut")],
      ["Ctrl + Shift + X", t("shortcuts.clearInOut")],
    ],
  },
  {
    title: t("shortcuts.tools"),
    items: [
      ["V", t("shortcuts.select")],
      ["C", t("shortcuts.razor")],
      ["S", t("shortcuts.snap")],
      [t("shortcuts.keyAltDrag"), t("shortcuts.noSnap")],
      [t("shortcuts.keyAltDragClip"), t("shortcuts.dupDrag")],
    ],
  },
  {
    title: t("shortcuts.editing"),
    items: [
      ["Ctrl + K", t("shortcuts.cut")],
      ["Ctrl + Shift + K", t("shortcuts.cutAll")],
      ["Ctrl + D", t("shortcuts.dissolve")],
      ["Delete", t("shortcuts.delete")],
      ["Shift + Delete", t("shortcuts.rippleDelete")],
      ["Q / W", t("shortcuts.rippleTrim")],
      ["Alt + ← / →", t("shortcuts.nudge")],
      ["Ctrl + C / X / V", t("shortcuts.clipboard")],
      ["Ctrl + Shift + D", t("shortcuts.duplicate")],
      ["Ctrl + Z", t("shortcuts.undo")],
      ["Ctrl + Shift + Z / Ctrl + Y", t("shortcuts.redo")],
    ],
  },
  {
    title: "Keyframes",
    items: [
      ["Alt + K", t("shortcuts.kfToggle")],
      ["[ / ]", t("shortcuts.kfNav")],
    ],
  },
  {
    // Dispatched by SequenceEditor.handleKey (ui/sequence.ts), called first from main.ts.
    title: t("shortcuts.sequence"),
    items: [
      [t("shortcuts.keyDblClick"), t("shortcuts.openSeq")],
      ["Esc", t("shortcuts.seqEsc")],
      ["Delete", t("shortcuts.seqDelete")],
      ["[ / ]", t("shortcuts.seqKfNav")],
      [t("shortcuts.keySeqPlayback"), t("shortcuts.seqPlayback")],
      ["E", t("shortcuts.seqCode")],
      [t("shortcuts.keyCtrlSCode"), t("shortcuts.codeSave")],
      [t("shortcuts.keyCtrlFCode"), t("shortcuts.codeFind")],
      [t("shortcuts.keyCtrlZCode"), t("shortcuts.codeUndo")],
    ],
  },
  {
    title: t("shortcuts.view"),
    items: [
      ["= / −", t("shortcuts.zoom")],
      [t("shortcuts.keyWheel"), t("shortcuts.wheelZoom")],
      [t("shortcuts.keyAltWheel"), t("shortcuts.trackHeight")],
      ["\\", t("shortcuts.fit")],
      ["Ctrl + S", t("shortcuts.saveNow")],
      ["Ctrl + M", t("shortcuts.render")],
      ["Ctrl + .", t("shortcuts.chat")],
      ["? ", t("shortcuts.list")],
      ["Esc", t("shortcuts.cancel")],
    ],
  },
  {
    title: t("shortcuts.transcript"),
    items: [
      [t("shortcuts.keyDragShift"), t("shortcuts.words")],
      ["X / Delete", t("shortcuts.cutWords")],
      [t("shortcuts.keySpace"), t("shortcuts.listen")],
      ["Esc", t("shortcuts.transEsc")],
    ],
  },
];

/** Opens (or closes) the shortcuts dialog. */
export function toggleShortcutsHelp(): void {
  let d = document.getElementById("shortcuts") as HTMLDialogElement | null;
  if (!d) {
    d = document.createElement("dialog");
    d.id = "shortcuts";
    d.className = "shortcuts";
    const groups = SHORTCUTS.map(
      (g) =>
        `<section><h3>${g.title}</h3><dl>${g.items
          .map(([k, w]) => `<dt>${k.split(" + ").map((x) => `<kbd>${x}</kbd>`).join("+")}</dt><dd>${w}</dd>`)
          .join("")}</dl></section>`,
    ).join("");
    d.innerHTML = `<header><h2>${t("shortcuts.title")}</h2><button class="ib flat x" data-tip="${t("common.close")}" data-key="Esc" aria-label="${t("common.close")}">${icon("close")}</button></header><div class="grid">${groups}</div>`;
    d.querySelector<HTMLButtonElement>(".x")!.onclick = () => d!.close();
    d.addEventListener("click", (e) => e.target === d && d!.close());
    document.body.appendChild(d);
  }
  if (d.open) d.close();
  else d.showModal();
}
