/**
 * The AI assistants (Claude, ChatGPT/Codex, Gemini, OpenCode) as cards:
 * what was found on this computer (an installed CLI, an account it already
 * signed in to, a key in an environment variable), download with progress,
 * sign-in in the browser, an API key instead, and the default assistant of
 * the chat. Used by Configurações › Assistentes de IA and by the first-run
 * setup (onboarding.ts).
 *
 * Live updates: main.ts forwards the WebSocket's "agents"/"agent" events
 * (agentsChanged, agentsClaudeStatus); without them (the setup page) the
 * panel polls while a download or a sign-in is going on.
 */
import type { AgentId, AgentStatus, AgentSummary } from "../../../src/server/types.js";
import { api } from "../api.js";
import { h } from "./dom.js";
import { inlineIcon } from "./icons.js";

export interface AgentsPanelOptions {
  message(text: string, kind?: "error" | "warn" | "info" | "ok"): void;
  /** The default assistant changed. */
  onDefault?(id: AgentId): void;
  /** Called after every refresh (the setup enables "Continuar" once one is ready). */
  onUpdate?(list: AgentSummary[], def: AgentId): void;
}

export interface AgentsPanel {
  el: HTMLElement;
  refresh(): Promise<void>;
  dispose(): void;
}

const live = new Set<AgentsPanel>();
const claudeListeners = new Set<(s: AgentStatus) => void>();
/** An install or sign-in changed (WebSocket "agents"). */
export function agentsChanged(): void {
  for (const p of live) void p.refresh();
}
/** Claude Code's sign-in changed (WebSocket "agent"). */
export function agentsClaudeStatus(s: AgentStatus): void {
  for (const fn of claudeListeners) fn(s);
  agentsChanged();
}

/** Sign-in button labels by assistant. */
const SIGN_IN: Partial<Record<AgentId, string>> = {
  claude: "Entrar com a conta Claude",
  codex: "Entrar com a conta ChatGPT",
  gemini: "Entrar com a conta Google",
};
/** Monogram of each assistant (no vendor logos). */
const MARK: Record<AgentId, string> = { claude: "C", codex: "G", gemini: "G", opencode: "O" };

