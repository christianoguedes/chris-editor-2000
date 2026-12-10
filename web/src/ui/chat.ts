/**
 * Chat panel: a front end for Claude Code running on the user's machine (the
 * local server drives the CLI). This panel shows the conversation live from
 * the WebSocket events, sends messages with the editor context (exact time,
 * selection, in/out marks; the server adds what is on screen) and answers
 * the agent's permission requests (deleting files, changing things outside
 * the project).
 */
import { iconButton, inlineIcon, setIcon } from "./icons.js";
import type { AgentStatus, ChatContext, ChatEvent, ChatItem, ChatState } from "../../../src/server/types.js";
import { api } from "../api.js";
import { h } from "./dom.js";

export interface ChatEnv {
  context(): ChatContext;
  message(text: string, kind?: "error" | "warn" | "info"): void;
  /** Opens Configurações (at the assistants). */
  openSettings?(section?: "assistentes"): void;
}

const CONFIGURE = "__configurar";

export class ChatPanel {
  private root = h("div", { class: "chat" });
  private list = h("div", { class: "chat-list" });
  private input = h("textarea", { rows: 2, placeholder: "Peça uma edição ao Claude…" });
  private send = iconButton("send", "Enviar", () => void (this.state?.busy ? api.chatStop() : this.submit()), { cls: "primary chat-send", key: "Enter" });
  private agent = h("select", { class: "chat-agent", "data-tip": "Assistente" });
  private title = h("span", { class: "chat-title-name" }, "Claude");
  private model = h("select", { class: "chat-model", "data-tip": "Modelo" });
  private effort = h("select", { class: "chat-effort", "data-tip": "Esforço: quanto o modelo pensa antes de agir (mais esforço = mais lento e mais caro)" });
  private files = h("input", { type: "file", multiple: true, hidden: true });
  private chips = h("div", { class: "chat-files", hidden: true });
  /** Files attached to the next message (uploaded to <project>/anexos). */
  private attached: { path: string; name: string }[] = [];
  private uploading = 0;
  private state: ChatState | null = null;
  private els: HTMLElement[] = [];
  /** "Sign in" notice when Claude Code is not connected to an account. */
  private loginNote = h("div", { class: "chat-login", hidden: true });

