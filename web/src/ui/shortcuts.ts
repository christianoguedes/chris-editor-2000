/**
 * Keyboard shortcuts (inspired by Premiere Pro's defaults) and the help panel
 * listing them. The dispatch itself lives in main.ts; this table is what the
 * help panel (?) shows, so keep both in sync.
 */
import { icon } from "./icons.js";
export interface ShortcutGroup {
  title: string;
  items: [keys: string, what: string][];
}

export const SHORTCUTS: ShortcutGroup[] = [
  {
    title: "Reprodução",
    items: [
      ["Espaço", "Play / pausa"],
      ["L", "Play para frente (aperte de novo: 2×, 4×)"],
      ["J", "Play para trás (aperte de novo: 2×, 4×)"],
      ["K", "Parar"],
      ["← / →", "Quadro anterior / próximo"],
      ["Shift + ← / →", "5 quadros para trás / para frente"],
      ["↑ / ↓", "Ponto de edição anterior / próximo"],
      ["Home / End", "Início / fim"],
    ],
  },
  {
    title: "Marcas",
    items: [
      ["I / O", "Marcar entrada / saída (o render pode usar só o trecho marcado)"],
      ["Shift + I / O", "Ir para a entrada / saída"],
      ["Ctrl + Shift + X", "Limpar entrada e saída"],
    ],
  },
  {
    title: "Ferramentas",
    items: [
      ["V", "Ferramenta de seleção"],
      ["C", "Ferramenta lâmina (clique no clipe para cortar)"],
      ["S", "Liga / desliga o ímã (encaixe)"],
      ["Alt (arrastando)", "Arrastar sem encaixe"],
      ["Alt + arrastar clipe", "Duplicar o clipe arrastando a cópia"],
    ],
  },
  {
    title: "Edição",
    items: [
      ["Ctrl + K", "Cortar no cursor (clipe selecionado ou todos sob o cursor)"],
      ["Ctrl + Shift + K", "Cortar todas as trilhas no cursor"],
      ["Ctrl + D", "Dissolve (1 s) na entrada e na saída do clipe selecionado; sem seleção, no ponto de edição mais perto"],
      ["Delete", "Excluir a seleção (clipe, legenda ou transição)"],
      ["Shift + Delete", "Excluir e fechar o buraco (ripple delete)"],
      ["Q / W", "Aparar o início / o fim do clipe até o cursor, fechando o buraco"],
      ["Alt + ← / →", "Mover o clipe 1 quadro (Alt + Shift: 5 quadros)"],
      ["Ctrl + C / X / V", "Copiar / recortar / colar no cursor"],
      ["Ctrl + Shift + D", "Duplicar o clipe"],
      ["Ctrl + Z", "Desfazer"],
      ["Ctrl + Shift + Z / Ctrl + Y", "Refazer"],
    ],
  },
  {
    title: "Keyframes",
    items: [
      ["Alt + K", "Adicionar / remover keyframe de todas as propriedades animadas no cursor"],
      ["[ / ]", "Keyframe anterior / próximo do clipe selecionado"],
    ],
  },
  {
    // Dispatched by SequenceEditor.handleKey (ui/sequence.ts), called first from main.ts.
    title: "Sequência (animação aberta)",
    items: [
      ["Duplo clique numa animação", "Abrir a animação como sequência (legendas continuam editando o texto)"],
      ["Esc", "Limpar a seleção; sem seleção, voltar ao projeto"],
      ["Delete", "Remover o keyframe selecionado"],
      ["[ / ]", "Keyframe anterior / próximo do elemento selecionado"],
      ["Espaço, J / K / L, ← / →, Home / End", "Reprodução da sequência, como na timeline"],
      ["E", "Mostrar / esconder o código da animação (editor ao lado do preview)"],
      ["Ctrl + S (no código)", "Salvar o arquivo (o HTML principal entra no Ctrl+Z do projeto)"],
      ["Ctrl + F (no código)", "Procurar e substituir no arquivo"],
      ["Ctrl + Z / Ctrl + Shift + Z (no código)", "Desfazer / refazer a digitação"],
    ],
  },
  {
    title: "Visualização e projeto",
    items: [
      ["= / −", "Zoom da timeline (a barra embaixo da timeline acompanha)"],
      ["Ctrl + roda / Shift + roda", "Zoom com o mouse / rolar a timeline para os lados"],
      ["Alt + roda do mouse", "Altura das trilhas (onda do som maior)"],
      ["\\", "Ajustar a timeline ao projeto"],
      ["Ctrl + S", "Salvar agora"],
      ["Ctrl + M", "Renderizar… (Ctrl + Shift + M: rascunho rápido, direto)"],
      ["Ctrl + .", "Ir para o chat"],
      ["? ", "Esta lista de atalhos"],
      ["Esc", "Cancelar / limpar seleção"],
    ],
  },
  {
    title: "Tela de transcrição",
    items: [
      ["Arrastar / Shift + clique", "Selecionar palavras"],
      ["X / Delete", "Cortar as palavras selecionadas"],
      ["Espaço", "Ouvir / pausar a prévia"],
      ["Esc", "Limpar a seleção (de novo: fechar)"],
    ],
  },
];

/** Opens (or closes) the shortcuts dialog. */
export function toggleShortcutsHelp(): void {
  let d = document.getElementById("shortcuts") as HTMLDialogElement | null;
  if (!d) {
    d = document.createElement("dialog");
    d.id = "shortcuts";
    d.className = "shortcuts";
    const groups = SHORTCUTS.map(
      (g) =>
        `<section><h3>${g.title}</h3><dl>${g.items
          .map(([k, w]) => `<dt>${k.split(" + ").map((x) => `<kbd>${x}</kbd>`).join("+")}</dt><dd>${w}</dd>`)
          .join("")}</dl></section>`,
    ).join("");
    d.innerHTML = `<header><h2>Atalhos de teclado</h2><button class="ib flat x" data-tip="Fechar" data-key="Esc" aria-label="Fechar">${icon("close")}</button></header><div class="grid">${groups}</div>`;
    d.querySelector<HTMLButtonElement>(".x")!.onclick = () => d!.close();
    d.addEventListener("click", (e) => e.target === d && d!.close());
    document.body.appendChild(d);
  }
  if (d.open) d.close();
  else d.showModal();
}