export function agentsPanel(o: AgentsPanelOptions): AgentsPanel {
  const el = h("div", { class: "ag-list" }, h("p", { class: "ag-loading" }, "Procurando assistentes neste computador…"));
  let list: AgentSummary[] = [];
  let def: AgentId = "claude";
  let claude: AgentStatus | null = null;
  /** Key fields the user opened (kept open across refreshes). */
  const keyOpen = new Set<AgentId>();
  const keyDraft = new Map<AgentId, string>();
  const codeDraft = { value: "" };
  let timer = 0;
  let disposed = false;

  const busy = () => list.some((a) => a.installing || a.login?.status === "running") || claude?.login.state === "waiting";
  const schedule = () => {
    clearTimeout(timer);
    if (!disposed) timer = window.setTimeout(() => void refresh(), busy() ? 1000 : 6000);
  };

  async function refresh(): Promise<void> {
    try {
      // Claude Code's status first: it also refreshes Claude's sign-in in the list.
      const c = await api.agent().catch(() => null);
      const r = await api.agents();
      list = r.agents;
      def = r.default;
      claude = c;
      render();
      o.onUpdate?.(list, def);
    } catch (e) {
      el.replaceChildren(h("p", { class: "ag-error" }, `Não consegui ler os assistentes: ${(e as Error).message}`));
    }
    schedule();
  }

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) o.message(ok, "ok");
    } catch (e) {
      o.message((e as Error).message, "error");
    }
    await refresh();
  };

  function render(): void {
    // Typing in a field: keep it (and its focus) and only refresh the rest at the next tick.
    const focused = document.activeElement as HTMLElement | null;
    if (focused && el.contains(focused) && focused.tagName === "INPUT" && (focused as HTMLInputElement).type !== "radio") return;
    el.replaceChildren(...list.map(card));
  }

  function card(a: AgentSummary): HTMLElement {
    const installed = !!a.install;
    const isDefault = a.id === def;
    const radio = h("input", { type: "radio", name: "ag-default", value: a.id, checked: isDefault, disabled: !a.ready && !isDefault });
    radio.onchange = () =>
      void act(async () => {
        await api.saveSettings({ agent: a.id });
        def = a.id;
        o.onDefault?.(a.id);
      }, `${a.name} é o assistente padrão do chat.`);

    // ---- installation line
    let install: HTMLElement;
    if (a.installing) {
      const { received, total } = a.installing;
      const pct = total ? Math.round((received / total) * 100) : 0;
      install = h(
        "li",
        { class: "busy" },
        h("span", { class: "ag-ico" }, inlineIcon("download", 14)),
        h(
          "span",
          { class: "ag-progress-wrap" },
          h("span", {}, total ? `Baixando… ${mb(received)} de ${mb(total)}` : `Baixando… ${mb(received)}`),
          h("span", { class: "ag-progress" }, h("span", { style: `width:${pct}%` })),
        ),
      );
    } else if (a.install) {
      const where = a.install.source === "app" ? "baixado pelo ChrisCut" : "já estava neste computador";
      install = h(
        "li",
        { class: "ok" },
        h("span", { class: "ag-ico" }, inlineIcon("check", 14)),
        h("span", { title: a.install.path }, `Instalado${a.install.version ? ` (versão ${a.install.version})` : ""}, ${where}`),
      );
    } else {
      install = h("li", { class: "todo" }, h("span", { class: "ag-ico" }, inlineIcon("download", 14)), h("span", {}, "Não instalado"));
    }

    // ---- sign-in line
    const signingIn = a.login?.status === "running" || (a.id === "claude" && claude?.login.state === "waiting");
    const auth = a.auth.ok
      ? h("li", { class: "ok" }, h("span", { class: "ag-ico" }, inlineIcon("check", 14)), h("span", {}, `Conectado: ${a.auth.via ?? "pronto"}`))
      : signingIn
        ? h("li", { class: "busy" }, h("span", { class: "ag-ico spin" }, inlineIcon("refresh", 14)), h("span", {}, "Esperando você entrar no navegador…"))
        : h("li", { class: "todo" }, h("span", { class: "ag-ico" }, inlineIcon("lock", 14)), h("span", {}, "Falta entrar na conta ou usar uma chave"));

    // ---- actions
    const actions = h("div", { class: "ag-actions" });
    if (!installed && !a.installing)
      actions.append(
        h(
          "button",
          { class: "btn primary sm", "data-act": "install", onclick: () => void act(() => api.agentInstall(a.id)) },
          inlineIcon("download", 14),
          a.error ? "Tentar de novo" : "Baixar e instalar",
        ),
      );
    const keyInfo = a.id === "claude" ? { provider: "anthropic", label: "Chave da API da Anthropic", url: "https://console.anthropic.com/settings/keys" } : a.savedKey;
    if (installed && !a.auth.ok && !signingIn && SIGN_IN[a.id])
      actions.append(
        h(
          "button",
          {
            class: "btn primary sm",
            "data-act": "login",
            onclick: () =>
              void act(async () => {
                if (a.id !== "claude") return api.agentSignIn(a.id);
                // Signing in with the account: Claude Code uses it (not a saved API key).
                await api.saveSettings({ agentAuth: "subscription" });
                return api.agentLogin();
              }),
          },
          SIGN_IN[a.id]!,
        ),
      );
    if (signingIn)
      actions.append(
        h("button", { class: "btn sm", onclick: () => void act(() => (a.id === "claude" ? api.agentLoginCancel() : api.agentSignInCancel(a.id))) }, "Cancelar"),
      );
    if (keyInfo && (!a.auth.ok || /chave/.test(a.auth.via ?? "")))
      actions.append(
        h(
          "button",
          {
            class: "btn sm flat",
            "data-act": "key",
            onclick: () => {
              if (keyOpen.has(a.id)) keyOpen.delete(a.id);
              else keyOpen.add(a.id);
              el.replaceChildren(...list.map(card));
              el.querySelector<HTMLInputElement>(`[data-agent="${a.id}"] .ag-key input`)?.focus();
            },
          },
          inlineIcon("lock", 13),
          a.auth.ok ? "Chave da API" : "Usar uma chave da API",
        ),
      );
    if (a.install?.source === "app" && !a.installing)
      actions.append(
        h(
          "button",
          {
            class: "btn sm flat ag-remove",
            onclick: () => {
              if (confirm(`Remover o ${a.name} baixado pelo ChrisCut?`)) void act(() => api.agentUninstall(a.id), `${a.name} removido.`);
            },
          },
          "Remover",
        ),
      );

    // ---- Claude: the code the browser shows
    const extra: HTMLElement[] = [];
    if (a.id === "claude" && claude?.login.state === "waiting") {
      const code = h("input", { type: "text", placeholder: "código mostrado no navegador (se pedir)", autocomplete: "off", spellcheck: false, value: codeDraft.value });
      code.oninput = () => (codeDraft.value = code.value);
      const url = claude.login.url;
      extra.push(
        h(
          "div",
          { class: "ag-key" },
          code,
          h(
            "button",
            {
              class: "btn primary sm",
              onclick: () =>
                void act(async () => {
                  if (!code.value.trim()) return;
                  await api.agentLoginCode(code.value.trim());
                  codeDraft.value = "";
                }),
            },
            "Enviar código",
          ),
        ),
        url ? h("p", { class: "ag-hint" }, "O navegador não abriu? ", h("a", { href: url, target: "_blank", rel: "noreferrer" }, "Abrir a página de login")) : h("span", {}),
      );
    }
    if (a.login?.status === "running" && a.login.url)
      extra.push(h("p", { class: "ag-hint" }, "O navegador não abriu? ", h("a", { href: a.login.url, target: "_blank", rel: "noreferrer" }, "Abrir a página de login")));
    if (a.id === "claude" && claude?.login.state === "error") extra.push(h("p", { class: "ag-error" }, `Login falhou: ${claude.login.message}`));
    if (a.login?.status === "error") extra.push(h("p", { class: "ag-error" }, `Login falhou: ${a.login.message ?? "tente de novo"}`));
    if (a.error && !a.installing) extra.push(h("p", { class: "ag-error" }, a.error));
    if (!a.auth.ok && a.auth.envFound && keyInfo)
      extra.push(
        h(
          "div",
          { class: "ag-found" },
          inlineIcon("spark", 14),
          h("span", {}, "Achei uma chave na variável ", h("code", {}, a.auth.envFound), " deste computador."),
          h(
            "button",
            { class: "btn sm primary", "data-act": "env-key", onclick: () => void act(() => api.agentKeyFromEnv(keyInfo.provider, a.auth.envFound!), "Chave guardada no ChrisCut.") },
            "Usar essa chave",
          ),
        ),
      );

    // ---- API key
    if (keyInfo && keyOpen.has(a.id)) {
      const saved = a.id === "claude" ? /chave/.test(a.auth.via ?? "") : !!a.savedKey?.saved;
      const input = h("input", { type: "password", placeholder: keyInfo.label, autocomplete: "off", spellcheck: false, value: keyDraft.get(a.id) ?? "" });
      input.oninput = () => keyDraft.set(a.id, input.value);
      const save = () =>
        void act(async () => {
          const k = input.value.trim();
          if (!k) throw new Error("Cole a chave no campo.");
          // An Anthropic key is tried before it is kept (a cheap call to the API).
          if (keyInfo.provider === "anthropic") await api.checkKey(k);
          await api.agentKey(keyInfo.provider, k);
          keyDraft.delete(a.id);
          keyOpen.delete(a.id);
          input.blur();
        }, "Chave salva neste computador.");
      input.onkeydown = (e) => e.key === "Enter" && save();
      extra.push(
        h(
          "div",
          { class: "ag-key" },
          input,
          h("button", { class: "btn primary sm", onclick: save }, "Salvar"),
          saved ? h("button", { class: "btn sm", onclick: () => void act(() => api.agentKey(keyInfo.provider, null), "Chave removida.") }, "Remover chave") : null,
        ),
        h(
          "p",
          { class: "ag-hint" },
          "Cobrada por uso na conta do fornecedor. ",
          h("a", { href: keyInfo.url, target: "_blank", rel: "noreferrer" }, "Criar uma chave"),
          ". Fica guardada só neste computador.",
        ),
      );
    }
    if (a.id === "opencode" && !installed)
      extra.push(h("p", { class: "ag-hint" }, "Funciona sem conta, com os modelos gratuitos do OpenCode. As chaves salvas nos outros assistentes também valem aqui."));

    return h(
      "div",
      { class: `ag-card${a.ready ? " ready" : ""}${isDefault ? " default" : ""}`, "data-agent": a.id },
      h("div", { class: `ag-mark ag-mark-${a.id}`, "aria-hidden": "true" }, MARK[a.id]),
      h(
        "div",
        { class: "ag-body" },
        h(
          "div",
          { class: "ag-title" },
          h("b", {}, a.name),
          h("span", { class: "ag-vendor" }, a.vendor),
          a.ready ? h("span", { class: "ag-badge ok" }, "Pronto") : null,
        ),
        h("p", { class: "ag-blurb" }, a.blurb),
        h("ul", { class: "ag-checks" }, install, auth),
        actions,
        ...extra,
      ),
      h("label", { class: "ag-default", "data-tip": a.ready ? "Assistente das conversas novas" : "Instale e entre na conta para usar" }, radio, h("span", {}, "Padrão")),
    );
  }

  const onClaude = (s: AgentStatus) => {
    claude = s;
  };
  claudeListeners.add(onClaude);
  const onFocus = () => void refresh();
  window.addEventListener("focus", onFocus);
  const panel: AgentsPanel = {
    el,
    refresh,
    dispose: () => {
      disposed = true;
      clearTimeout(timer);
      live.delete(panel);
      claudeListeners.delete(onClaude);
      window.removeEventListener("focus", onFocus);
    },
  };
  live.add(panel);
  void refresh();
  return panel;
}

function mb(n: number): string {
  return `${(n / 1024 / 1024).toFixed(n > 100 * 1024 * 1024 ? 0 : 1).replace(".", ",")} MB`;
}