  constructor(host: HTMLElement, private readonly env: ChatEnv) {
    const head = h(
      "div",
      { class: "chat-head" },
      h("span", { class: "chat-title" }, inlineIcon("spark", 15), this.title),
      h("div", { class: "spacer" }),
      iconButton("newChat", "Nova conversa (apaga esta)", () => void this.reset(), { cls: "sm flat" }),
    );
    this.agent.addEventListener("change", () => void this.switchAgent(this.agent.value));
    this.model.addEventListener("change", () => void this.configure({ model: this.model.value }));
    this.effort.addEventListener("change", () => void this.configure({ effort: this.effort.value }));
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void this.submit();
      } else if (e.key === "Escape") this.input.blur();
    });
    this.input.addEventListener("input", () => this.autosize());
    this.input.addEventListener("paste", (e) => {
      const list = [...(e.clipboardData?.files ?? [])];
      if (list.length) {
        e.preventDefault();
        void this.attach(list);
      }
    });
    this.files.addEventListener("change", () => {
      void this.attach([...(this.files.files ?? [])]);
      this.files.value = "";
    });
    const composer = h(
      "div",
      { class: "chat-composer" },
      this.chips,
      this.input,
      h(
        "div",
        { class: "chat-bar" },
        iconButton("attach", "Anexar arquivos (ou arraste para cá)", () => this.files.click(), { cls: "sm flat chat-attach" }),
        this.agent,
        this.model,
        this.effort,
        h("span", { class: "spacer" }),
        this.send,
      ),
      this.files,
    );
    // Drop files anywhere on the panel.
    this.root.addEventListener("dragover", (e) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      this.root.classList.add("drop");
    });
    this.root.addEventListener("dragleave", (e) => {
      if (!this.root.contains(e.relatedTarget as Node)) this.root.classList.remove("drop");
    });
    this.root.addEventListener("drop", (e) => {
      this.root.classList.remove("drop");
      const list = [...(e.dataTransfer?.files ?? [])];
      if (!list.length) return;
      e.preventDefault();
      e.stopPropagation();
      void this.attach(list);
    });
    this.root.append(head, this.loginNote, this.list, composer);
    openSettingsHook = () => this.openSettings();
    host.appendChild(this.root);
    void this.load();
  }

  private autosize(): void {
    this.input.style.height = "auto";
    this.input.style.height = `${Math.min(200, this.input.scrollHeight)}px`;
  }

  /** Uploads files to the project's anexos/ folder; they go with the next message. */
  private async attach(list: File[]): Promise<void> {
    for (const f of list) {
      this.uploading++;
      this.renderChips();
      try {
        const r = await api.chatAttach(f);
        this.attached.push({ path: r.path, name: r.name });
      } catch (e) {
        this.env.message(`Anexo ${f.name}: ${(e as Error).message}`, "error");
      } finally {
        this.uploading--;
        this.renderChips();
      }
    }
    this.input.focus();
  }

  private renderChips(): void {
    this.chips.hidden = !this.attached.length && !this.uploading;
    this.chips.replaceChildren(
      ...this.attached.map((f, i) =>
        h(
          "span",
          { class: "chat-file", title: f.path },
          inlineIcon(/\.(png|jpe?g|gif|webp)$/i.test(f.name) ? "image" : /\.(mp4|mov|webm|mkv)$/i.test(f.name) ? "video" : "transcript", 13),
          h("span", { class: "n" }, f.name),
          iconButton("close", "Tirar o anexo", () => {
            this.attached.splice(i, 1);
            this.renderChips();
          }, { cls: "sm flat" }),
        ),
      ),
      this.uploading ? h("span", { class: "chat-file up" }, "Enviando…") : "",
    );
    this.send.disabled = this.uploading > 0;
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

  /** Assistants changed (installed, signed in): refresh the picker only, the conversation stays as it is. */
  async onAgents(): Promise<void> {
    if (this.agentsTimer) return;
    this.agentsTimer = window.setTimeout(async () => {
      this.agentsTimer = 0;
      try {
        const s = await api.chat();
        if (this.state) {
          this.state.agents = s.agents;
          this.renderAgents();
        }
      } catch {
        /* next event */
      }
    }, 400);
  }
  private agentsTimer = 0;
  private lastClaude: AgentStatus | null = null;

  /** Sign-in state of Claude Code (from the server). */
  onAgent(s: AgentStatus): void {
    this.lastClaude = s;
    const out = s.agentAuth === "subscription" && !s.loggedIn && (this.state?.agent ?? "claude") === "claude";
    this.loginNote.hidden = !out;
    if (out)
      this.loginNote.replaceChildren(
        h("span", {}, s.error ? `Claude Code: ${s.error}` : "O Claude Code ainda não está conectado à sua conta Claude."),
        h("button", { class: "btn sm primary", onclick: () => this.openSettings() }, "Entrar"),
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

  private openSettings(): void {
    if (this.env.openSettings) this.env.openSettings("assistentes");
    else document.getElementById("settings")?.click();
  }

  private agentName(): string {
    return this.state?.agents.find((a) => a.id === this.state!.agent)?.name ?? "assistente";
  }

  /** The assistant picker: the ready ones (and the current one), then "Configurar…". */
  private renderAgents(): void {
    const s = this.state!;
    const shown = s.agents.filter((a) => a.ready || a.id === s.agent);
    this.agent.replaceChildren(
      ...shown.map((a) => h("option", { value: a.id, selected: a.id === s.agent }, a.ready ? a.name : `${a.name} (não configurado)`)),
      h("option", { value: CONFIGURE }, "Configurar assistentes…"),
    );
    this.agent.title = `${s.agents.find((a) => a.id === s.agent)?.vendor ?? ""}`;
    this.title.textContent = this.agentName();
    // The top bar's chat button carries the assistant's name too.
    const top = document.querySelector("#chatToggle .chat-toggle-name");
    if (top) top.textContent = this.agentName();
    this.input.placeholder = `Peça uma edição ao ${this.agentName()}…`;
  }

  private async switchAgent(id: string): Promise<void> {
    if (id === CONFIGURE) {
      this.agent.value = this.state?.agent ?? "claude";
      this.openSettings();
      return;
    }
    if (id === this.state?.agent) return;
    await this.configure({ agent: id as ChatState["agent"] });
    if (this.lastClaude) this.onAgent(this.lastClaude);
    if (id !== "claude") {
      // Start it now: its models show up before the first message.
      this.model.disabled = true;
      try {
        this.setState(await api.chatPrepare());
      } catch (e) {
        this.env.message(`Chat: ${(e as Error).message}`, "error");
      } finally {
        this.model.disabled = false;
      }
    }
  }

  private setState(s: ChatState): void {
    this.state = s;
    this.renderAgents();
    this.model.replaceChildren(...s.models.map((m) => h("option", { value: m.id, selected: m.id === s.model, title: m.note }, m.label)));
    this.model.hidden = !s.models.length;
    this.effort.replaceChildren(...s.efforts.map((e) => h("option", { value: e.id, selected: e.id === s.effort }, e.label)));
    this.effort.hidden = !s.efforts.length;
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
      h("p", { class: "chat-lead" }, `O ${this.agentName()} roda no seu computador e edita junto com você:`),
      h(
        "ul",
        { class: "chat-can" },
        ...(
          [
            ["select", "Altera o projeto na hora", "Ctrl+Z desfaz"],
            ["motion", "Cria animações HyperFrames", ""],
            ["download", "Baixa arquivos e músicas", ""],
            ["eye", "Olha os quadros do vídeo", ""],
            ["render", "Começa renders", ""],
            ["lock", "Pede permissão para apagar", "ou sair da pasta"],
          ] as const
        ).map(([ic, t, sub]) => h("li", {}, inlineIcon(ic, 14), h("span", {}, t, sub ? h("em", {}, ` · ${sub}`) : null))),
      ),
      h(
        "p",
        { class: "chat-cost" },
        inlineIcon("info", 13),
        h(
          "span",
          {},
          this.state?.agent === "opencode"
            ? "Os modelos gratuitos do OpenCode não custam nada; os outros consomem créditos da conta do fornecedor."
            : `Cada mensagem consome créditos da sua conta ${this.state?.agents.find((a) => a.id === this.state!.agent)?.vendor ?? ""} (da API ou do limite do seu plano).`,
        ),
      ),
      h("p", { class: "chat-lead" }, "Experimente:"),
      ...[
        "Cria uma tarja com o nome Ana Souza, Reitora, aparecendo aqui por 4 segundos",
        "Deixa as legendas da transcrição com a animação Karaokê",
        "Coloca uma fusão de 0,5 s entre todos os cortes da trilha de baixo",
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
    setIcon(this.send, busy ? "stop" : "send");
    this.send.dataset.tip = busy ? `Interromper o ${this.agentName()}` : "Enviar";
    this.send.setAttribute("aria-label", busy ? "Parar" : "Enviar");
  }

  private async submit(): Promise<void> {
    const text = this.input.value.trim();
    if ((!text && !this.attached.length) || this.state?.busy || this.uploading) return;
    const files = this.attached.map((f) => f.path);
    this.input.value = "";
    this.autosize();
    this.attached = [];
    this.renderChips();
    try {
      await api.chatSend(text || "Veja os arquivos anexados.", this.env.context(), files);
    } catch (e) {
      this.input.value = text;
      this.env.message(`Chat: ${(e as Error).message}`, "error");
    }
  }

  private async configure(o: { model?: string; effort?: string; agent?: ChatState["agent"] }): Promise<void> {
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

/** How an error item opens Configurações (set by the panel). */
let openSettingsHook: (() => void) | null = null;

function itemEl(item: ChatItem): HTMLElement {
  switch (item.kind) {
    case "user":
      return h(
        "div",
        { class: "msg user" },
        item.text,
        item.files?.length ? h("div", { class: "msg-files" }, ...item.files.map((f) => h("span", { class: "chat-file" }, inlineIcon("attach", 12), f.split("/").pop()!))) : null,
      );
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
        h("div", { class: "perm-q" }, item.status === "pending" ? "O assistente quer:" : item.status === "allowed" ? "Permitido:" : "Não permitido:"),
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
        /Configurações/.test(item.text) ? h("div", {}, h("button", { class: "btn sm primary", onclick: () => openSettingsHook?.() }, "Abrir Configurações")) : null,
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
