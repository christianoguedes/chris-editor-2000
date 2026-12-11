/** File browser served by the local server: lists folders and media files on THIS computer. */
import { iconButton, inlineIcon } from "./icons.js";
import { desktop } from "../desktop.js";
import { api, type FsListing } from "../api.js";
import { fmtBytes, h } from "./dom.js";
import { t } from "../../../src/i18n/index.js";

export interface PickOptions {
  title: string;
  ok: string;
}

/** Resolves with the chosen absolute paths ([] if canceled). */
export async function pickFiles(o: PickOptions): Promise<string[]> {
  // Desktop app: the system's own file dialog.
  if (desktop)
    return desktop.pickFiles({
      title: o.title,
      filters: [
        {
          name: t("filebrowser.filterAllImport"),
          extensions: ["mp4", "mov", "m4v", "mkv", "webm", "avi", "mts", "mp3", "wav", "m4a", "aac", "ogg", "flac", "png", "jpg", "jpeg", "webp", "html", "htm", "tsx", "jsx", "ts", "js", "mjs", "json"],
        },
        { name: t("filebrowser.filterMedia"), extensions: ["mp4", "mov", "m4v", "mkv", "webm", "avi", "mts", "mp3", "wav", "m4a", "aac", "ogg", "flac", "png", "jpg", "jpeg", "webp"] },
        { name: t("filebrowser.filterHf"), extensions: ["html", "htm", "tsx", "jsx", "ts", "js", "mjs", "json"] },
        { name: t("filebrowser.filterAll"), extensions: ["*"] },
      ],
    });
  let done: (paths: string[]) => void = () => {};
  const result = new Promise<string[]>((r) => (done = r));
  const selected = new Set<string>();
  const dlg = h("dialog", { class: "fsdlg" });
  const pathInput = h("input", { type: "text", class: "fs-path" });
  const places = h("div", { class: "fs-places" });
  const listing = h("div", { class: "fs-list" });
  const count = h("span", { class: "fs-count" });
  const ok = h("button", { class: "btn primary" }, o.ok);
  const close = () => {
    dlg.close();
    dlg.remove();
    done([]);
  };
  const go = async (path?: string) => {
    let l: FsListing;
    try {
      l = await api.listDir(path);
    } catch (e) {
      listing.replaceChildren(h("p", { class: "hint" }, (e as Error).message));
      return;
    }
    pathInput.value = l.path;
    places.replaceChildren(
      ...l.places.map((pl) =>
        h(
          "button",
          { class: "place", onclick: () => void go(pl.path), title: pl.path },
          pl.label,
        ),
      ),
    );
    const join = (name: string) =>
      l.path.endsWith(l.sep) ? l.path + name : l.path + l.sep + name;
    listing.replaceChildren(
      ...(l.parent
        ? [
            h(
              "div",
              {
                class: "fs-row dir",
                ondblclick: () => void go(l.parent!),
                onclick: () => void go(l.parent!),
              },
              inlineIcon("folderUp", 14),
              "..",
            ),
          ]
        : []),
      ...l.dirs.map((d) =>
        h(
          "div",
          { class: "fs-row dir", onclick: () => void go(join(d)) },
          inlineIcon("folder", 14),
          d,
        ),
      ),
      ...l.files.map((f) => {
        const full = join(f.name);
        const row = h(
          "div",
          { class: `fs-row file${selected.has(full) ? " on" : ""}` },
          h("input", { type: "checkbox", checked: selected.has(full) }),
          h("span", { class: "n" }, f.name),
          h("em", {}, fmtBytes(f.size)),
        );
        row.onclick = () => {
          selected.has(full) ? selected.delete(full) : selected.add(full);
          row.classList.toggle("on");
          row.querySelector("input")!.checked = selected.has(full);
          update();
        };
        row.ondblclick = () => {
          selected.add(full);
          void finish();
        };
        return row;
      }),
      ...(!l.dirs.length && !l.files.length
        ? [h("p", { class: "hint" }, t("filebrowser.empty"))]
        : []),
    );
  };
  const update = () => {
    count.textContent = selected.size
      ? t("filebrowser.selected", { size: selected.size })
      : t("filebrowser.selectHint");
    ok.disabled = !selected.size;
  };
  const finish = async () => {
    if (!selected.size) return;
    const paths = [...selected];
    done(paths);
    close();
  };
  ok.onclick = () => void finish();
  pathInput.addEventListener(
    "keydown",
    (e) => e.key === "Enter" && void go(pathInput.value),
  );
  dlg.append(
    h(
      "div",
      { class: "fs-head" },
      h("b", {}, o.title),
      iconButton("close", t("common.close"), close, { cls: "sm flat" }),
    ),
    h(
      "div",
      { class: "fs-bar" },
      pathInput,
      h(
        "button",
        { class: "btn sm", onclick: () => void go(pathInput.value) },
        t("filebrowser.go"),
      ),
    ),
    h("div", { class: "fs-main" }, places, listing),
    h(
      "div",
      { class: "fs-foot" },
      count,
      h("span", { class: "spacer" }),
      h("button", { class: "btn", onclick: close }, t("common.cancel")),
      ok,
    ),
  );
  document.body.appendChild(dlg);
  dlg.addEventListener("cancel", close);
  dlg.showModal();
  update();
  await go();
  return result;
}

