/**
 * Chat panel: a front end for Claude Code running on the user's machine (the
 * local server drives the CLI). This panel shows the conversation live from
 * the WebSocket events, sends messages with the editor context (exact time,
 * selection, in/out marks; the server adds what is on screen) and answers
 * the agent's permission requests (deleting files, changing things outside
 * the project).
 */
import { inlineIcon } from "./icons.js";
import type { AgentStatus, ChatContext, ChatEvent, ChatItem, ChatState } from "../../../src/server/types.js";
import { api } from "../api.js";
import { h } from "./dom.js";

export interface ChatEnv {
  context(): ChatContext;
  message(text: string, kind?: "error" | "warn" | "info"): void;
}

export class ChatPanel {
  private root = h("div", { class: "chat" });
  private list = h("div", { class: "chat-list" });
  private input = h("textarea", { rows: 3, placeholder: "Peça uma edição… (Enter envia, Shift+Enter quebra a linha)" });
  private send = h("button", { class: "btn primary sm chat-send" }, "Enviar");
  private model = h("select", { class: "chat-model", title: "Modelo" });
  private effort = h("select", { class: "chat-effort", title: "Esforço: quanto o modelo pensa antes de agir (mais esforço = mais lento e mais caro)" });
  private state: ChatState | null = null;
  private els: HTMLElement[] = [];
  /** "Sign in" notice when Claude Code is not connected to an account. */
  private loginNote = h("div", { class: "chat-login", hidden: true });

  constructor(host: HTMLElement, private readonly env: ChatEnv) {
    const head = h(
      "div",
      { class: "chat-head" },
      h("b", {}, "Claude Code"),
      h("div", { class: "spacer" }),
      h("button", { class: "btn sm", title: "Começar uma conversa nova (apaga esta)", onclick: () => void this.reset() }, "Nova conversa"),
    );
    const opts = h(
      "div",
      { class: "chat-opts" },
      h("label", {}, h("span", {}, "Modelo"), this.model),
      h("label", {}, h("span", {}, "Esforço"), this.effort),
    );
    this.model.addEventListener("change", () => void this.configure({ model: this.model.value }));
    this.effort.addEventListener("change", () => void this.configure({ effort: this.effort.value }));
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void this.submit();
      } else if (e.key === "Escape") this.input.blur();
    });
    this.send.onclick = () => void (this.state?.busy ? api.chatStop() : this.submit());
    const foot = h("div", { class: "chat-foot" }, this.input, this.send);
    this.root.append(head, opts, this.loginNote, this.list, foot);
    host.appendChild(this.root);
    void this.load();
  }

  focus(): void {
    this.input.focus();
  }

  async load(): Promise<void> {
    try {
      this.setState(await api.chat());
    } catch (e) {
      this.env.message(`Chat: ${(e as Error).message}`, "error");
    }
    void api.agent().then((s) => this.onAgent(s), () => {});
  }

  /** Sign-in state of Claude Code (from the server). */
  onAgent(s: AgentStatus): void {
    const out = s.agentAuth === "subscription" && !s.loggedIn;
    this.loginNote.hidden = !out;
    if (out)
      this.loginNote.replaceChildren(
        h("span", {}, s.error ? `Claude Code: ${s.error}` : "O Claude Code ainda não está conectado à sua conta Claude."),
        h("button", { class: "btn sm primary", onclick: () => document.getElementById("settings")?.click() }, "Entrar"),
      );
  }

  /** A chat event from the server (WebSocket). */
  onEvent(ev: ChatEvent): void {
    if (ev.op === "state") return this.setState(ev.state);
    if (!this.state) return;
    if (ev.op === "busy") {
      this.state.busy = ev.busy;
      this.updateBusy();
    } else if (ev.op === "set") {
      this.state.items[ev.index] = ev.item;
      this.renderItem(ev.index);
    } else if (ev.op === "append") {
      const it = this.state.items[ev.index] as { text?: string } | undefined;
      if (it && typeof it.text === "string") it.text += ev.text;
      this.renderItem(ev.index);
    }
  }

  private setState(s: ChatState): void {
    this.state = s;
    this.model.replaceChildren(...s.models.map((m) => h("option", { value: m.id, selected: m.id === s.model, title: m.note }, m.label)));
    this.effort.replaceChildren(...s.efforts.map((e) => h("option", { value: e.id, selected: e.id === s.effort }, e.label)));
    this.model.title = s.models.find((m) => m.id === s.model)?.note ?? "";
    this.list.replaceChildren();
    this.els = [];
    if (!s.items.length) this.list.append(this.empty());
    s.items.forEach((_, i) => this.renderItem(i));
    this.updateBusy();
  }

  private empty(): HTMLElement {
    return h(
      "div",
      { class: "chat-empty" },
      h(
        "p",
        {},
        "Converse com o Claude Code sobre a edição. Ele roda no seu computador: altera o projeto, cria animações HyperFrames, baixa arquivos, olha os quadros e começa renders. Tudo aparece na hora na timeline e dá para desfazer com Ctrl+Z. Apagar arquivos ou mexer fora da pasta do projeto pede a sua permissão aqui.",
      ),
      h("p", {}, "Exemplos:"),
      ...[
        "Cria uma tarja com meu nome, Christiano Guedes, Editor, aparecendo aqui por 4 segundos",
        "Deixa as legendas animadas palavra por palavra no estilo UFCAT",
        "Coloca um cross dissolve de 0,5 s entre todos os cortes da trilha de baixo",
        "Confere se o logo está cobrindo alguma legenda",
      ].map((t) => h("button", { class: "chat-example", onclick: () => ((this.input.value = t), this.input.focus()) }, t)),
    );
  }

  private renderItem(i: number): void {
    const item = this.state!.items[i];
    if (!item) return;
    if (i === 0) this.list.querySelector(".chat-empty")?.remove();
    const el = itemEl(item);
    const old = this.els[i];
    // Keep a <details> open/closed as the user left it.
    if (old?.tagName === "DETAILS" && el.tagName === "DETAILS") (el as HTMLDetailsElement).open = (old as HTMLDetailsElement).open;
    const stick = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 40;
    if (old) old.replaceWith(el);
    else this.list.append(el);
    this.els[i] = el;
    if (stick) this.list.scrollTop = this.list.scrollHeight;
  }

  private updateBusy(): void {
    const busy = !!this.state?.busy;
    this.root.classList.toggle("busy", busy);
    this.send.textContent = busy ? "Parar" : "Enviar";
    this.send.classList.toggle("primary", !busy);
    this.send.title = busy ? "Interromper o Claude" : "Enviar (Enter)";
  }

  private async submit(): Promise<void> {
    const text = this.input.value.trim();
    if (!text || this.state?.busy) return;
    this.input.value = "";
    try {
      await api.chatSend(text, this.env.context());
    } catch (e) {
      this.input.value = text;
      this.env.message(`Chat: ${(e as Error).message}`, "error");
    }
  }

  private async configure(o: { model?: string; effort?: string }): Promise<void> {
    try {
      this.setState(await api.chatConfig(o));
    } catch (e) {
      this.env.message(`Chat: ${(e as Error).message}`, "error");
    }
  }

  private async reset(): Promise<void> {
    if (this.state?.items.length && !confirm("Apagar esta conversa e começar outra?")) return;
    await api.chatReset();
  }
}

