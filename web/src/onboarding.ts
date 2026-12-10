/**
 * onboarding.html: the first-run setup. It walks through everything that
 * needs configuring (AI assistants, transcription, performance, folders),
 * starting from what is already on this computer (installed CLIs, accounts
 * they signed in to, keys in environment variables). Served by
 * src/server/setup-server.ts; the desktop app shows it until it is finished
 * or skipped (settings.onboarded), and again from Ajuda › Configuração
 * inicial. Works in a browser too (`chriscut setup --open`).
 */
import type { AccelerationView, AgentSummary, SettingsView } from "../../src/server/types.js";
import { api } from "./api.js";
import { desktop } from "./desktop.js";
import { agentsPanel, type AgentsPanel } from "./ui/agents-panel.js";
import { h } from "./ui/dom.js";
import { inlineIcon } from "./ui/icons.js";

type StepId = "welcome" | "assistentes" | "transcricao" | "desempenho" | "preferencias" | "pronto";
const STEPS: StepId[] = ["welcome", "assistentes", "transcricao", "desempenho", "preferencias", "pronto"];

const $ = (id: string) => document.getElementById(id)!;
const body = $("body");
const next = $("next") as HTMLButtonElement;
const back = $("back") as HTMLButtonElement;
const statusEl = $("status");

let step = 0;
let settings: SettingsView;
let agents: AgentSummary[] = [];
let panel: AgentsPanel | null = null;
let accel: AccelerationView | null = null;

function status(text: string, kind: "ok" | "error" | "" = ""): void {
  statusEl.textContent = text;
  statusEl.className = `ob-foot-status ${kind}`;
  if (kind === "ok") setTimeout(() => statusEl.textContent === text && status(""), 4000);
}
const message = (text: string, kind?: string) => status(text, kind === "ok" ? "ok" : kind === "error" ? "error" : "");

async function save(patch: Parameters<typeof api.saveSettings>[0], ok?: string): Promise<void> {
  try {
    settings = await api.saveSettings(patch);
    if (ok) status(ok, "ok");
  } catch (e) {
    status((e as Error).message, "error");
  }
}

function renderSteps(): void {
  $("steps").replaceChildren(...STEPS.map((_, i) => h("li", { class: i < step ? "done" : i === step ? "on" : "" })));
  back.hidden = step === 0;
  $("skip").hidden = step === STEPS.length - 1;
}

function go(i: number): void {
  panel?.dispose();
  panel = null;
  step = Math.max(0, Math.min(STEPS.length - 1, i));
  status("");
  renderSteps();
  body.scrollTop = 0;
  const id = STEPS[step];
  body.dataset.step = id;
  body.replaceChildren(...VIEWS[id]());
}

const feature = (ico: string, title: string, text: string) => h("li", {}, h("span", {}, inlineIcon(ico, 19)), h("span", {}, h("b", {}, title), h("small", {}, text)));

