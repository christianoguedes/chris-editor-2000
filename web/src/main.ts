/** UI shell: wires the preview engine, the server and the controls together. */
import { api, connectEvents } from "./api.js";
import { PreviewEngine } from "./engine/engine.js";
import { loadProjectFonts } from "./fonts.js";
import { fmtTime, TimelineView } from "./ui/timeline.js";
import type { JobSummary, ProjectSnapshot } from "../../src/server/types.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const engine = new PreviewEngine($<HTMLCanvasElement>("preview"), $("overlay"), $("media"));
const timeline = new TimelineView($("timeline"), (t) => {
  engine.pause();
  engine.seek(t);
});
let snapshot: ProjectSnapshot | null = null;

// ---------- project ----------

async function applySnapshot(s: ProjectSnapshot & { fonts?: string[] }): Promise<void> {
  snapshot = s;
  if (s.fonts?.length) await loadProjectFonts(s.fonts);
  engine.setSnapshot(s);
  $("projectName").textContent = s.project.name ?? s.file;
  document.title = `${s.project.name ?? "projeto"} — chris-editor-2000`;
  for (const b of $("aspect").querySelectorAll<HTMLButtonElement>("button")) {
    b.classList.toggle("on", b.dataset.aspect === s.project.format.aspect);
  }
  $("duration").textContent = fmtTime(engine.duration, engine.fps);
  timeline.render(s.project, engine.timeline);
  timeline.setTime(engine.time);
  const problems = [s.error, s.missing.length ? `Arquivos não encontrados: ${s.missing.join(", ")}` : ""].filter(Boolean);
  const warnings = engine.timeline?.warnings ?? [];
  showMessage(problems.length ? problems.join("\n") : warnings.join("\n"), problems.length ? "error" : "warn");
  fit();
}

function showMessage(text: string, kind: "error" | "warn"): void {
  const m = $("message");
  m.hidden = !text;
  m.textContent = text;
  m.className = `message ${kind === "warn" ? "warn" : ""}`;
}

engine.on("error", (msg) => showMessage(msg, "error"));
engine.on("time", (t) => {
  $("time").textContent = fmtTime(t, engine.fps);
  timeline.setTime(t);
});
engine.on("state", ({ playing }) => {
  $("play").textContent = playing ? "❚❚" : "▶";
});

// ---------- layout ----------

function fit(): void {
  const r = $("stage").getBoundingClientRect();
  engine.setDisplaySize(r.width - 24, r.height - 24);
  timeline.setTime(engine.time);
}
new ResizeObserver(fit).observe($("stage"));

// ---------- controls ----------

$("play").onclick = () => engine.toggle();
$("prevFrame").onclick = () => engine.step(-1);
$("nextFrame").onclick = () => engine.step(1);
$("toStart").onclick = () => (engine.pause(), engine.seek(0));
$("toEnd").onclick = () => (engine.pause(), engine.seek(engine.duration));
$<HTMLInputElement>("hq").onchange = (e) => (engine.hqWhenPaused = (e.target as HTMLInputElement).checked);

window.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
  const big = e.shiftKey ? engine.fps : 1;
  switch (e.key) {
    case " ":
      e.preventDefault();
      engine.toggle();
      break;
    case "ArrowLeft":
      e.preventDefault();
      engine.step(-big);
      break;
    case "ArrowRight":
      e.preventDefault();
      engine.step(big);
      break;
    case "Home":
      engine.pause();
      engine.seek(0);
      break;
    case "End":
      engine.pause();
      engine.seek(engine.duration);
      break;
  }
});

for (const b of $("aspect").querySelectorAll<HTMLButtonElement>("button")) {
  b.onclick = async () => {
    if (!snapshot || snapshot.project.format.aspect === b.dataset.aspect) return;
    const project = structuredClone(snapshot.project);
    project.format = { ...project.format, aspect: b.dataset.aspect as "9:16" | "16:9", width: undefined, height: undefined };
    try {
      await applySnapshot(await api.saveProject(project));
    } catch (e) {
      showMessage((e as Error).message, "error");
    }
  };
}

