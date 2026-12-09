/**
 * Music panel: search public catalogs of background music, listen before
 * downloading (streamed through the local server), then download one track
 * into Recursos/Músicas, and optionally put it in the edit.
 */
import { iconButton, inlineIcon, setIcon } from "./icons.js";
import type { CatalogProvider, CatalogQuery, CatalogResult, CatalogTrack } from "../../../src/server/types.js";
import { api } from "../api.js";
import type { EditorStore } from "../state/store.js";
import { fmtDuration, h } from "./dom.js";
import { player } from "./player.js";
import { useRecurso, type RecursosEnv } from "./recursos.js";

const PROVIDERS: { id: CatalogProvider; label: string; note: string }[] = [
  { id: "incompetech", label: "Kevin MacLeod", note: "~1.400 trilhas feitas para vídeo (incompetech.com). Licença CC BY 4.0: pode usar, inclusive comercialmente, dando o crédito." },
  { id: "openverse", label: "Openverse", note: "Milhares de músicas Creative Commons (Jamendo e outros). Cada faixa tem sua licença: confira e dê o crédito. NC = não comercial." },
];

export class MusicPanel {
  private root = h("div", { class: "mus" });
  private provider: CatalogProvider = "incompetech";
  private q = h("input", { type: "search", placeholder: "Buscar: alegre, piano, corporativo, épica…" });
  private genre = h("select", { title: "Gênero" });
  private mood = h("select", { title: "Clima" });
  private length = h("select", { title: "Duração" });
  private sort = h("select", { title: "Ordem" });
  private commercial = h("input", { type: "checkbox" });
  private note = h("p", { class: "hint mus-note" });
  private list = h("div", { class: "mus-list" });
  private status = h("div", { class: "mus-status" });
  private bar = h("div", { class: "mus-player" });
  private result: CatalogResult | null = null;
  private tracks: CatalogTrack[] = [];
  private busy = new Set<string>();
  private loaded = false;
  private seq = 0;

