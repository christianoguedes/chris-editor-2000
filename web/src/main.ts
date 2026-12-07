/** UI shell: wires the store, the preview engine, the panels and the server together. */
import { api, connectEvents } from "./api.js";
import { PreviewEngine } from "./engine/engine.js";
import { loadProjectFonts } from "./fonts.js";
import { EditorStore } from "./state/store.js";
import { PreviewHandles } from "./ui/handles.js";
import { Inspector } from "./ui/inspector.js";
import { Library } from "./ui/library.js";
import { fmtTime, TimelineView } from "./ui/timeline.js";
import type { JobSummary } from "../../src/server/types.js";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const store = new EditorStore();
const engine = new PreviewEngine($<HTMLCanvasElement>("preview"), $("overlay"), $("media"));

const seek = (t: number) => {
  engine.pause();
  engine.seek(t);
};
const timeline = new TimelineView($("timeline"), store, {
  time: () => engine.time,
  seek,
  editSubtitle: (i) => inspector.focusSubtitleText(i),
});
const handles = new PreviewHandles($("overlay"), engine, store);
const inspector = new Inspector($("inspector"), store, {
  time: () => engine.time,
  seek,
  pickColor: (cb) => handles.pickColor(cb),
  setAspect: (aspect) => {
    const next = structuredClone(store.project);
    next.format = { ...next.format, aspect, width: undefined, height: undefined };
    store.apply(next);
  },
});
const library = new Library($("library"), store, { time: () => engine.time, message: showMessage });

// ---------- store → views ----------

let fontsLoaded = "";
store.on((reason) => {
  switch (reason) {
    case "project":
    case "transient":
      engine.setProject(store.project);
      timeline.render();
      inspector.render();
      if (reason === "project") library.render();
      updateHeader();
      break;
    case "selection":
      timeline.render();
      inspector.render(true);
      break;
    case "media":
      engine.setSnapshot({ ...store.snapshot, project: store.project });
      library.render();
      timeline.render();
      break;
    case "save":
      updateSaveState();
      break;
  }
  const fonts = store.snapshot?.fonts ?? [];
  if (fonts.join() !== fontsLoaded) {
    fontsLoaded = fonts.join();
    void loadProjectFonts(fonts).then(() => engine.setProject(store.project));
  }
});

function updateHeader(): void {
  const p = store.project;
  $("projectName").textContent = p.name ?? store.snapshot.file;
  document.title = `${p.name ?? "projeto"} — chris-editor-2000`;
  for (const b of $("aspect").querySelectorAll<HTMLButtonElement>("button")) b.classList.toggle("on", b.dataset.aspect === p.format.aspect);
  $("duration").textContent = fmtTime(engine.duration, engine.fps);
  $<HTMLButtonElement>("undo").disabled = !store.canUndo;
  $<HTMLButtonElement>("redo").disabled = !store.canRedo;
  const problems = [store.snapshot.error, store.snapshot.missing.length ? `Arquivos não encontrados: ${store.snapshot.missing.join(", ")}` : ""].filter(Boolean);
  if (problems.length) showMessage(problems.join("\n"), "error");
  else if (engine.timeline?.warnings.length) showMessage(engine.timeline.warnings.join("\n"), "warn");
  else hideMessage("auto");
}

function updateSaveState(): void {
  const el = $("save");
  const s = store.saveState;
  el.className = `save ${s}`;
  el.textContent = { saved: "Salvo", pending: "Alterado…", saving: "Salvando…", error: "Erro ao salvar" }[s];
  el.title = s === "error" ? store.saveError : "As alterações são salvas automaticamente no project.json";
  if (s === "error") showMessage(store.saveError, "error");
}

let messageOwner = "";
function showMessage(text: string, kind: "error" | "warn" | "info" = "error"): void {
  const m = $("message");
  m.hidden = !text;
  m.textContent = text;
  m.className = `message ${kind}`;
  messageOwner = kind === "error" ? "user" : "auto";
}
function hideMessage(owner: "auto" | "user"): void {
  if (owner === "auto" && messageOwner === "user") return;
  $("message").hidden = true;
}
$("message").onclick = () => hideMessage("user");

// ---------- engine → views ----------

engine.on("error", (msg) => showMessage(msg, "error"));
engine.on("time", (t) => {
  $("time").textContent = fmtTime(t, engine.fps);
  timeline.setTime(t, engine.playing);
});
engine.on("state", ({ playing }) => ($("play").textContent = playing ? "❚❚" : "▶"));
engine.on("timeline", () => ($("duration").textContent = fmtTime(engine.duration, engine.fps)));