/** Resolves with the chosen folder (null if canceled). Desktop app: the system's own dialog. */
export async function pickFolder(o: PickOptions & { start?: string }): Promise<string | null> {
  if (desktop) return desktop.pickFolder(o.start);
  let done: (path: string | null) => void = () => {};
  const result = new Promise<string | null>((r) => (done = r));
  const dlg = h("dialog", { class: "fsdlg folder" });
  const pathInput = h("input", { type: "text", class: "fs-path" });
  const places = h("div", { class: "fs-places" });
  const listing = h("div", { class: "fs-list" });
  const ok = h("button", { class: "btn primary" }, o.ok);
  let current = "";
  const close = (value: string | null) => {
    dlg.close();
    dlg.remove();
    done(value);
  };
  const go = async (path?: string) => {
    let l: FsListing;
    try {
      l = await api.listDir(path);
    } catch (e) {
      listing.replaceChildren(h("p", { class: "hint" }, (e as Error).message));
      return;
    }
    current = l.path;
    pathInput.value = l.path;
    places.replaceChildren(...l.places.map((pl) => h("button", { class: "place", onclick: () => void go(pl.path), title: pl.path }, pl.label)));
    const join = (name: string) => (l.path.endsWith(l.sep) ? l.path + name : l.path + l.sep + name);
    listing.replaceChildren(
      ...(l.parent ? [h("div", { class: "fs-row dir", onclick: () => void go(l.parent!) }, inlineIcon("folderUp", 14), "..")] : []),
      ...l.dirs.map((d) => h("div", { class: "fs-row dir", onclick: () => void go(join(d)) }, inlineIcon("folder", 14), d)),
      ...(!l.dirs.length ? [h("p", { class: "hint" }, t("filebrowser.noSubfolders"))] : []),
    );
  };
  ok.onclick = () => current && close(current);
  pathInput.addEventListener("keydown", (e) => e.key === "Enter" && void go(pathInput.value));
  dlg.append(
    h("div", { class: "fs-head" }, h("b", {}, o.title), iconButton("close", t("common.close"), () => close(null), { cls: "sm flat" })),
    h("div", { class: "fs-bar" }, pathInput, h("button", { class: "btn sm", onclick: () => void go(pathInput.value) }, t("filebrowser.go"))),
    h("div", { class: "fs-main" }, places, listing),
    h(
      "div",
      { class: "fs-foot" },
      h("span", { class: "fs-count" }, t("filebrowser.folderHint")),
      h("span", { class: "spacer" }),
      h("button", { class: "btn", onclick: () => close(null) }, t("common.cancel")),
      ok,
    ),
  );
  document.body.appendChild(dlg);
  dlg.addEventListener("cancel", (e) => {
    e.preventDefault();
    close(null);
  });
  dlg.showModal();
  await go(o.start);
  return result;
}