  constructor(
    host: HTMLElement,
    private readonly store: EditorStore,
    private readonly env: RecursosEnv,
  ) {
    const providers = h(
      "div",
      { class: "seg mus-prov" },
      ...PROVIDERS.map((p) => h("button", { "data-prov": p.id, title: p.note, onclick: () => this.setProvider(p.id) }, p.label)),
    );
    this.length.append(
      ...[
        ["", "Qualquer duração"],
        ["short", "Curta (até 1 min)"],
        ["medium", "Média (1–3 min)"],
        ["long", "Longa (mais de 3 min)"],
      ].map(([v, l]) => h("option", { value: v }, l)),
    );
    this.sort.append(
      ...[
        ["", "Mais relevantes"],
        ["newest", "Mais novas"],
        ["title", "Título"],
        ["duration", "Mais curtas"],
      ].map(([v, l]) => h("option", { value: v }, l)),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.q.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => void this.search(), 350);
    });
    this.q.addEventListener("keydown", (e) => e.key === "Enter" && (clearTimeout(timer), void this.search()));
    for (const s of [this.genre, this.mood, this.length, this.sort, this.commercial]) s.addEventListener("change", () => void this.search());
    const filters = h(
      "div",
      { class: "mus-filters" },
      this.genre,
      this.mood,
      this.length,
      this.sort,
      h("label", { class: "toggle mus-comm", title: "Só licenças que permitem uso comercial (sem NC)" }, this.commercial, "Uso comercial"),
    );
    this.root.append(providers, this.q, filters, this.note, this.status, this.list, this.bar);
    host.appendChild(this.root);
    player.on(() => this.updatePlayer());
    this.setProvider("incompetech", false);
  }

  /** First time the tab is shown: run the first search. */
  show(): void {
    if (this.loaded) return;
    this.loaded = true;
    void this.search();
  }

  private setProvider(p: CatalogProvider, run = true): void {
    this.provider = p;
    for (const b of this.root.querySelectorAll<HTMLButtonElement>(".mus-prov button")) b.classList.toggle("on", b.dataset.prov === p);
    this.note.textContent = PROVIDERS.find((x) => x.id === p)!.note;
    this.root.querySelector<HTMLElement>(".mus-comm")!.hidden = p !== "openverse";
    this.sort.hidden = p === "openverse";
    this.genre.replaceChildren(h("option", { value: "" }, "Todos os gêneros"));
    this.mood.replaceChildren(h("option", { value: "" }, "Qualquer clima"));
    this.result = null;
    if (run) void this.search();
  }

  private query(page: number): CatalogQuery {
    return {
      provider: this.provider,
      q: this.q.value.trim() || undefined,
      genre: this.genre.value || undefined,
      mood: this.mood.value || undefined,
      length: (this.length.value || undefined) as CatalogQuery["length"],
      sort: (this.sort.value || undefined) as CatalogQuery["sort"],
      commercial: this.provider === "openverse" && this.commercial.checked,
      page,
    };
  }

  private async search(page = 1): Promise<void> {
    const seq = ++this.seq;
    this.status.textContent = "Buscando…";
    this.status.className = "mus-status";
    try {
      const r = await api.catalogSearch(this.query(page));
      if (seq !== this.seq) return;
      this.result = r;
      this.fillFilters(r);
      this.tracks = page === 1 ? r.tracks : [...this.tracks, ...r.tracks];
      this.status.textContent = r.total ? `${r.total.toLocaleString("pt-BR")} músicas` : "Nenhuma música encontrada.";
      this.renderList();
    } catch (e) {
      if (seq !== this.seq) return;
      this.status.textContent = (e as Error).message;
      this.status.className = "mus-status error";
    }
  }

  private fillFilters(r: CatalogResult): void {
    const fill = (sel: HTMLSelectElement, first: string, opts: CatalogResult["genres"]) => {
      const cur = sel.value;
      if (sel.options.length > 1 && sel.dataset.prov === r.provider) return;
      sel.dataset.prov = r.provider;
      sel.replaceChildren(h("option", { value: "" }, first), ...opts.map((o) => h("option", { value: o.id, selected: o.id === cur }, o.count ? `${o.label} (${o.count})` : o.label)));
    };
    fill(this.genre, "Todos os gêneros", r.genres);
    fill(this.mood, "Qualquer clima", r.moods);
  }

  private renderList(): void {
    const rows = this.tracks.map((t) => this.row(t));
    const more =
      this.result && this.result.page < this.result.pages
        ? h("button", { class: "btn sm mus-more", onclick: () => void this.search(this.result!.page + 1) }, "Mais resultados")
        : null;
    this.list.replaceChildren(...rows, ...(more ? [more] : []));
  }

  private row(t: CatalogTrack): HTMLElement {
    const key = `cat:${t.id}`;
    const tags = [...t.genres, ...t.moods].slice(0, 5);
    const busy = this.busy.has(t.id);
    const info = h(
      "details",
      { class: "mus-info" },
      h("summary", {}, "Detalhes e crédito"),
      t.description ? h("p", {}, t.description) : null,
      t.instruments ? h("p", {}, h("b", {}, "Instrumentos: "), t.instruments) : null,
      h("pre", {}, t.credit),
      t.source ? h("a", { href: t.source, target: "_blank", rel: "noreferrer" }, "Página da música") : null,
    );
    return h(
      "div",
      { class: `mus-row${player.key === key ? " current" : ""}`, "data-id": t.id },
      iconButton(player.playing(key) ? "pause" : "play", "Ouvir antes de baixar", () => player.toggle(key, api.catalogPreviewUrl(t.id), `${t.title} — ${t.artist}`), { cls: "mus-play", data: { key } }),
      h(
        "div",
        { class: "txt" },
        h("div", { class: "name", title: t.title }, t.title),
        h("div", { class: "meta" }, [t.artist, fmtDuration(t.duration), t.bpm ? `${t.bpm} bpm` : ""].filter(Boolean).join(" · ")),
        h("div", { class: "tags" }, ...tags.map((x) => h("span", { class: "tag" }, x)), h("span", { class: `lic${t.commercial ? "" : " nc"}`, title: t.license }, t.license)),
        info,
      ),
      h(
        "div",
        { class: "acts" },
        t.downloaded
          ? h("button", { class: "btn sm primary", disabled: busy, title: "Já está nos recursos: colocar no vídeo como trilha de fundo", onclick: () => void this.use(t) }, busy ? "…" : "Usar")
          : h("button", { class: "btn sm", disabled: busy, title: "Baixar para Recursos/Músicas e colocar no vídeo", onclick: () => void this.download(t, true) }, busy ? "Baixando…" : "Baixar e usar"),
        t.downloaded
          ? h("span", { class: "ok", "data-tip": t.downloaded }, inlineIcon("check", 13), "baixada")
          : iconButton("download", "Só baixar (fica em Recursos/Músicas)", () => void this.download(t, false), { cls: "sm flat", disabled: busy }),
      ),
    );
  }

  private async download(t: CatalogTrack, andUse: boolean): Promise<void> {
    this.busy.add(t.id);
    this.renderList();
    try {
      const r = await api.catalogDownload(t.id);
      t.downloaded = r.path;
      if (andUse) await useRecurso(this.store, this.env, r.path, "musicas");
    } catch (e) {
      this.env.message(`${t.title}: ${(e as Error).message}`, "error");
    } finally {
      this.busy.delete(t.id);
      this.renderList();
    }
  }

  private async use(t: CatalogTrack): Promise<void> {
    this.busy.add(t.id);
    this.renderList();
    await useRecurso(this.store, this.env, t.downloaded!, "musicas");
    this.busy.delete(t.id);
    this.renderList();
  }

  private updatePlayer(): void {
    for (const b of this.list.querySelectorAll<HTMLButtonElement>("button.mus-play")) {
      setIcon(b, player.playing(b.dataset.key!) ? "pause" : "play");
      b.closest(".mus-row")?.classList.toggle("current", player.key === b.dataset.key);
    }
    const a = player.audio;
    if (!player.key) {
      this.bar.replaceChildren();
      this.bar.hidden = true;
      return;
    }
    this.bar.hidden = false;
    const dur = Number.isFinite(a.duration) ? a.duration : 0;
    let seek = this.bar.querySelector<HTMLInputElement>("input[type=range]");
    if (!seek) {
      seek = h("input", { type: "range", min: "0", max: "1000", step: "1", value: "0" });
      seek.addEventListener("input", () => {
        if (Number.isFinite(a.duration)) a.currentTime = (Number(seek!.value) / 1000) * a.duration;
      });
      this.bar.replaceChildren(
        iconButton("play", "Tocar / pausar", () => (a.paused ? void a.play().catch(() => {}) : a.pause()), { cls: "mus-play big" }),
        h("div", { class: "pl" }, h("div", { class: "t" }), seek, h("div", { class: "time" })),
        iconButton("stop", "Parar", () => player.stop(), { cls: "sm flat mus-stop" }),
      );
    }
    setIcon(this.bar.querySelector<HTMLElement>(".mus-play.big")!, a.paused ? "play" : "pause");
    this.bar.querySelector(".t")!.textContent = player.title + (!a.paused && a.readyState < 3 ? " (carregando…)" : "");
    this.bar.querySelector(".time")!.textContent = `${fmtDuration(a.currentTime)} / ${dur ? fmtDuration(dur) : "--:--"}`;
    if (document.activeElement !== seek && dur) seek.value = String(Math.round((a.currentTime / dur) * 1000));
  }
}
