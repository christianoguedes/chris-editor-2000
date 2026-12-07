/**
 * Recursos panel: reusable media shared by all projects (transições, logos,
 * vinhetas, músicas), kept in a folder on this computer. "Usar" adds the file
 * to the project and places it with the category's defaults (place-recurso.ts).
 */
import type { RecursoCategory, RecursoItem, RecursosState } from "../../../src/server/types.js";
import { api } from "../api.js";
import type { EditorStore } from "../state/store.js";
import { fmtBytes, fmtDuration, h } from "./dom.js";
import { pickFiles } from "./filebrowser.js";
import { placeRecurso, type PlaceOptions } from "../../../src/core/place-recurso.js";
import { player } from "./player.js";

export interface RecursosEnv {
  time(): number;
  duration(): number;
  message(text: string, kind?: "error" | "warn" | "info"): void;
}

export const RECURSO_MIME = "application/x-chris-recurso";

/** Resolves when the server's snapshot with this asset (and its media info) reached the store. */
function waitForMedia(store: EditorStore, assetId: string, timeoutMs = 20_000): Promise<void> {
  if (store.media[assetId]) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error("o arquivo demorou demais para ser lido"));
    }, timeoutMs);
    const off = store.on(() => {
      if (store.media[assetId]) {
        clearTimeout(timer);
        off();
        resolve();
      }
    });
  });
}

/** Adds a recurso to the project and to the timeline. */
export async function useRecurso(
  store: EditorStore,
  env: RecursosEnv,
  path: string,
  category: RecursoCategory,
  extra: Pick<PlaceOptions, "where" | "trackId" | "start"> = {},
): Promise<void> {
  try {
    await store.flush();
    const { assetId } = await api.recursosImport(path);
    await waitForMedia(store, assetId);
    const { project, clipId } = placeRecurso(store.project, store.media, {
      category,
      assetId,
      playhead: env.time(),
      duration: env.duration(),
      ...extra,
    });
    if (store.apply(project)) store.select({ kind: "clip", id: clipId });
  } catch (e) {
    env.message((e as Error).message, "error");
  }
}

export class RecursosPanel {
  private root = h("div", { class: "rec" });
  private body = h("div", { class: "rec-body" });
  private state: RecursosState | null = null;
  private open = new Set<RecursoCategory>(["transicoes", "logos", "vinhetas", "musicas"]);

  constructor(
    host: HTMLElement,
    private readonly store: EditorStore,
    private readonly env: RecursosEnv,
  ) {
    this.root.append(this.body);
    host.appendChild(this.root);
    player.on(() => this.updatePlayButtons());
  }

  async load(): Promise<void> {
    try {
      this.state = await api.recursos();
      this.render();
    } catch (e) {
      this.body.replaceChildren(h("p", { class: "hint" }, `Não foi possível abrir a pasta de recursos: ${(e as Error).message}`));
    }
  }

  private render(): void {
    const s = this.state;
    if (!s) return;
    this.body.replaceChildren(
      h("div", { class: "rec-dir", title: s.dir }, "Pasta: ", h("code", {}, s.dir)),
      ...s.categories.map((c) => {
        const sec = h("section", { class: `rec-cat${this.open.has(c.id) ? " open" : ""}`, "data-cat": c.id });
        const head = h(
          "div",
          { class: "rec-cat-head" },
          h("button", { class: "rec-toggle", onclick: () => this.toggle(c.id) }, `${this.open.has(c.id) ? "▾" : "▸"} ${c.label}`),
          h("span", { class: "count" }, String(c.items.length)),
          h("span", { class: "spacer" }),
          h("button", { class: "btn sm", title: `Copiar arquivos deste computador para ${c.folder}`, onclick: () => void this.add(c.id) }, "+ Adicionar…"),
        );
        sec.append(head);
        if (this.open.has(c.id)) {
          sec.append(h("p", { class: "hint" }, c.hint));
          if (!c.items.length) sec.append(h("p", { class: "rec-empty" }, `Vazio. Use “+ Adicionar…” ou arraste arquivos para cá.${c.id === "musicas" ? " Ou busque na aba Músicas." : ""}`));
          for (const it of c.items) sec.append(this.item(it));
        }
        // Drop files from the OS into a category.
        sec.addEventListener("dragover", (e) => {
          if (e.dataTransfer?.types.includes("Files")) {
            e.preventDefault();
            sec.classList.add("dropping");
          }
        });
        sec.addEventListener("dragleave", () => sec.classList.remove("dropping"));
        sec.addEventListener("drop", (e) => {
          sec.classList.remove("dropping");
          const files = [...(e.dataTransfer?.files ?? [])];
          if (!files.length) return;
          e.preventDefault();
          e.stopPropagation();
          void this.upload(c.id, files);
        });
        return sec;
      }),
    );
  }