$("renderDraft").onclick = () => startRender(true);
$("renderFinal").onclick = () => startRender(false);
async function startRender(draft: boolean): Promise<void> {
  try {
    showJob(await api.render(draft));
  } catch (e) {
    showMessage((e as Error).message, "error");
  }
}

// ---------- jobs ----------

const jobEls = new Map<string, HTMLDivElement>();
function showJob(job: JobSummary): void {
  let el = jobEls.get(job.id);
  if (!el) {
    el = document.createElement("div");
    jobEls.set(job.id, el);
    $("jobs").prepend(el);
  }
  const pct = Math.round(job.progress * 100);
  const stage = job.stage === "proxies" ? "preparando proxies" : job.type === "proxy" ? "proxy" : "render";
  el.className = `job ${job.status}`;
  const title = job.type === "proxy" ? `Proxy: ${job.label}` : job.label === "render (draft)" ? "Render rascunho" : "Render final";
  let body = "";
  if (job.status === "done" && job.type === "render") {
    const out = (job.result as { output?: string })?.output ?? "";
    body = `<div>Pronto: <a href="${api.outputUrl(job.id)}" target="_blank">abrir vídeo</a></div><div class="path" title="${out}">${out.split(/[\\/]/).pop()}</div>`;
  } else if (job.status === "error") {
    body = `<div>${escapeHtml(job.error ?? "erro")}</div>`;
  } else if (job.status === "running" || job.status === "queued") {
    body = `<div class="bar-bg"><div class="bar-fg" style="width:${pct}%"></div></div>`;
  }
  el.innerHTML = `<div class="row"><b>${title}</b><span>${job.status === "running" ? `${stage} ${pct}%` : statusLabel(job.status)}</span>
    <button class="x" title="${job.status === "running" || job.status === "queued" ? "Cancelar" : "Fechar"}">✕</button></div>${body}`;
  el.querySelector<HTMLButtonElement>(".x")!.onclick = () => {
    if (job.status === "running" || job.status === "queued") void api.cancel(job.id);
    else {
      el!.remove();
      jobEls.delete(job.id);
    }
  };
  // Finished proxy jobs disappear by themselves.
  if (job.type === "proxy" && job.status === "done") {
    setTimeout(() => {
      el?.remove();
      jobEls.delete(job.id);
    }, 1500);
  }
}

function statusLabel(s: JobSummary["status"]): string {
  return { queued: "na fila", running: "", done: "concluído", error: "erro", canceled: "cancelado" }[s];
}
function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

// ---------- boot ----------

connectEvents(
  (ev) => {
    if (ev.type === "project" && ev.reason !== "hello") void applySnapshot(ev.snapshot);
    else if (ev.type === "job") showJob(ev.job);
    else if (ev.type === "error") showMessage(ev.message, "error");
  },
  (on) => {
    $("status").innerHTML = `<span class="dot ${on ? "on" : ""}"></span>${on ? "conectado" : "sem conexão com o servidor"}`;
  },
);

const booted = api.project().then(applySnapshot);
booted.catch((e: Error) => showMessage(`Não foi possível carregar o projeto: ${e.message}`, "error"));

// Automation hook for agents and tests (Playwright): window.chrisEditor.
declare global {
  interface Window {
    chrisEditor: {
      engine: PreviewEngine;
      booted: Promise<void>;
      seek: (t: number) => Promise<void>;
      state: () => { time: number; duration: number; playing: boolean; clips: number };
    };
  }
}
window.chrisEditor = {
  engine,
  booted,
  seek: async (t) => {
    await booted;
    engine.pause();
    engine.seek(t);
    await engine.ready();
  },
  state: () => ({ time: engine.time, duration: engine.duration, playing: engine.playing, clips: engine.timeline?.clips.length ?? 0 }),
};