const VIEWS: Record<StepId, () => HTMLElement[]> = {
  welcome: () => {
    next.textContent = "Começar";
    return [
      h("p", { class: "ob-kicker" }, "Bem-vindo"),
      h("h1", {}, "Edite vídeos com um ", h("em", {}, "assistente de IA"), " ao seu lado"),
      h(
        "p",
        { class: "ob-lead" },
        "O ChrisCut corta, legenda e anima seus vídeos verticais. O assistente trabalha no seu computador: mexe no projeto, cria animações e confere o resultado junto com você.",
      ),
      h(
        "ul",
        { class: "ob-features" },
        feature("spark", "Converse com Claude, ChatGPT ou Gemini", "Use a conta que você já tem. Nada vem embutido: baixamos só o que você escolher."),
        feature("transcript", "Transcrição e cortes automáticos", "Legendas animadas a partir da fala, pausas removidas num clique."),
        feature("gauge", "Rápido no seu computador", "Preview fluido e render pela placa de vídeo quando houver uma."),
      ),
      h("p", { class: "ob-note" }, inlineIcon("info", 14), "Leva uns 2 minutos. Tudo pode ser mudado depois em Configurações."),
    ];
  },

  assistentes: () => {
    next.textContent = "Continuar";
    const found = h("div", { class: "ob-found" });
    panel = agentsPanel({
      message,
      onUpdate: (list) => {
        agents = list;
        const items: string[] = [];
        for (const a of list) {
          if (a.install?.source === "system") items.push(`${a.name} instalado`);
          if (a.auth.ok && /conta|variável/.test(a.auth.via ?? "")) items.push(`${a.name}: ${a.auth.via}`);
          if (a.auth.envFound) items.push(`chave ${a.auth.envFound}`);
        }
        found.replaceChildren(
          ...(items.length
            ? [...new Set(items)].map((t) => h("span", {}, inlineIcon("check", 12), t))
            : [h("span", { class: "none" }, "Nada encontrado neste computador: baixe um abaixo")]),
        );
        next.textContent = list.some((a) => a.ready) ? "Continuar" : "Pular por enquanto";
      },
    });
    return [
      h("p", { class: "ob-kicker" }, "Passo 1 · Assistentes de IA"),
      h("h1", {}, "Escolha quem vai editar com você"),
      h(
        "p",
        { class: "ob-lead" },
        "Cada assistente é o programa oficial do fornecedor, rodando no seu computador. Baixe um ou mais, entre com a sua conta (ou use uma chave da API) e marque o padrão do chat. Procuramos o que já existe por aqui:",
      ),
      found,
      panel.el,
    ];
  },

  transcricao: () => {
    next.textContent = "Continuar";
    const box = h("div", { class: "ob-box" });
    const draw = () => {
      const keys = settings.elevenLabsKeys;
      const input = h("input", { type: "password", placeholder: "cole aqui a chave do ElevenLabs", autocomplete: "off", spellcheck: false });
      const add = async () => {
        const k = input.value.trim();
        if (!k) return status("Cole a chave no campo.", "error");
        try {
          settings = await api.addElevenLabsKey(k);
          status("Chave do ElevenLabs guardada.", "ok");
          draw();
        } catch (e) {
          status((e as Error).message, "error");
        }
      };
      input.onkeydown = (e) => e.key === "Enter" && void add();
      const fromEnv = settings.elevenLabsEnv && !keys.some((k) => k.label === "variável ELEVENLABS_API_KEY");
      box.replaceChildren(
        h("h3", {}, "Chave do ElevenLabs"),
        keys.length
          ? h("p", { class: "ob-ok" }, inlineIcon("check", 14), keys.length === 1 ? `Uma chave guardada (${keys[0].hint}).` : `${keys.length} chaves guardadas; o app passa para a próxima se uma acabar.`)
          : h("p", { class: "ob-hint" }, "Nenhuma chave ainda."),
        fromEnv
          ? h(
              "div",
              { class: "ag-found" },
              inlineIcon("spark", 14),
              h("span", {}, "Achei uma chave na variável ", h("code", {}, "ELEVENLABS_API_KEY"), "."),
              h(
                "button",
                {
                  class: "btn sm primary",
                  onclick: async () => {
                    try {
                      settings = await api.addElevenLabsEnvKey();
                      status("Chave guardada no ChrisCut.", "ok");
                      draw();
                    } catch (e) {
                      status((e as Error).message, "error");
                    }
                  },
                },
                "Usar essa chave",
              ),
            )
          : h("span", {}),
        h("div", { class: "ob-field" }, input, h("button", { class: "btn primary", onclick: () => void add() }, keys.length ? "Adicionar outra" : "Guardar")),
        h(
          "p",
          { class: "ob-hint" },
          "Crie a chave em ",
          h("a", { href: "https://elevenlabs.io/app/settings/api-keys", target: "_blank", rel: "noreferrer" }, "elevenlabs.io"),
          " (o plano gratuito dá alguns minutos por mês). Ela fica guardada só neste computador e nunca é mostrada de novo.",
        ),
      );
    };
    draw();
    return [
      h("p", { class: "ob-kicker" }, "Passo 2 · Transcrição"),
      h("h1", {}, "Legendas a partir da fala"),
      h(
        "p",
        { class: "ob-lead" },
        "A transcrição usa o ElevenLabs, que reconhece português muito bem. Com ela o app gera as legendas animadas e acha as pausas para cortar. Se não quiser agora, é só continuar.",
      ),
      box,
    ];
  },

  desempenho: () => {
    next.textContent = "Continuar";
    const found = h("p", { class: "set-detect" }, "Procurando a placa de vídeo…");
    const choices = h("div", { class: "set-choices", role: "radiogroup", "aria-label": "Codificar vídeo com" });
    const draw = () => {
      for (const el of choices.querySelectorAll<HTMLElement>(".set-choice")) el.classList.toggle("on", el.dataset.accel === settings.acceleration);
      if (!accel) return;
      found.className = `set-detect ${accel.label ? "ok" : "none"}`;
      found.textContent = accel.label ? `Encontrei: ${accel.label}.` : "Nenhuma placa de vídeo compatível: o processador faz o trabalho.";
    };
    const option = (value: SettingsView["acceleration"], ico: string, title: string, text: string) => {
      const input = h("input", { type: "radio", name: "ob-accel", value, checked: settings.acceleration === value });
      input.onchange = async () => {
        await save({ acceleration: value }, value === "gpu" ? "Placa de vídeo escolhida." : "Processador escolhido.");
        draw();
      };
      return h(
        "label",
        { class: "set-choice", "data-accel": value },
        input,
        h("span", { class: "set-choice-ico" }, inlineIcon(ico, 22)),
        h("span", { class: "set-choice-text" }, h("b", {}, title), h("span", {}, text)),
      );
    };
    choices.append(
      option("gpu", "gpu", "Placa de vídeo (GPU)", "Mais rápido. Se a placa falhar, o processador termina o trabalho."),
      option("cpu", "cpu", "Processador (CPU)", "Mais lento, porém o mais compatível. Deixa a placa livre."),
    );
    const quality = h(
      "div",
      { class: "ob-seg" },
      ...(
        [
          [480, "Leve", "computadores mais fracos"],
          [720, "Normal", "o equilíbrio"],
          [1080, "Alta", "mais nítido"],
        ] as const
      ).map(([v, t, d]) => {
        const input = h("input", { type: "radio", name: "ob-proxy", value: String(v), checked: settings.proxySize === v });
        input.onchange = () => void save({ proxySize: v }, `Preview ${t.toLowerCase()}.`);
        return h("label", {}, input, h("b", {}, `${t} (${v}p)`), d);
      }),
    );
    draw();
    void (accel ? Promise.resolve(accel) : api.acceleration()).then(
      (a) => {
        accel = a;
        draw();
      },
      () => (found.textContent = "Não consegui verificar a placa de vídeo."),
    );
    return [
      h("p", { class: "ob-kicker" }, "Passo 3 · Desempenho"),
      h("h1", {}, "Quem faz o trabalho pesado"),
      h("p", { class: "ob-lead" }, "Renders, cópias para o preview e animações. A placa de vídeo costuma ser várias vezes mais rápida."),
      choices,
      found,
      h("div", { class: "ob-box" }, h("h3", {}, "Qualidade do preview"), quality, h("p", { class: "ob-hint" }, "Tamanho das cópias que o editor cria para tocar o vídeo com fluidez. O render final sempre usa os originais.")),
    ];
  },

  preferencias: () => {
    next.textContent = "Continuar";
    const dir = h("input", { type: "text", value: settings.recursosDir, spellcheck: false });
    const apply = async (v: string) => {
      await save({ recursosDir: v }, "Pasta de recursos guardada.");
      dir.value = settings.recursosDir;
    };
    dir.addEventListener("change", () => void apply(dir.value));
    return [
      h("p", { class: "ob-kicker" }, "Passo 4 · Pastas"),
      h("h1", {}, "Onde ficam seus recursos"),
      h("p", { class: "ob-lead" }, "Transições, logos, vinhetas e músicas que você reaproveita em todos os projetos ficam numa pasta só."),
      h(
        "div",
        { class: "ob-box" },
        h("h3", {}, "Pasta de recursos"),
        h(
          "div",
          { class: "ob-field" },
          dir,
          desktop
            ? h(
                "button",
                {
                  class: "btn",
                  onclick: async () => {
                    const d = await desktop!.pickFolder(dir.value);
                    if (d) await apply(d);
                  },
                },
                "Escolher…",
              )
            : null,
          h("button", { class: "btn", onclick: () => void apply("") }, "Padrão"),
        ),
        h("p", { class: "ob-hint" }, settings.recursosDirIsDefault ? "Usando a pasta padrão, dentro de Documentos." : "Usando a pasta que você escolheu."),
      ),
    ];
  },

  pronto: () => {
    next.textContent = "Começar a editar";
    const ready = agents.filter((a) => a.ready);
    const def = agents.find((a) => a.id === settings.agent);
    const line = (ok: boolean, title: string, text: string, stepId: StepId) =>
      h(
        "li",
        { class: ok ? "ok" : "todo" },
        h("span", {}, inlineIcon(ok ? "check" : "warning", 14)),
        h("span", {}, h("b", {}, title), h("small", {}, text)),
        h("button", { type: "button", onclick: () => go(STEPS.indexOf(stepId)) }, ok ? "Mudar" : "Configurar"),
      );
    return [
      h("div", { class: "ob-done-mark" }, inlineIcon("check", 30)),
      h("p", { class: "ob-kicker" }, "Tudo pronto"),
      h("h1", {}, "Bora editar"),
      h("p", { class: "ob-lead" }, "Este é o resumo. O que ficou de fora pode ser feito quando quiser em Configurações."),
      h(
        "ul",
        { class: "ob-summary" },
        line(
          !!ready.length,
          "Assistente de IA",
          ready.length ? `${def?.ready ? def.name : ready[0].name} no chat${ready.length > 1 ? ` (+${ready.length - 1} pronto${ready.length > 2 ? "s" : ""})` : ""}` : "Nenhum pronto ainda: o chat fica desligado",
          "assistentes",
        ),
        line(!!settings.elevenLabsKeys.length, "Transcrição", settings.elevenLabsKeys.length ? "ElevenLabs configurado" : "Sem chave do ElevenLabs", "transcricao"),
        line(true, "Desempenho", `${settings.acceleration === "gpu" ? "Placa de vídeo" : "Processador"} · preview ${settings.proxySize}p`, "desempenho"),
        line(true, "Recursos", settings.recursosDir, "preferencias"),
      ),
    ];
  },
};

