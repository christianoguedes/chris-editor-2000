/**
 * "Sobre o ChrisCut": version, author, repository and the open-source software
 * that ships with the app (list generated at build time by
 * scripts/licenses.mjs, full texts in THIRD-PARTY-NOTICES.txt).
 */
import type { AboutView, LicenseItem, LicensesView } from "../../../src/server/types.js";
import { api } from "../api.js";
import { iconButton, inlineIcon } from "./icons.js";
import { h } from "./dom.js";

/** External link: in the desktop app the window-open handler sends it to the user's browser. */
const link = (href: string, text: string, cls?: string) => h("a", { href, target: "_blank", rel: "noreferrer", class: cls }, text);

function row(it: LicenseItem): HTMLElement {
  return h(
    "li",
    { class: "about-lic", "data-search": `${it.name} ${it.license}`.toLowerCase() },
    h("span", { class: "about-lic-name" }, link(it.url, it.name), it.version ? h("span", { class: "about-lic-ver" }, it.version) : null),
    h("span", { class: "about-lic-type", title: it.license }, it.license),
    it.note ? h("span", { class: "about-lic-note" }, it.note) : null,
  );
}

function group(title: string, items: LicenseItem[]): { el: HTMLElement; filter: (q: string) => number } {
  const count = h("span", { class: "about-count" }, String(items.length));
  const rows = items.map(row);
  const empty = h("li", { class: "about-empty", hidden: true }, "Nada encontrado.");
  const el = h("section", { class: "about-group" }, h("h4", {}, title, count), h("ul", {}, ...rows, empty));
  return {
    el,
    filter: (q) => {
      let n = 0;
      for (const r of rows) {
        const show = !q || r.dataset.search!.includes(q);
        r.hidden = !show;
        if (show) n++;
      }
      count.textContent = q ? `${n} de ${items.length}` : String(items.length);
      empty.hidden = n > 0;
      return n;
    },
  };
}

export async function openAbout(message: (text: string, kind?: "error" | "warn" | "info") => void): Promise<void> {
  document.querySelector<HTMLDialogElement>("dialog.about")?.close();
  let about: AboutView;
  try {
    about = await api.about();
  } catch (e) {
    message((e as Error).message, "error");
    return;
  }

  const list = h("div", { class: "about-list" }, h("p", { class: "hint" }, "Carregando…"));
  const search = h("input", { type: "search", placeholder: "Buscar por nome ou licença", spellcheck: false, "aria-label": "Buscar licenças" });
  const dlg = h(
    "dialog",
    { class: "about" },
    h("header", {}, h("h2", {}, `Sobre o ${about.name}`), iconButton("close", "Fechar", () => dlg.close(), { cls: "flat", key: "Esc" })),
    h(
      "div",
      { class: "body" },
      h(
        "div",
        { class: "about-head" },
        h("img", { src: "icon.svg", alt: "", width: 56, height: 56 }),
        h(
          "div",
          {},
          h("div", { class: "about-name" }, about.name, h("span", { class: "about-version" }, `versão ${about.version}`)),
          h("dl", { class: "about-meta" }, h("dt", {}, "Autor"), h("dd", { class: "about-author" }, about.author), h("dt", {}, "Repositório"), h("dd", {}, link(about.repository, about.repository.replace(/^https:\/\//, ""), "about-repo"))),
        ),
      ),
      h("h3", {}, "Licenças de código aberto"),
      h(
        "p",
        { class: "hint" },
        `O ${about.name} usa e distribui os programas abaixo, cada um sob a sua própria licença.`,
      ),
      about.notices
        ? h(
            "div",
            { class: "about-actions" },
            h("a", { class: "btn sm", href: "/api/about/notices", target: "_blank", rel: "noreferrer" }, inlineIcon("transcript"), "Ver os textos das licenças"),
            h("a", { class: "btn sm", href: "/api/about/notices?download=1", download: "THIRD-PARTY-NOTICES.txt" }, inlineIcon("download"), "Baixar"),
          )
        : null,
      search,
      list,
    ),
  );
  dlg.addEventListener("click", (e) => e.target === dlg && dlg.close());
  dlg.addEventListener("close", () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();

  if (!about.licenses) {
    list.replaceChildren(h("p", { class: "hint" }, 'A lista de licenças não foi gerada nesta cópia (rode "npm run build").'));
    search.hidden = true;
    return;
  }
  let lic: LicensesView;
  try {
    lic = await api.licenses();
  } catch (e) {
    list.replaceChildren(h("p", { class: "hint" }, (e as Error).message));
    return;
  }
  const groups = [group("Componentes embutidos", lic.components), group("Pacotes npm", lic.packages)];
  list.replaceChildren(...groups.map((g) => g.el));
  search.addEventListener("input", () => {
    const q = search.value.trim().toLowerCase();
    for (const g of groups) g.filter(q);
  });
}