// ---------- layout ----------

function fit(): void {
  const r = $("stage").getBoundingClientRect();
  engine.setDisplaySize(r.width - 24, r.height - 24);
}
new ResizeObserver(fit).observe($("stage"));

// ---------- controls ----------

$("play").onclick = () => engine.toggle();
$("prevFrame").onclick = () => engine.step(-1);
$("nextFrame").onclick = () => engine.step(1);
$("toStart").onclick = () => seek(0);
$("toEnd").onclick = () => seek(engine.duration);
$("undo").onclick = () => store.undo();
$("redo").onclick = () => store.redo();
$<HTMLInputElement>("hq").onchange = (e) => (engine.hqWhenPaused = (e.target as HTMLInputElement).checked);
for (const b of $("aspect").querySelectorAll<HTMLButtonElement>("button")) {
  b.onclick = () => {
    const aspect = b.dataset.aspect as "9:16" | "16:9";
    if (store.project.format.aspect === aspect) return;
    const next = structuredClone(store.project);
    next.format = { ...next.format, aspect, width: undefined, height: undefined };
    store.apply(next);
  };
}

window.addEventListener("keydown", (e) => {
  const el = e.target as HTMLElement;
  if (el.closest("input, textarea, select, [contenteditable], dialog")) return;
  const mod = e.ctrlKey || e.metaKey;
  const big = e.shiftKey ? engine.fps : 1;
  const k = e.key.toLowerCase();
  if (mod && k === "z" && !e.shiftKey) store.undo();
  else if ((mod && k === "y") || (mod && k === "z" && e.shiftKey)) store.redo();
  else if (mod && k === "d") timeline.duplicateSelected();
  else if (mod) return;
  else if (e.key === " ") engine.toggle();
  else if (e.key === "ArrowLeft") engine.step(-big);
  else if (e.key === "ArrowRight") engine.step(big);
  else if (e.key === "Home") seek(0);
  else if (e.key === "End") seek(engine.duration);
  else if (k === "s") timeline.splitSelected();
  else if (k === "n") timeline.toggleMagnet();
  else if (e.key === "Delete" || e.key === "Backspace") timeline.deleteSelected();
  else if (e.key === "Escape") {
    handles.cancelPick();
    store.select(null);
  } else return;
  e.preventDefault();
});

$("renderDraft").onclick = () => void startRender(true);
$("renderFinal").onclick = () => void startRender(false);
async function startRender(draft: boolean): Promise<void> {
  try {
    await store.flush();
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
    body = `<div>Pronto: <a href="${api.outputUrl(job.id)}" target="_blank">abrir vídeo</a></div><div class="path" title="${escapeHtml(out)}">${escapeHtml(out.split(/[\\/]/).pop() ?? "")}</div>`;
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
    if (ev.type === "project" && ev.reason !== "hello" && store.project) store.receive(ev.snapshot);
    else if (ev.type === "job") showJob(ev.job);
    else if (ev.type === "error") showMessage(ev.message, "error");
  },
  (on) => {
    $("status").innerHTML = `<span class="dot ${on ? "on" : ""}"></span>${on ? "conectado" : "sem conexão com o servidor"}`;
  },
);

const booted = api.project().then(async (s) => {
  if (s.fonts?.length) {
    fontsLoaded = s.fonts.join();
    await loadProjectFonts(s.fonts);
  }
  engine.setSnapshot(s);
  store.receive(s);
  fit();
});
booted.catch((e: Error) => showMessage(`Não foi possível carregar o projeto: ${e.message}`, "error"));
window.addEventListener("beforeunload", (e) => {
  if (store.saveState === "pending" || store.saveState === "saving") {
    void store.flush();
    e.preventDefault();
  }
});

// Automation hook for agents and tests (Playwright): window.chrisEditor.
declare global {
  interface Window {
    chrisEditor: {
      engine: PreviewEngine;
      store: EditorStore;
      booted: Promise<void>;
      seek: (t: number) => Promise<void>;
      state: () => { time: number; duration: number; playing: boolean; clips: number; saveState: string; selection: unknown };
    };
  }
}
window.chrisEditor = {
  engine,
  store,
  booted,
  seek: async (t) => {
    await booted;
    engine.pause();
    engine.seek(t);
    await engine.ready();
  },
  state: () => ({
    time: engine.time,
    duration: engine.duration,
    playing: engine.playing,
    clips: engine.timeline?.clips.length ?? 0,
    saveState: store.saveState,
    selection: store.selection,
  }),
};
