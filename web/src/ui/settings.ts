/**
 * Settings (⚙): the user's own preferences, kept outside the projects — how
 * Claude Code signs in (Claude account or API key), the chat's default model
 * and effort, the agent's memories (global and of this project), the
 * recursos folder, the preview quality and the ElevenLabs keys used to
 * transcribe videos.
 */
import { iconButton } from "./icons.js";
import type { AgentStatus, SettingsView } from "../../../src/server/types.js";
import { api } from "../api.js";
import { desktop } from "../desktop.js";
import { h } from "./dom.js";
import { driveSettingsSection } from "./drive.js";
import { openAbout } from "./about.js";

const KEY_HELP = "https://console.anthropic.com/settings/keys";
const ELEVEN_HELP = "https://elevenlabs.io/app/settings/api-keys";

/** Live updates of Claude Code's sign-in while the dialog is open (fed by main.ts from the WebSocket). */
let agentListener: ((s: AgentStatus) => void) | null = null;
export function settingsAgentStatus(s: AgentStatus): void {
  agentListener?.(s);
}
let memoryListener: (() => void) | null = null;
export function settingsMemoryChanged(): void {
  memoryListener?.();
}

export interface SettingsOptions {
  /** Scrolls to a section when the dialog opens. */
  section?: "transcricao";
}

