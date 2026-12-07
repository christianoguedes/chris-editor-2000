/** Talks to the local server (HTTP + WebSocket). */
import type { ProjectInput } from "../../src/schema/project.js";
import type { JobSummary, ProjectSnapshot, ServerEvent } from "../../src/server/types.js";

export interface ApiError {
  error: string;
  issues?: { path: string; message: string }[];
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = data as ApiError;
    const msg = e.issues?.length ? e.issues.map((i) => `${i.path}: ${i.message}`).join("\n") : e.error;
    throw new Error(msg || `HTTP ${r.status}`);
  }
  return data as T;
}

export const api = {
  project: () => req<ProjectSnapshot & { fonts: string[] }>("GET", "/api/project"),
  saveProject: (p: ProjectInput) => req<ProjectSnapshot>("PUT", "/api/project", p),
  render: (draft: boolean) => req<JobSummary>("POST", "/api/render", { draft }),
  jobs: () => req<JobSummary[]>("GET", "/api/jobs"),
  cancel: (id: string) => req<{ canceled: boolean }>("POST", `/api/jobs/${id}/cancel`),
  outputUrl: (id: string) => `/api/jobs/${id}/output`,
};

/** Subscribes to server events; reconnects automatically. */
export function connectEvents(onEvent: (e: ServerEvent) => void, onStatus: (connected: boolean) => void): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let retry = 500;
  const open = () => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/api/events`);
    ws.onopen = () => {
      retry = 500;
      onStatus(true);
    };
    ws.onmessage = (m) => onEvent(JSON.parse(m.data as string) as ServerEvent);
    ws.onclose = () => {
      onStatus(false);
      if (!stopped) setTimeout(open, (retry = Math.min(retry * 2, 5000)));
    };
  };
  open();
  return () => {
    stopped = true;
    ws?.close();
  };
}
