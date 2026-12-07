/** Shapes exchanged between the server and the browser UI. No Node imports. */
import type { Project } from "../schema/project.js";

export interface MediaSummary {
  kind: "video" | "image" | "audio";
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  hdr: boolean;
  proxyReady: boolean;
  /** Base URL; add ?variant=proxy|original. */
  url: string;
}

export interface TimelineSummary {
  width: number;
  height: number;
  fps: number;
  duration: number;
  warnings: string[];
  clips: { id: string; layer: number; start: number; end: number }[];
}

export interface ProjectSnapshot {
  file: string;
  project: Project;
  media: Record<string, MediaSummary>;
  missing: string[];
  timeline: TimelineSummary | null;
  error?: string;
}

export interface JobSummary {
  id: string;
  type: "proxy" | "render";
  label: string;
  status: "queued" | "running" | "done" | "error" | "canceled";
  progress: number;
  stage?: string;
  result?: unknown;
  error?: string;
  createdAt: number;
  finishedAt?: number;
}

// ---------------------------------------------------------------- chat

/** One entry of the chat as the UI shows it. */
export type ChatItem =
  | { kind: "user"; text: string; at: number }
  | { kind: "assistant"; text: string }
  | { kind: "thinking"; text: string }
  | { kind: "tool"; name: string; summary: string; status: "running" | "ok" | "error"; detail?: string; image?: string }
  | { kind: "error"; text: string };

export interface ChatModelOption {
  id: string;
  label: string;
  note: string;
}

export type ChatEffort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ChatState {
  items: ChatItem[];
  busy: boolean;
  model: string;
  effort: ChatEffort;
  models: ChatModelOption[];
  efforts: { id: ChatEffort; label: string }[];
}

/** What the UI tells the model about the editor with each message. */
export interface ChatContext {
  time?: number;
  selection?: unknown;
  marks?: { in?: number; out?: number };
}

export type ChatEvent =
  | { op: "state"; state: ChatState }
  | { op: "set"; index: number; item: ChatItem }
  | { op: "append"; index: number; text: string }
  | { op: "busy"; busy: boolean };

export type ServerEvent =
  | { type: "project"; reason: string; snapshot: ProjectSnapshot }
  | { type: "job"; job: JobSummary }
  | { type: "chat"; event: ChatEvent }
  | { type: "error"; message: string };
