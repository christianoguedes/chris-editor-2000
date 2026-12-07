/**
 * Media library: the project's assets. Drag an item onto the timeline to
 * create a clip (or use "Inserir no cursor").
 *
 * Importing:
 *  - "Importar…" opens a file browser served by the local server, so files
 *    are referenced IN PLACE (a 4K original is never copied).
 *  - Dropping files from Windows Explorer onto the panel uploads a copy into
 *    <project>/media (the browser cannot reveal a dropped file's path).
 */
import { addClip, addTrack } from "../../../src/core/edit.js";
import type { Project } from "../../../src/schema/project.js";
import { api, type FsListing } from "../api.js";
import type { EditorStore } from "../state/store.js";
import { fmtBytes, fmtDuration, h } from "./dom.js";

export interface LibraryEnv {
  time(): number;
  message(text: string, kind?: "error" | "warn" | "info"): void;
}

const ICON = { video: "🎬", image: "🖼", audio: "🎵" } as const;

export class Library {
  private root = h("div", { class: "lib" });
  private list = h("div", { class: "lib-list" });
  private uploads = h("div", { class: "lib-uploads" });

  constructor(host: HTMLElement, private readonly store: EditorStore, private readonly env: LibraryEnv) {
    const head = h(
      "div",
      { class: "lib-head" },
      h("b", {}, "Mídia"),
      h("button", { class: "btn sm", onclick: () => void this.openBrowser(), title: "Adicionar arquivos deste computador (sem copiar)" }, "+ Importar…"),
    );
    this.root.append(head, this.list, this.uploads, h("div", { class: "lib-drop-hint" }, "Arraste arquivos do Explorer para cá (cria uma cópia em media/)"));
    host.appendChild(this.root);

    this.root.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        this.root.classList.add("dropping");
      }
    });
    this.root.addEventListener("dragleave", () => this.root.classList.remove("dropping"));
    this.root.addEventListener("drop", (e) => {
      this.root.classList.remove("dropping");
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      void this.upload(files);
    });
  }

  render(): void {
    const p = this.store.project;
    const used = new Set(p.clips.map((c) => c.asset));
    if (!p.assets.length) {
      this.list.replaceChildren(h("p", { class: "hint" }, "Nenhum arquivo ainda. Use “+ Importar…” ou arraste arquivos para cá."));
      return;
    }
    this.list.replaceChildren(
      ...p.assets.map((a) => {
        const m = this.store.media[a.id];
        const kind = m?.kind ?? a.type;
        const meta = m
          ? [kind !== "audio" ? `${m.width}×${m.height}` : "", m.duration ? fmtDuration(m.duration) : "", kind === "video" ? (m.proxyReady ? "proxy ✓" : "proxy…") : ""]
              .filter(Boolean)
              .join(" · ")
          : "arquivo não encontrado";
        const item = h(
          "div",
          { class: `lib-item${m ? "" : " missing"}${used.has(a.id) ? " used" : ""}`, draggable: "true", title: `${a.path}\nArraste para a timeline` },
          h("span", { class: "ico" }, ICON[kind]),
          h("div", { class: "txt" }, h("div", { class: "name" }, a.name ?? a.id), h("div", { class: "meta" }, meta)),
          h(
            "div",
            { class: "acts" },
            h("button", { class: "hb", title: "Inserir no cursor, numa trilha nova", onclick: () => this.insert(a.id) }, "＋"),
            h("button", { class: "hb", title: used.has(a.id) ? "Em uso na timeline" : "Remover do projeto (o arquivo não é apagado)", disabled: used.has(a.id), onclick: () => this.remove(a.id) }, "✕"),
          ),
        );
        item.addEventListener("dragstart", (e) => {
          e.dataTransfer!.setData("application/x-chris-asset", a.id);
          e.dataTransfer!.effectAllowed = "copy";
        });
        return item;
      }),
    );
  }

  private insert(assetId: string): void {
    let p: Project = this.store.project;
    const r = addTrack(p);
    p = r.project;
    const { project, clipId } = addClip(p, this.store.media, { assetId, trackId: r.trackId, start: this.env.time() });
    if (this.store.apply(project)) this.store.select({ kind: "clip", id: clipId });
  }

  private remove(assetId: string): void {
    const next = structuredClone(this.store.project);
    next.assets = next.assets.filter((a) => a.id !== assetId);
    this.store.apply(next);
  }

  private async importPaths(paths: string[]): Promise<void> {
    await this.store.flush();
    try {
      await api.importPaths(paths);
    } catch (e) {
      this.env.message((e as Error).message, "error");
    }
  }

  private async upload(files: File[]): Promise<void> {
    await this.store.flush();
    for (const f of files) {
      const row = h("div", { class: "lib-upload" }, h("span", {}, `Enviando ${f.name}`), h("div", { class: "bar-bg" }, h("div", { class: "bar-fg" })));
      this.uploads.appendChild(row);
      const bar = row.querySelector<HTMLElement>(".bar-fg")!;
      try {
        await api.upload(f, (p) => (bar.style.width = `${Math.round(p * 100)}%`));
      } catch (e) {
        this.env.message(`${f.name}: ${(e as Error).message}`, "error");
      }
      row.remove();
    }
  }

  // ------------------------------------------------------------ file browser

  private async openBrowser(): Promise<void> {
    const selected = new Set<string>();
    const dlg = h("dialog", { class: "fsdlg" });
    const pathInput = h("input", { type: "text", class: "fs-path" });
    const places = h("div", { class: "fs-places" });
    const listing = h("div", { class: "fs-list" });
    const count = h("span", { class: "fs-count" });
    const ok = h("button", { class: "btn primary" }, "Importar");
    const close = () => {
      dlg.close();
      dlg.remove();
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
      places.replaceChildren(...l.places.map((pl) => h("button", { class: "place", onclick: () => void go(pl.path), title: pl.path }, pl.label)));
      const join = (name: string) => (l.path.endsWith(l.sep) ? l.path + name : l.path + l.sep + name);
      listing.replaceChildren(
        ...(l.parent ? [h("div", { class: "fs-row dir", ondblclick: () => void go(l.parent!), onclick: () => void go(l.parent!) }, "⬆ ..")] : []),
        ...l.dirs.map((d) => h("div", { class: "fs-row dir", onclick: () => void go(join(d)) }, `📁 ${d}`)),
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
        ...(!l.dirs.length && !l.files.length ? [h("p", { class: "hint" }, "Nenhuma pasta ou arquivo de mídia aqui.")] : []),
      );
    };
    const update = () => {
      count.textContent = selected.size ? `${selected.size} arquivo(s) selecionado(s)` : "Selecione um ou mais arquivos";
      ok.disabled = !selected.size;
    };
    const finish = async () => {
      if (!selected.size) return;
      const paths = [...selected];
      close();
      await this.importPaths(paths);
    };
    ok.onclick = () => void finish();
    pathInput.addEventListener("keydown", (e) => e.key === "Enter" && void go(pathInput.value));
    dlg.append(
      h("div", { class: "fs-head" }, h("b", {}, "Importar mídia"), h("button", { class: "hb", onclick: close }, "✕")),
      h("div", { class: "fs-bar" }, pathInput, h("button", { class: "btn sm", onclick: () => void go(pathInput.value) }, "Ir")),
      h("div", { class: "fs-main" }, places, listing),
      h("div", { class: "fs-foot" }, count, h("span", { class: "spacer" }), h("button", { class: "btn", onclick: close }, "Cancelar"), ok),
    );
    document.body.appendChild(dlg);
    dlg.addEventListener("cancel", close);
    dlg.showModal();
    update();
    await go();
  }
}
