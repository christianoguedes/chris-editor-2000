/**
 * The chat's turns with an ACP agent (Codex, Gemini CLI, OpenCode): one agent
 * process per conversation, kept between messages; its session is reopened
 * (session/load) when the editor starts again and the agent supports it.
 *
 * - The editor's tools reach the agent as an MCP server over HTTP (127.0.0.1,
 *   token in the Authorization header).
 * - The editor's instructions (system prompt, memories) go at the start of
 *   the first message of each session: ACP has no system prompt field.
 * - Permission requests follow the same brakes as Claude: deleting files and
 *   changing things outside the project ask the user; the rest is allowed.
 */
import path from "node:path";
import type { AgentId, AgentManager } from "./agents.js";
import { AcpConnection, AcpError, isAuthError, type NewSessionResponse, type RequestPermissionRequest, type RequestPermissionResponse, type SessionNotification } from "./acp.js";
import type { ChatItem, ChatModelOption } from "./types.js";

export interface AcpTurnHost {
  agents: AgentManager;
  agent: AgentId;
  cwd: string;
  env: Record<string, string>;
  mcp?: { url: string; token: string };
  push(item: ChatItem): number;
  update(index: number, item: ChatItem): void;
  append(index: number, delta: string): void;
  item(index: number): ChatItem;
  /** Asks the user (permission item in the panel); resolves with the answer. */
  ask(summary: string): Promise<boolean>;
  /** null when allowed, otherwise what to ask (same rules as Claude Code's tools). */
  needsApproval(toolName: string, input: Record<string, unknown>): string | null;
  allowedDirs(): string[];
}

/** A live agent process with its session. */
export interface AcpSessionState {
  agent: AgentId;
  conn: AcpConnection;
  sessionId: string;
  /** The first prompt of this session must carry the editor's instructions. */
  fresh: boolean;
  models: ChatModelOption[];
  currentModel?: string;
  /** How to change the model: a config option id, or session/set_model. */
  modelVia?: { configId: string } | "set_model";
}

function modelsOf(r: Partial<NewSessionResponse> & Record<string, unknown>): Pick<AcpSessionState, "models" | "currentModel" | "modelVia"> {
  const opts = (r.configOptions ?? []) as { id: string; category?: string; type?: string; currentValue?: string; options?: { value: string; name: string; description?: string }[] }[];
  const m = opts.find((o) => o.category === "model" && o.type === "select") ?? opts.find((o) => o.id === "model");
  if (m?.options?.length) {
    return { models: m.options.map((o) => ({ id: o.value, label: o.name, note: o.description ?? "" })), currentModel: m.currentValue, modelVia: { configId: m.id } };
  }
  const um = r.models as { availableModels?: { modelId: string; name: string; description?: string }[]; currentModelId?: string } | undefined;
  if (um?.availableModels?.length)
    return { models: um.availableModels.map((x) => ({ id: x.modelId, label: x.name, note: x.description ?? "" })), currentModel: um.currentModelId, modelVia: "set_model" };
  return { models: [] };
}

function inside(file: string, dirs: string[]): boolean {
  const f = path.resolve(file).toLowerCase();
  return dirs.some((d) => {
    const r = path.relative(path.resolve(d).toLowerCase(), f);
    return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
  });
}

/** What to ask the user for a tool call, or null to allow it. */
export function acpApproval(req: RequestPermissionRequest, h: Pick<AcpTurnHost, "needsApproval" | "allowedDirs">): string | null {
  const tc = req.toolCall as { kind?: string; title?: string; locations?: { path: string }[]; rawInput?: Record<string, unknown> };
  const kind = tc.kind ?? "other";
  const title = tc.title ?? "";
  const paths = (tc.locations ?? []).map((l) => l.path).filter(Boolean);
  if (kind === "delete") return `Apagar: ${paths.join(", ") || title}`;
  if (kind === "edit" || kind === "move") {
    const out = paths.filter((p) => !inside(p, h.allowedDirs()));
    return out.length ? `Alterar um arquivo fora da pasta do projeto: ${out.join(", ")}` : null;
  }
  if (kind === "execute") {
    const raw = tc.rawInput?.command;
    const cmd = Array.isArray(raw) ? raw.join(" ") : typeof raw === "string" ? raw : title;
    return h.needsApproval("Bash", { command: cmd });
  }
  return null;
}

function pickOption(req: RequestPermissionRequest, allow: boolean): RequestPermissionResponse {
  const opts = req.options ?? [];
  const want = allow ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
  const o = want.map((k) => opts.find((x) => x.kind === k)).find(Boolean) ?? (allow ? opts[0] : opts.find((x) => x.kind.startsWith("reject")));
  return o ? { outcome: { outcome: "selected", optionId: o.optionId } } : { outcome: { outcome: "cancelled" } };
}

