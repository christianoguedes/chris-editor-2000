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
import { iconButton, inlineIcon } from "./icons.js";
import { addClip, addTrack } from "../../../src/core/edit.js";
import type { Project } from "../../../src/schema/project.js";
import { api } from "../api.js";
import { pickFiles } from "./filebrowser.js";
import type { EditorStore } from "../state/store.js";
import { fmtDuration, h } from "./dom.js";

export interface LibraryEnv {
  time(): number;
  message(text: string, kind?: "error" | "warn" | "info"): void;
  /** Opens the transcription screen of an asset (starting the transcription when there is none). */
  transcribe(assetId: string): void;
}

const ICON = { video: "video", image: "image", audio: "audio" } as const;

export class Library {
  private root = h("div", { class: "lib" });
  private list = h("div", { class: "lib-list" });
  private uploads = h("div", { class: "lib-uploads" });
  /** Assets that have a transcript (fed by main.ts from GET /api/transcripts). */
  private transcribed = new Set<string>();

  constructor(
    host: HTMLElement,
    private readonly store: EditorStore,
    private readonly env: LibraryEnv,
  ) {
    const head = h(
      "div",
      { class: "lib-head" },
      h("b", {}, "Mídia"),
      h("span", { class: "spacer" }),
      h("button", { class: "btn sm", onclick: () => this.showCredits(), title: "Créditos pedidos pelas licenças das músicas e arquivos usados" }, "Créditos"),
      h(
        "button",
        {
          class: "btn sm btn-ico",
          onclick: () => void this.openBrowser(),
          "data-tip": "Adicionar arquivos deste computador (sem copiar)",
        },
        inlineIcon("plus", 13),
        "Importar…",
      ),
    );
    this.root.append(
      head,
      this.list,
      this.uploads,
      h(
        "div",
        { class: "lib-drop-hint" },
        "Arraste arquivos do Explorer para cá (cria uma cópia em media/)",
      ),
    );
    host.appendChild(this.root);

    this.root.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        this.root.classList.add("dropping");
      }
    });
    this.root.addEventListener("dragleave", () =>
      this.root.classList.remove("dropping"),
    );
    this.root.addEventListener("drop", (e) => {
      this.root.classList.remove("dropping");
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      void this.upload(files);
    });
  }

  /** Updates the "📝" badges. */
  setTranscribed(ids: Iterable<string>): void {
    this.transcribed = new Set(ids);
    if (this.store.project) this.render();
  }

  render(): void {
    const p = this.store.project;
    const used = new Set(p.clips.map((c) => c.asset));
    if (!p.assets.length) {
      this.list.replaceChildren(
        h(
          "p",
          { class: "hint" },
          "Nenhum arquivo ainda. Use “+ Importar…” ou arraste arquivos para cá.",
        ),
      );
      return;
    }
    this.list.replaceChildren(
      ...p.assets.map((a) => {
        const m = this.store.media[a.id];
        const kind = m?.kind ?? a.type;
        const meta: (string | Node)[] = [];
        if (m) {
          const parts: (string | Node)[][] = [];
          if (kind !== "audio") parts.push([`${m.width}×${m.height}`]);
          if (m.duration) parts.push([fmtDuration(m.duration)]);
          if (kind === "video") parts.push(m.proxyReady ? [inlineIcon("check", 12), "proxy"] : ["proxy…"]);
          if (this.transcribed.has(a.id)) parts.push([inlineIcon("transcript", 12), "transcrito"]);
          parts.forEach((pt, i) => meta.push(...(i ? [" · "] : []), ...pt));
        } else meta.push("arquivo não encontrado");
        const item = h(
          "div",
          {
            class: `lib-item${m ? "" : " missing"}${used.has(a.id) ? " used" : ""}`,
            draggable: "true",
            title: `${a.path}\nArraste para a timeline`,
          },
          h("span", { class: "ico" }, inlineIcon(ICON[kind], 20)),
          h(
            "div",
            { class: "txt" },
            h("div", { class: "name" }, a.name ?? a.id),
            h("div", { class: "meta" }, ...meta),
          ),
          h(
            "div",
            { class: "acts" },
            m && kind !== "image"
              ? iconButton(
                  "transcript",
                  this.transcribed.has(a.id) ? "Abrir a transcrição (cortes de erros, pausas…)" : "Transcrever (e sugerir cortes de erros, pausas…)",
                  () => this.env.transcribe(a.id),
                  { cls: "sm flat", label: "Transcrever", data: { act: "transcribe" } },
                )
              : null,
            iconButton("plus", "Inserir no cursor, numa trilha nova", () => this.insert(a.id), { cls: "sm flat" }),
            iconButton("close", used.has(a.id) ? "Em uso na timeline" : "Remover do projeto (o arquivo não é apagado)", () => this.remove(a.id), {
              cls: "sm flat",
              disabled: used.has(a.id),
              label: "Remover do projeto",
            }),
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
    const { project, clipId } = addClip(p, this.store.media, {
      assetId,
      trackId: r.trackId,
      start: this.env.time(),
    });
    if (this.store.apply(project))
      this.store.select({ kind: "clip", id: clipId });
  }

  private saveToRecursos(assetId: string, e: MouseEvent): void {
    document.querySelector(".lib-menu")?.remove();
    const menu = h(
      "div",
      { class: "lib-menu" },
      h("b", {}, "Guardar em:"),
      ...(
        [
          ["transicoes", "Transições"],
          ["logos", "Logos"],
          ["vinhetas", "Vinhetas"],
          ["musicas", "Músicas"],
        ] as const
      ).map(([id, label]) =>
        h(
          "button",
          {
            onclick: async () => {
              menu.remove();
              try {
                await api.recursosFromAsset(id, assetId);
                this.env.message(`Guardado em Recursos › ${label}.`, "info");
              } catch (err) {
                this.env.message((err as Error).message, "error");
              }
            },
          },
          label,
        ),
      ),
    );
    menu.style.left = `${e.clientX}px`;
    menu.style.top = `${e.clientY}px`;
    document.body.appendChild(menu);
    setTimeout(() => document.addEventListener("pointerdown", (ev) => !menu.contains(ev.target as Node) && menu.remove(), { once: true }));
  }

  /** Credits required by the licenses of the files used in the edit. */
  private showCredits(): void {
    const p = this.store.project;
    const used = new Set(p.clips.map((c) => c.asset));
    const withCredit = p.assets.filter((a) => a.credit && used.has(a.id));
    const text = withCredit.map((a) => a.credit).join("\n\n");
    const ta = h("textarea", { readonly: true }, text);
    const dlg = h(
      "dialog",
      { class: "credits" },
      h("header", {}, h("h2", {}, "Créditos"), iconButton("close", "Fechar", () => dlg.close(), { cls: "flat" })),
      h(
        "div",
        { class: "body" },
        h(
          "p",
          { class: "hint" },
          withCredit.length
            ? "Estes arquivos usados na edição pedem crédito pela licença (por exemplo CC BY). Cole na descrição do vídeo ou ponha nos créditos finais."
            : "Nenhum arquivo usado na edição pede crédito. Músicas baixadas pela aba Músicas trazem o crédito automaticamente.",
        ),
        ta,
        h(
          "div",
          { class: "row end" },
          h("button", { class: "btn primary", disabled: !text, onclick: () => void navigator.clipboard.writeText(text).then(() => this.env.message("Créditos copiados.", "info")) }, "Copiar"),
        ),
      ),
    );
    dlg.addEventListener("close", () => dlg.remove());
    document.body.appendChild(dlg);
    dlg.showModal();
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
      const row = h(
        "div",
        { class: "lib-upload" },
        h("span", {}, `Enviando ${f.name}`),
        h("div", { class: "bar-bg" }, h("div", { class: "bar-fg" })),
      );
      this.uploads.appendChild(row);
      const bar = row.querySelector<HTMLElement>(".bar-fg")!;
      try {
        await api.upload(
          f,
          (p) => (bar.style.width = `${Math.round(p * 100)}%`),
        );
      } catch (e) {
        this.env.message(`${f.name}: ${(e as Error).message}`, "error");
      }
      row.remove();
    }
  }

  private async openBrowser(): Promise<void> {
    const paths = await pickFiles({ title: "Importar mídia", ok: "Importar" });
    if (paths.length) await this.importPaths(paths);
  }
}
