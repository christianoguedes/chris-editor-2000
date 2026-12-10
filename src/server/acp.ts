/**
 * A small Agent Client Protocol client: the editor starts an agent (Gemini
 * CLI, Codex, OpenCode…) as a child process and talks JSON-RPC 2.0 with it,
 * one JSON message per line on stdin/stdout. The agent's own harness does the
 * work on the user's machine; the editor shows its progress, answers its
 * permission requests and gives it the editor's tools over MCP (HTTP).
 * Types come from the official SDK (@agentclientprotocol/sdk).
 */
import { spawn, type ChildProcess } from "node:child_process";
import type {
  AuthenticateRequest,
  InitializeResponse,
  LoadSessionRequest,
  NewSessionRequest,
  NewSessionResponse,
  PromptRequest,
  PromptResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionNotification,
} from "@agentclientprotocol/sdk";
import type { LaunchSpec } from "./agents.js";
import { t } from "../i18n/index.js";

export type { InitializeResponse, NewSessionResponse, SessionNotification, RequestPermissionRequest, RequestPermissionResponse, PromptResponse };

export class AcpError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

export interface AcpHandlers {
  onUpdate?(n: SessionNotification): void;
  onPermission?(req: RequestPermissionRequest): Promise<RequestPermissionResponse>;
  /** The agent's stderr (logs; sign-in URLs show up here). */
  onStderr?(text: string): void;
  onExit?(code: number | null): void;
}

/** Starts an agent process and speaks ACP with it. */
export class AcpConnection {
  private proc: ChildProcess;
  private nextId = 1;
  private pending = new Map<number | string, { resolve(v: unknown): void; reject(e: Error): void }>();
  private buf = "";
  private exited = false;
  stderrTail = "";
  info: InitializeResponse | null = null;

  constructor(
    spec: LaunchSpec & { cwd: string },
    private handlers: AcpHandlers = {},
  ) {
    this.proc = spawn(spec.command, spec.args, { cwd: spec.cwd, env: spec.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: spec.shell });
    this.proc.stdout!.setEncoding("utf8");
    this.proc.stdout!.on("data", (d: string) => this.read(d));
    this.proc.stderr!.setEncoding("utf8");
    this.proc.stderr!.on("data", (d: string) => {
      this.stderrTail = (this.stderrTail + d).slice(-4000);
      this.handlers.onStderr?.(d);
    });
    const fail = (why: string) => {
      this.exited = true;
      const err = new AcpError(why + (this.stderrTail.trim() ? `\n${this.stderrTail.trim().split("\n").slice(-6).join("\n")}` : ""));
      for (const [, p] of this.pending) p.reject(err);
      this.pending.clear();
    };
    this.proc.on("error", (e) => fail(t("acp.startError", { message: e.message })));
    this.proc.on("exit", (code) => {
      fail(t("acp.exited", { code: code }));
      this.handlers.onExit?.(code);
    });
    this.proc.stdin!.on("error", () => {});
  }

  setHandlers(h: AcpHandlers): void {
    this.handlers = { ...this.handlers, ...h };
  }

  get alive(): boolean {
    return !this.exited;
  }

  private write(msg: unknown): void {
    if (this.exited) throw new AcpError(t("acp.notRunning"));
    this.proc.stdin!.write(JSON.stringify(msg) + "\n");
  }

  private read(chunk: string): void {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let m: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string; data?: unknown } };
      try {
        m = JSON.parse(line);
      } catch {
        continue; // not protocol (a stray log line)
      }
      if (m.method && m.id !== undefined) void this.answer(m.id, m.method, m.params);
      else if (m.method) this.notification(m.method, m.params);
      else if (m.id !== undefined) {
        const p = this.pending.get(m.id);
        if (!p) continue;
        this.pending.delete(m.id);
        if (m.error) p.reject(new AcpError(m.error.message, m.error.code, m.error.data));
        else p.resolve(m.result);
      }
    }
  }

  private notification(method: string, params: unknown): void {
    if (method === "session/update") this.handlers.onUpdate?.(params as SessionNotification);
  }

  /** Requests from the agent. */
  private async answer(id: number | string, method: string, params: unknown): Promise<void> {
    try {
      let result: unknown;
      if (method === "session/request_permission") {
        const req = params as RequestPermissionRequest;
        result = this.handlers.onPermission ? await this.handlers.onPermission(req) : { outcome: { outcome: "cancelled" } };
      } else {
        this.write({ jsonrpc: "2.0", id, error: { code: -32601, message: t("acp.unsupported", { method: method }) } });
        return;
      }
      this.write({ jsonrpc: "2.0", id, result });
    } catch (e) {
      try {
        this.write({ jsonrpc: "2.0", id, error: { code: -32603, message: (e as Error).message } });
      } catch {
        /* gone */
      }
    }
  }

  request<T>(method: string, params: unknown, timeoutMs = 0): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      this.pending.set(id, {
        resolve: (v) => {
          if (timer) clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          if (timer) clearTimeout(timer);
          reject(e);
        },
      });
      if (timeoutMs) timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AcpError(t("acp.timeout", { method: method })));
      }, timeoutMs);
      try {
        this.write({ jsonrpc: "2.0", id, method, params });
      } catch (e) {
        this.pending.delete(id);
        reject(e as Error);
      }
    });
  }

  notify(method: string, params: unknown): void {
    try {
      this.write({ jsonrpc: "2.0", method, params });
    } catch {
      /* gone */
    }
  }

  async initialize(): Promise<InitializeResponse> {
    this.info = await this.request<InitializeResponse>(
      "initialize",
      { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "ChrisCut", version: "1" } },
      60_000,
    );
    return this.info;
  }

  authenticate(methodId: string, timeoutMs = 0): Promise<unknown> {
    return this.request("authenticate", { methodId } satisfies AuthenticateRequest, timeoutMs);
  }
  newSession(p: NewSessionRequest): Promise<NewSessionResponse> {
    return this.request<NewSessionResponse>("session/new", p, 120_000);
  }
  loadSession(p: LoadSessionRequest): Promise<unknown> {
    return this.request("session/load", p, 120_000);
  }
  prompt(p: PromptRequest): Promise<PromptResponse> {
    return this.request<PromptResponse>("session/prompt", p);
  }
  cancel(sessionId: string): void {
    this.notify("session/cancel", { sessionId });
  }
  setConfigOption(sessionId: string, configId: string, value: string): Promise<unknown> {
    return this.request("session/set_config_option", { sessionId, configId, value }, 30_000);
  }
  setModel(sessionId: string, modelId: string): Promise<unknown> {
    return this.request("session/set_model", { sessionId, modelId }, 30_000);
  }

  close(): void {
    if (this.exited) return;
    this.exited = true;
    try {
      this.proc.stdin!.end();
    } catch {
      /* ignore */
    }
    this.proc.kill();
    setTimeout(() => {
      try {
        this.proc.kill("SIGKILL");
      } catch {
        /* gone */
      }
    }, 2000).unref();
  }
}

/** "Authentication required"-like errors (sign in, then retry). */
export function isAuthError(e: unknown): boolean {
  const m = (e as Error)?.message ?? "";
  return (e instanceof AcpError && e.code === -32000) || /auth|api key|login|credential/i.test(m);
}