/** Starts the agent and opens (or reopens) its session. */
export async function openAcpSession(h: AcpTurnHost, saved: { sessionId?: string; model?: string }): Promise<AcpSessionState> {
  const spec = await h.agents.launch(h.agent, h.env);
  const conn = new AcpConnection({ ...spec, cwd: h.cwd });
  try {
    const info = await conn.initialize();
    const mcpServers = h.mcp ? [{ type: "http" as const, name: "editor", url: h.mcp.url, headers: [{ name: "Authorization", value: `Bearer ${h.mcp.token}` }] }] : [];
    // Updates replayed while a saved session loads are history, already in the panel:
    // nothing listens until the first turn.
    conn.setHandlers({ onUpdate: () => {} });
    const open = async (): Promise<{ id: string; resp: Record<string, unknown>; fresh: boolean }> => {
      if (saved.sessionId && info.agentCapabilities?.loadSession) {
        try {
          const resp = ((await conn.loadSession({ sessionId: saved.sessionId, cwd: h.cwd, mcpServers })) ?? {}) as Record<string, unknown>;
          return { id: saved.sessionId, resp, fresh: false };
        } catch (e) {
          if (isAuthError(e)) throw e;
        }
      }
      const resp = await conn.newSession({ cwd: h.cwd, mcpServers });
      return { id: resp.sessionId, resp: resp as unknown as Record<string, unknown>, fresh: true };
    };
    let opened;
    try {
      opened = await open();
    } catch (e) {
      if (!isAuthError(e)) throw e;
      // Signed in with a key: tell the agent to use it, then retry.
      const method = (info.authMethods ?? []).find((m) => {
        const vars = (m as { vars?: { name: string }[] }).vars;
        return vars?.some((v) => spec.env[v.name]) || (/api-key/.test(m.id) && Object.keys(spec.env).some((k) => /API_KEY$/.test(k) && h.agents.def(h.agent).envKeys.some((x) => x.name === k)));
      });
      if (!method) throw new AcpError(`Entre na sua conta ${h.agents.def(h.agent).name} (Configurações › Assistentes de IA) ou informe uma chave da API.`, -32000);
      await conn.authenticate(method.id, 60_000);
      opened = await open();
    }
    const st: AcpSessionState = { agent: h.agent, conn, sessionId: opened.id, fresh: opened.fresh, ...modelsOf(opened.resp) };
    if (saved.model && saved.model !== st.currentModel && st.models.some((m) => m.id === saved.model)) await setAcpModel(st, saved.model);
    return st;
  } catch (e) {
    conn.close();
    throw e;
  }
}

export async function setAcpModel(st: AcpSessionState, model: string): Promise<void> {
  if (!st.modelVia) return;
  if (st.modelVia === "set_model") await st.conn.setModel(st.sessionId, model);
  else await st.conn.setConfigOption(st.sessionId, st.modelVia.configId, model);
  st.currentModel = model;
}

/** Runs one prompt to the end of the agent's turn, turning its updates into chat items. */
export async function runAcpTurn(h: AcpTurnHost, st: AcpSessionState, text: string, signal: AbortSignal): Promise<string> {
  const tools = new Map<string, number>();
  let block: { kind: "assistant" | "thinking"; index: number } | null = null;
  const onUpdate = (n: SessionNotification) => {
    if (n.sessionId !== st.sessionId) return;
    const u = n.update as { sessionUpdate: string; content?: unknown; toolCallId?: string; title?: string; kind?: string; status?: string; rawInput?: unknown };
    switch (u.sessionUpdate) {
      case "agent_message_chunk":
      case "agent_thought_chunk": {
        const kind = u.sessionUpdate === "agent_message_chunk" ? "assistant" : "thinking";
        const c = u.content as { type?: string; text?: string } | undefined;
        if (c?.type !== "text" || !c.text) return;
        if (!block || block.kind !== kind) block = { kind, index: h.push({ kind, text: "" }) };
        h.append(block.index, c.text);
        return;
      }
      case "tool_call": {
        block = null;
        const id = u.toolCallId ?? String(tools.size);
        const name = (u.title || u.kind || "ferramenta").replace(/^mcp__?editor__?/, "");
        tools.set(id, h.push({ kind: "tool", name, summary: u.title ?? name, status: u.status === "failed" ? "error" : u.status === "completed" ? "ok" : "running" }));
        return;
      }
      case "tool_call_update": {
        const idx = u.toolCallId ? tools.get(u.toolCallId) : undefined;
        if (idx === undefined) return;
        const prev = h.item(idx) as Extract<ChatItem, { kind: "tool" }>;
        const status = u.status === "completed" ? "ok" : u.status === "failed" ? "error" : prev.status;
        let detail: string | undefined;
        if (status === "error" && Array.isArray(u.content))
          detail = (u.content as { type: string; content?: { type: string; text?: string } }[])
            .map((c) => (c.type === "content" && c.content?.type === "text" ? c.content.text : ""))
            .join("\n")
            .slice(0, 600) || undefined;
        h.update(idx, { ...prev, status, ...(u.title ? { summary: u.title } : {}), ...(detail ? { detail } : {}) });
        return;
      }
      default:
        block = null;
    }
  };
  st.conn.setHandlers({
    onUpdate,
    onPermission: async (req) => {
      const ask = acpApproval(req, h);
      if (!ask) return pickOption(req, true);
      return pickOption(req, await h.ask(ask));
    },
  });
  const onAbort = () => st.conn.cancel(st.sessionId);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    const r = await st.conn.prompt({ sessionId: st.sessionId, prompt: [{ type: "text", text }] });
    st.fresh = false;
    for (const idx of tools.values()) {
      const it = h.item(idx) as Extract<ChatItem, { kind: "tool" }>;
      if (it.status === "running") h.update(idx, { ...it, status: "ok" });
    }
    return r.stopReason;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