function itemEl(item: ChatItem): HTMLElement {
  switch (item.kind) {
    case "user":
      return h("div", { class: "msg user" }, item.text);
    case "assistant": {
      const d = h("div", { class: "msg assistant" });
      d.innerHTML = markdown(item.text);
      return d;
    }
    case "thinking": {
      const d = h("details", { class: "msg thinking" }, h("summary", {}, "Raciocínio"));
      d.append(h("div", {}, item.text));
      return d;
    }
    case "tool":
      return h(
        "div",
        { class: `msg tool ${item.status}` },
        h("span", { class: "ico" }, inlineIcon(item.status === "running" ? "refresh" : item.status === "ok" ? "check" : "close", 14)),
        h("span", {}, item.summary),
        item.detail ? h("div", { class: "detail" }, item.detail) : null,
        item.image ? h("img", { src: item.image, alt: item.summary }) : null,
      );
    case "permission":
      return h(
        "div",
        { class: `msg permission ${item.status}` },
        h("div", { class: "perm-q" }, item.status === "pending" ? "O Claude quer:" : item.status === "allowed" ? "Permitido:" : "Não permitido:"),
        h("pre", {}, item.summary),
        item.status === "pending"
          ? h(
              "div",
              { class: "perm-actions" },
              h("button", { class: "btn sm primary", onclick: () => void api.chatPermission(item.id, true) }, "Permitir"),
              h("button", { class: "btn sm", onclick: () => void api.chatPermission(item.id, false) }, "Negar"),
            )
          : null,
      );
    case "error":
      return h(
        "div",
        { class: "msg error" },
        item.text,
        /Configurações/.test(item.text) ? h("div", {}, h("button", { class: "btn sm primary", onclick: () => document.getElementById("settings")?.click() }, "Abrir Configurações")) : null,
      );
  }
}

/** Minimal, safe markdown: escapes HTML, then **bold**, `code`, code blocks, lists, paragraphs. */
export function markdown(src: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const inline = (s: string) =>
    esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>");
  const out: string[] = [];
  const blocks = src.split(/```/);
  blocks.forEach((b, i) => {
    if (i % 2) {
      out.push(`<pre>${esc(b.replace(/^[a-z]*\n/, ""))}</pre>`);
      return;
    }
    for (const para of b.split(/\n{2,}/)) {
      const lines = para.split("\n").filter((l) => l.trim());
      if (!lines.length) continue;
      if (lines.every((l) => /^\s*([-*]|\d+\.)\s/.test(l))) {
        const tag = /^\s*\d+\./.test(lines[0]) ? "ol" : "ul";
        out.push(`<${tag}>${lines.map((l) => `<li>${inline(l.replace(/^\s*([-*]|\d+\.)\s/, ""))}</li>`).join("")}</${tag}>`);
      } else if (/^#{1,4}\s/.test(lines[0]) && lines.length === 1) out.push(`<h4>${inline(lines[0].replace(/^#+\s/, ""))}</h4>`);
      else out.push(`<p>${lines.map(inline).join("<br>")}</p>`);
    }
  });
  return out.join("");
}
