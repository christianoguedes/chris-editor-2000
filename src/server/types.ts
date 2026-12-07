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

export type ServerEvent =
  | { type: "project"; reason: string; snapshot: ProjectSnapshot }
  | { type: "job"; job: JobSummary }
  | { type: "error"; message: string };