async function finish(): Promise<void> {
  next.disabled = true;
  try {
    // An assistant was set up but the default is not ready: the first ready one becomes the default.
    const def = agents.find((a) => a.id === settings.agent);
    const ready = agents.find((a) => a.ready);
    if (ready && !def?.ready) await api.saveSettings({ agent: ready.id });
    settings = await api.saveSettings({ onboarded: true });
    panel?.dispose();
    if (desktop?.finishOnboarding) await desktop.finishOnboarding();
    else {
      body.replaceChildren(
        h("div", { class: "ob-done-mark" }, inlineIcon("check", 30)),
        h("h1", {}, "Configuração salva"),
        h("p", { class: "ob-lead" }, "Pode fechar esta aba e abrir um projeto com ", h("code", {}, "chriscut serve <projeto.chris> --open"), "."),
      );
      next.hidden = true;
      back.hidden = true;
    }
  } catch (e) {
    status((e as Error).message, "error");
  } finally {
    next.disabled = false;
  }
}

next.onclick = () => (step === STEPS.length - 1 ? void finish() : go(step + 1));
back.onclick = () => go(step - 1);
$("skip").onclick = () => {
  if (confirm("Pular a configuração? Dá para fazer tudo depois em Configurações.")) void finish();
};

async function start(): Promise<void> {
  try {
    settings = await api.settings();
    // Look for assistants now, so the summary knows them even if the step is skipped.
    void api.agents().then((r) => (agents = r.agents), () => {});
  } catch (e) {
    status(`Não consegui ler as configurações: ${(e as Error).message}`, "error");
    return;
  }
  const want = new URLSearchParams(location.search).get("passo") as StepId | null;
  go(want && STEPS.includes(want) ? STEPS.indexOf(want) : 0);
}
void start();
