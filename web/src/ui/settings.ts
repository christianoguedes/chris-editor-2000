/**
 * Settings (⚙): the user's own preferences, kept outside the projects — the
 * Claude API key, the chat's default model and effort, the recursos folder
 * and the preview quality.
 */
import type { SettingsView } from "../../../src/server/types.js";
import { api } from "../api.js";
import { desktop } from "../desktop.js";
import { h } from "./dom.js";

const KEY_HELP = "https://console.anthropic.com/settings/keys";

export async function openSettings(message: (text: string, kind?: "error" | "warn" | "info") => void, onSaved?: (s: SettingsView) => void): Promise<void> {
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
  const resetDir = h("button", { class: "btn sm", title: "Voltar para Documentos\\chris-editor\\Recursos", onclick: () => void applyDir("") }, "Padrão");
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

  const row = (label: string, ...field: (HTMLElement | null)[]) => h("label", { class: "set-row" }, h("span", {}, label), h("div", { class: "set-field" }, ...field));
  const dlg = h(
    "dialog",
    { class: "settings" },
    h("header", {}, h("h2", {}, "Configurações"), h("button", { class: "icon", title: "Fechar", onclick: () => dlg.close() }, "✕")),
    h(
      "div",
      { class: "body" },
      h("h3", {}, "Chat com o Claude"),
      h(
        "p",
        { class: "hint" },
        "O chat usa a API do Claude, cobrada por uso numa conta do Claude Console (separada da assinatura do claude.ai). Crie uma chave em ",
        h("a", { href: KEY_HELP, target: "_blank", rel: "noreferrer" }, "console.anthropic.com"),
        " e cole aqui. Ela fica guardada só neste computador",
        s.desktop ? ", protegida pelo Windows." : ".",
      ),
      row("Chave da API", keyInput, saveKey, testKey, removeKey),
      keyState,
      row("Modelo padrão", model),
      row("Esforço padrão", effort),
      h("p", { class: "hint" }, "O modelo e o esforço também podem ser trocados no próprio chat; aqui fica o padrão das conversas novas."),
      h("h3", {}, "Mídia"),
      row("Pasta de recursos", dir, pick, resetDir),
      h("p", { class: "hint" }, "Transições, logos, vinhetas e músicas guardadas para todos os projetos."),
      row("Qualidade do preview", proxy),
      h("p", { class: "hint" }, "Tamanho das cópias otimizadas que o editor cria para tocar o vídeo com fluidez. O render final sempre usa os originais."),
      status,
      h("p", { class: "set-foot" }, `chris-editor-2000 ${s.version} · configurações em ${s.settingsFile}`),
    ),
  );
  showKeyState();
  dlg.addEventListener("close", () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
}