export async function openSettings(
  message: (text: string, kind?: "error" | "warn" | "info") => void,
  onSaved?: (s: SettingsView) => void,
  opts: SettingsOptions = {},
): Promise<void> {
  let s: SettingsView;
  try {
    s = await api.settings();
  } catch (e) {
    message((e as Error).message, "error");
    return;
  }

  const status = h("div", { class: "set-status" });
  const showStatus = (text: string, kind: "ok" | "error" | "" = "") => {
    status.textContent = text;
    status.className = `set-status ${kind}`;
  };

  // ---- Claude
  const keyState = h("div", { class: "set-key-state" });
  const keyInput = h("input", { type: "password", placeholder: "sk-ant-…", autocomplete: "off", spellcheck: false });
  const showKeyState = () => {
    keyState.className = `set-key-state ${s.apiKey.source}`;
    keyState.textContent =
      s.apiKey.source === "settings"
        ? `Chave salva (${s.apiKey.hint}).`
        : s.apiKey.source === "env"
          ? "Usando a variável ANTHROPIC_API_KEY deste computador."
          : "Nenhuma chave salva aqui. (Se você usa `ant auth login` neste computador, o chat usa essa conta.)";
    removeKey.hidden = s.apiKey.source !== "settings";
    testKey.disabled = s.apiKey.source !== "settings" && !keyInput.value.trim();
  };
  const saveKey = h("button", { class: "btn primary sm" }, "Salvar chave");
  const testKey = h("button", { class: "btn sm" }, "Testar");
  const removeKey = h("button", { class: "btn sm" }, "Remover");
  keyInput.addEventListener("input", showKeyState);
  saveKey.onclick = async () => {
    const k = keyInput.value.trim();
    if (!k) return showStatus("Cole a chave no campo.", "error");
    try {
      s = await api.saveSettings({ apiKey: k });
      keyInput.value = "";
      showKeyState();
      showStatus("Chave salva. Testando…");
      await api.checkKey();
      showStatus("Chave salva e funcionando.", "ok");
    } catch (e) {
      showStatus((e as Error).message, "error");
    }
  };
  testKey.onclick = async () => {
    showStatus("Testando…");
    try {
      await api.checkKey(keyInput.value.trim() || undefined);
      showStatus("A chave funciona.", "ok");
    } catch (e) {
      showStatus((e as Error).message, "error");
    }
  };
  removeKey.onclick = async () => {
    if (!confirm("Remover a chave da API salva neste computador?")) return;
    s = await api.saveSettings({ apiKey: null });
    showKeyState();
    showStatus("Chave removida.");
  };

  // ---- Claude Code account
  const authMode = h(
    "select",
    {},
    h("option", { value: "subscription", selected: s.agentAuth === "subscription" }, "Minha conta Claude (assinatura Pro/Max)"),
    h("option", { value: "apiKey", selected: s.agentAuth === "apiKey" }, "Chave da API (cobrada por uso no Claude Console)"),
  );
  const acct = h("div", { class: "set-acct" });
  const loginBox = h("div", { class: "set-login" });
  const keyRows = h("div", {});
  const code = h("input", { type: "text", placeholder: "cole aqui o código mostrado no navegador", autocomplete: "off", spellcheck: false });
  let agent: AgentStatus | null = null;
  const showAgent = (a: AgentStatus) => {
    agent = a;
    keyRows.hidden = s.agentAuth !== "apiKey";
    loginBox.replaceChildren();
    if (s.agentAuth === "apiKey") {
      acct.className = "set-acct";
      acct.textContent = "O Claude Code usa a chave da API abaixo.";
      return;
    }
    if (a.loggedIn) {
      acct.className = "set-acct ok";
      acct.textContent = `Conectado${a.email ? ` como ${a.email}` : ""}${a.subscriptionType ? ` (${a.subscriptionType})` : ""}.`;
      loginBox.append(h("button", { class: "btn sm", onclick: async () => showAgent(await api.agentLogout()) }, "Sair"));
      return;
    }
    acct.className = "set-acct none";
    acct.textContent = a.error ?? "O Claude Code ainda não está conectado à sua conta Claude.";
    const l = a.login;
    if (l.state === "waiting") {
      loginBox.append(
        h("p", { class: "hint" }, "Termine o login no navegador que abriu. Se a página mostrar um código, cole aqui:"),
        ...(l.url ? [h("p", { class: "hint" }, "Se o navegador não abriu: ", h("a", { href: l.url, target: "_blank", rel: "noreferrer" }, "abrir a página de login"))] : []),
        h(
          "div",
          { class: "set-field" },
          code,
          h("button", { class: "btn primary sm", onclick: async () => {
            if (!code.value.trim()) return;
            try {
              await api.agentLoginCode(code.value.trim());
              code.value = "";
              showStatus("Código enviado. Conferindo…");
            } catch (e) {
              showStatus((e as Error).message, "error");
            }
          } }, "Enviar código"),
          h("button", { class: "btn sm", onclick: async () => showAgent(await api.agentLoginCancel()) }, "Cancelar"),
        ),
      );
    } else {
      if (l.state === "error") loginBox.append(h("p", { class: "set-status error" }, `Login falhou: ${l.message}`));
      loginBox.append(
        h("button", { class: "btn primary sm", onclick: async () => {
          try {
            showAgent(await api.agentLogin());
          } catch (e) {
            showStatus((e as Error).message, "error");
          }
        } }, "Entrar com a conta Claude"),
      );
    }
  };
  authMode.onchange = async () => {
    await savePref({ agentAuth: authMode.value as SettingsView["agentAuth"] }, "Forma de entrar");
    showAgent(await api.agent());
  };
  agentListener = (a) => {
    const was = agent?.loggedIn;
    showAgent(a);
    if (a.loggedIn && !was) showStatus("Claude Code conectado.", "ok");
  };
  void api.agent().then(showAgent, (e) => showStatus((e as Error).message, "error"));

  // ---- Memories
  const memGlobal = h("textarea", { rows: 6, spellcheck: false, placeholder: "(vazia) Preferências que valem para todos os projetos." });
  const memProject = h("textarea", { rows: 6, spellcheck: false, placeholder: "(vazia) Decisões e combinados desta edição." });
  const memInfo = h("p", { class: "hint" });
  const loadMemory = async () => {
    try {
      const m = await api.memory();
      if (document.activeElement !== memGlobal) memGlobal.value = m.global;
      if (document.activeElement !== memProject) memProject.value = m.project;
      memInfo.textContent = `Arquivos: ${m.globalFile} e ${m.projectFile}`;
    } catch (e) {
      showStatus((e as Error).message, "error");
    }
  };
  memoryListener = () => void loadMemory();
  const memButtons = (which: "global" | "project", area: HTMLTextAreaElement, label: string) =>
    h(
      "div",
      { class: "set-field" },
      h("button", { class: "btn primary sm", onclick: async () => {
        try {
          await api.saveMemory({ [which]: area.value });
          showStatus(`${label} salva.`, "ok");
        } catch (e) {
          showStatus((e as Error).message, "error");
        }
      } }, "Salvar"),
      h("button", { class: "btn sm", onclick: async () => {
        if (!confirm(`Apagar tudo da ${label.toLowerCase()}?`)) return;
        area.value = "";
        await api.saveMemory({ [which]: "" });
        showStatus(`${label} limpa.`, "ok");
      } }, "Limpar"),
    );
  void loadMemory();

  const model = h("select", {}, ...s.models.map((m) => h("option", { value: m.id, selected: m.id === s.model, title: m.note }, `${m.label} — ${m.note}`)));
  const effort = h("select", {}, ...s.efforts.map((e) => h("option", { value: e.id, selected: e.id === s.effort }, e.label)));
  const savePref = async (patch: Parameters<typeof api.saveSettings>[0], what: string) => {
    try {
      s = await api.saveSettings(patch);
      showStatus(`${what} salvo.`, "ok");
      onSaved?.(s);
    } catch (e) {
      showStatus((e as Error).message, "error");
    }
  };
  model.onchange = () => void savePref({ model: model.value }, "Modelo padrão");
  effort.onchange = () => void savePref({ effort: effort.value as SettingsView["effort"] }, "Esforço padrão");

  // ---- Media
  const dir = h("input", { type: "text", value: s.recursosDir, spellcheck: false });
  const applyDir = async (v: string) => {
    await savePref({ recursosDir: v }, "Pasta de recursos");
    dir.value = s.recursosDir;
  };
  dir.addEventListener("change", () => void applyDir(dir.value));
  const pick = desktop
    ? h("button", { class: "btn sm", onclick: async () => {
        const d = await desktop!.pickFolder(dir.value);
        if (d) await applyDir(d);
      } }, "Escolher…")
    : null;
  const resetDir = h("button", { class: "btn sm", title: "Voltar para Documentos\\ChrisCut\\Recursos", onclick: () => void applyDir("") }, "Padrão");
  const proxy = h(
    "select",
    {},
    ...[
      [480, "Leve (480p): computadores mais fracos"],
      [720, "Normal (720p)"],
      [1080, "Alta (1080p): mais nítido, cópias maiores"],
    ].map(([v, l]) => h("option", { value: String(v), selected: v === s.proxySize }, String(l))),
  );
  proxy.onchange = () => void savePref({ proxySize: Number(proxy.value) as SettingsView["proxySize"] }, "Qualidade do preview");

  // ---- ElevenLabs keys (transcription)
  const elList = h("div", { class: "set-eleven" });
  const elKey = h("input", { type: "password", placeholder: "chave do ElevenLabs", autocomplete: "off", spellcheck: false });
  const elLabel = h("input", { type: "text", placeholder: "nome (opcional), ex.: conta 2", autocomplete: "off", spellcheck: false, class: "set-eleven-label" });
  const elAdd = h("button", { class: "btn primary sm" }, "Adicionar");
  const elUpdate = (next: SettingsView) => {
    s = next;
    showEleven();
  };
  const showEleven = () => {
    const keys = s.elevenLabsKeys ?? [];
    if (!keys.length) {
      elList.replaceChildren(h("p", { class: "set-eleven-empty" }, "Nenhuma chave ainda: adicione uma para transcrever vídeos."));
      return;
    }
    elList.replaceChildren(
      ...keys.map((k, i) => {
        const result = h("span", { class: "set-eleven-result" });
        const move = async (dir: -1 | 1) => {
          const ids = keys.map((x) => x.id);
          const j = i + dir;
          [ids[i], ids[j]] = [ids[j], ids[i]];
          try {
            elUpdate(await api.orderElevenLabsKeys(ids));
          } catch (e) {
            showStatus((e as Error).message, "error");
          }
        };
        return h(
          "div",
          { class: "set-eleven-key", "data-key": k.id },
          h("span", { class: "n" }, `${i + 1}.`),
          h("code", {}, k.hint),
          h("span", { class: "label" }, k.label ?? ""),
          h(
            "span",
            { class: "info" },
            k.lastError ? h("span", { class: "err" }, k.lastError) : null,
            k.lastUsedAt ? h("span", { class: "used" }, `usada ${fmtWhen(k.lastUsedAt)}`) : null,
            result,
          ),
          iconButton("up", "Subir (tentar antes)", () => void move(-1), { cls: "sm flat", disabled: i === 0 }),
          iconButton("down", "Descer (tentar depois)", () => void move(1), { cls: "sm flat", disabled: i === keys.length - 1 }),
          h("button", { class: "btn sm", onclick: async () => {
            result.className = "set-eleven-result";
            result.textContent = "testando…";
            try {
              const r = await api.testElevenLabsKey(k.id);
              result.className = "set-eleven-result ok";
              result.textContent = r.detail ? `funciona: ${r.detail}` : "funciona";
            } catch (e) {
              result.className = "set-eleven-result err";
              result.textContent = (e as Error).message;
            }
          } }, "Testar"),
          h("button", { class: "btn sm", onclick: async () => {
            if (!confirm(`Remover a chave ${k.hint}${k.label ? ` (${k.label})` : ""}?`)) return;
            try {
              elUpdate(await api.removeElevenLabsKey(k.id));
              showStatus("Chave do ElevenLabs removida.");
            } catch (e) {
              showStatus((e as Error).message, "error");
            }
          } }, "Remover"),
        );
      }),
    );
  };
  elAdd.onclick = async () => {
    const k = elKey.value.trim();
    if (!k) return showStatus("Cole a chave do ElevenLabs no campo.", "error");
    try {
      elUpdate(await api.addElevenLabsKey(k, elLabel.value.trim() || undefined));
      elKey.value = "";
      elLabel.value = "";
      showStatus("Chave do ElevenLabs adicionada.", "ok");
    } catch (e) {
      showStatus((e as Error).message, "error");
    }
  };
  elKey.addEventListener("keydown", (e) => e.key === "Enter" && elAdd.click());
  showEleven();
  const elHead = h("h3", { id: "set-transcricao" }, "Transcrição (ElevenLabs)");

  const row = (label: string, ...field: (HTMLElement | null)[]) => h("label", { class: "set-row" }, h("span", {}, label), h("div", { class: "set-field" }, ...field));
  const dlg = h(
    "dialog",
    { class: "settings" },
    h("header", {}, h("h2", {}, "Configurações"), iconButton("close", "Fechar", () => dlg.close(), { cls: "flat", key: "Esc" })),
    h(
      "div",
      { class: "body" },
      h("h3", {}, "Claude Code"),
      h(
        "p",
        { class: "hint" },
        "O chat roda o Claude Code neste computador: ele edita o projeto, cria animações e baixa arquivos sozinho, e pede permissão antes de apagar arquivos ou mexer fora da pasta do projeto.",
      ),
      row("Entrar com", authMode),
      acct,
      loginBox,
      keyRows,
      h("h3", {}, "Memórias do Claude"),
      h("p", { class: "hint" }, "O Claude lê as duas memórias em toda mensagem e anota sozinho o que aprender. Você pode editar ou limpar quando quiser."),
      h("label", { class: "set-mem" }, h("span", {}, "Memória permanente (todos os projetos)"), memGlobal, memButtons("global", memGlobal, "Memória permanente")),
      h("label", { class: "set-mem" }, h("span", {}, "Memória deste projeto"), memProject, memButtons("project", memProject, "Memória do projeto")),
      memInfo,
      row("Modelo padrão", model),
      row("Esforço padrão", effort),
      h("p", { class: "hint" }, "O modelo e o esforço também podem ser trocados no próprio chat; aqui fica o padrão das conversas novas."),
      h("h3", {}, "Mídia"),
      row("Pasta de recursos", dir, pick, resetDir),
      h("p", { class: "hint" }, "Transições, logos, vinhetas e músicas guardadas para todos os projetos."),
      row("Qualidade do preview", proxy),
      h("p", { class: "hint" }, "Tamanho das cópias otimizadas que o editor cria para tocar o vídeo com fluidez. O render final sempre usa os originais."),
      elHead,
      h(
        "p",
        { class: "hint" },
        "A transcrição dos vídeos usa o ElevenLabs. As chaves são tentadas em ordem; se uma ficar sem crédito, o app passa para a próxima. Crie chaves em ",
        h("a", { href: ELEVEN_HELP, target: "_blank", rel: "noreferrer" }, "elevenlabs.io"),
        ". Elas ficam guardadas só neste computador e nunca são mostradas de novo.",
      ),
      elList,
      h("div", { class: "set-field set-eleven-add" }, elKey, elLabel, elAdd),
      h("h3", { id: "set-drive" }, "Google Drive"),
      driveSettingsSection(showStatus),
      status,
      h(
        "p",
        { class: "set-foot" },
        `ChrisCut ${s.version} · configurações em ${s.settingsFile} · `,
        h("button", { type: "button", class: "linkish", onclick: () => (dlg.close(), void openAbout(message)) }, "Sobre o ChrisCut"),
      ),
    ),
  );
  keyRows.append(
    h(
      "p",
      { class: "hint" },
      "A chave é cobrada por uso numa conta do Claude Console. Crie uma em ",
      h("a", { href: KEY_HELP, target: "_blank", rel: "noreferrer" }, "console.anthropic.com"),
      " e cole aqui. Ela fica guardada só neste computador",
      s.desktop ? ", protegida pelo Windows." : ".",
    ),
    row("Chave da API", keyInput, saveKey, testKey, removeKey),
    keyState,
  );
  keyRows.hidden = s.agentAuth !== "apiKey";
  showKeyState();
  dlg.addEventListener("close", () => {
    agentListener = null;
    memoryListener = null;
    dlg.remove();
  });
  document.body.appendChild(dlg);
  dlg.showModal();
  if (opts.section === "transcricao") {
    elHead.scrollIntoView({ block: "start" });
    elKey.focus();
  }
}

/** "hoje às 14:05", "em 03/12/2026". */
function fmtWhen(ms: number): string {
  const d = new Date(ms);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? `hoje às ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
    : `em ${d.toLocaleDateString("pt-BR")}`;
}