  private toggle(c: RecursoCategory): void {
    if (this.open.has(c)) this.open.delete(c);
    else this.open.add(c);
    this.render();
  }

  private item(it: RecursoItem): HTMLElement {
    const url = api.recursoUrl(it.path);
    let thumb: HTMLElement;
    if (it.kind === "image") thumb = h("img", { class: "rec-thumb", src: url, alt: "", loading: "lazy" });
    else if (it.kind === "video") {
      const v = h("video", { class: "rec-thumb", src: `${url}#t=0.5`, muted: true, preload: "metadata", playsInline: true, loop: true });
      v.addEventListener("mouseenter", () => void v.play().catch(() => {}));
      v.addEventListener("mouseleave", () => v.pause());
      thumb = v;
    } else
      thumb = h(
        "button",
        { class: "rec-thumb play", "data-key": `rec:${it.path}`, title: "Ouvir", onclick: () => player.toggle(`rec:${it.path}`, url, it.name) },
        player.playing(`rec:${it.path}`) ? "❚❚" : "▶",
      );
    const meta = [
      it.duration ? fmtDuration(it.duration) : "",
      it.width && it.kind !== "audio" ? `${it.width}×${it.height}` : "",
      it.license ?? "",
      it.assetId ? "no projeto" : "",
      !it.kind ? "não é mídia válida" : fmtBytes(it.size),
    ].filter(Boolean);
    const use = (label: string, title: string, extra: Pick<PlaceOptions, "where"> = {}) =>
      h("button", { class: "btn sm", title, disabled: !it.kind, onclick: () => void useRecurso(this.store, this.env, it.path, it.category, extra) }, label);
    const actions =
      it.category === "vinhetas"
        ? [use("Início", "Coloca no começo do vídeo (empurra o resto para depois)", { where: "start" }), use("Fim", "Coloca no fim do vídeo", { where: "end" })]
        : [use("Usar", it.category === "transicoes" ? "No corte mais perto do cursor" : it.category === "logos" ? "No canto, durante o vídeo todo" : "Trilha de fundo do vídeo todo")];
    const row = h(
      "div",
      { class: "rec-item", draggable: "true", title: `${it.path}${it.credit ? `\n\nCrédito:\n${it.credit}` : ""}\n\nArraste para a timeline ou use os botões.` },
      thumb,
      h("div", { class: "txt" }, h("div", { class: "name" }, it.name), h("div", { class: "meta" }, meta.join(" · "))),
      h(
        "div",
        { class: "acts" },
        ...actions,
        h("button", { class: "hb", title: "Apagar da pasta de recursos", onclick: () => void this.remove(it) }, "✕"),
      ),
    );
    row.addEventListener("dragstart", (e) => {
      e.dataTransfer!.setData(RECURSO_MIME, JSON.stringify({ path: it.path, category: it.category }));
      e.dataTransfer!.effectAllowed = "copy";
    });
    return row;
  }

  private updatePlayButtons(): void {
    for (const b of this.body.querySelectorAll<HTMLButtonElement>("button.play[data-key]")) b.textContent = player.playing(b.dataset.key!) ? "❚❚" : "▶";
  }

  private async add(category: RecursoCategory): Promise<void> {
    const paths = await pickFiles({ title: "Adicionar aos recursos", ok: "Adicionar" });
    if (!paths.length) return;
    try {
      await api.recursosAdd(category, paths);
    } catch (e) {
      this.env.message((e as Error).message, "error");
    }
  }

  private async upload(category: RecursoCategory, files: File[]): Promise<void> {
    for (const f of files) {
      try {
        await api.recursosUpload(category, f);
      } catch (e) {
        this.env.message(`${f.name}: ${(e as Error).message}`, "error");
      }
    }
  }

  private async remove(it: RecursoItem): Promise<void> {
    if (!confirm(`Apagar "${it.name}" da pasta de recursos?${it.assetId ? "\n\nEle está no projeto aberto: os clipes que usam este arquivo vão ficar sem mídia." : ""}`)) return;
    try {
      await api.recursosRemove(it.path);
    } catch (e) {
      this.env.message((e as Error).message, "error");
    }
  }
}
