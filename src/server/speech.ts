/**
 * Speech for the automatic ducking in the editor: while some clip has
 * `audio.duck`, keeps the speech of every file that speaks on the timeline
 * (src/core/speech.ts: the transcript, else the voice detector, run once per
 * file in a quiet background job) and puts it in the snapshot (`speech`:
 * asset id → source spans), where the preview and the timeline read it.
 */
import path from "node:path";
import type { MediaInfo } from "../core/probe.js";
import { ducking, speaks, type Span } from "../core/ducking.js";
import { fileKeyOf, speechOf, vadSpeech } from "../core/speech.js";
import { resolveTimeline } from "../core/timeline.js";
import type { Project } from "../schema/project.js";
import type { JobQueue } from "./jobs.js";

export interface SpeechHost {
  dir(): string;
  project(): Project;
  media(): Map<string, MediaInfo>;
  jobs: JobQueue;
  changed(): void;
}

export class SpeechIndex {
  private speech = new Map<string, Span[]>();
  private pending = new Set<string>();
  /** Detections running, by file content key. */
  private running = new Set<string>();
  private failed = new Map<string, string>();
  private generation = 0;

  constructor(private readonly host: SpeechHost) {}

  snapshot(): { speech?: Record<string, Span[]>; speechPending?: string[] } {
    return {
      ...(this.speech.size ? { speech: Object.fromEntries(this.speech) } : {}),
      ...(this.pending.size ? { speechPending: [...this.pending] } : {}),
    };
  }

  async sync(): Promise<void> {
    const gen = ++this.generation;
    const project = this.host.project();
    const media = this.host.media();
    const next = new Map<string, Span[]>();
    const pending = new Set<string>();
    if (project.clips.some((c) => ducking(c))) {
      let clips: ReturnType<typeof resolveTimeline>["clips"] = [];
      try {
        clips = resolveTimeline(project, media, { skipMissing: true }).clips;
      } catch {
        /* no timeline */
      }
      for (const c of clips) {
        const info = media.get(c.asset.id);
        if (!info || next.has(c.asset.id) || pending.has(c.asset.id) || !speaks(c)) continue;
        const s = await speechOf(this.host.dir(), c.asset.id, info).catch(() => null);
        if (gen !== this.generation) return;
        if (s) next.set(c.asset.id, s);
        else if (!this.failed.has(fileKeyOf(info))) {
          pending.add(c.asset.id);
          this.detect(info);
        }
      }
    }
    this.speech = next;
    this.pending = pending;
  }

  private detect(info: MediaInfo): void {
    const key = fileKeyOf(info);
    if (this.running.has(key)) return;
    this.running.add(key);
    const dir = this.host.dir();
    this.host.jobs.add(
      "speech",
      path.basename(info.path),
      async ({ signal }) => {
        try {
          await vadSpeech(dir, info, signal);
        } catch (e) {
          if (!signal.aborted) this.failed.set(key, (e as Error).message);
          throw e;
        } finally {
          this.running.delete(key);
          await this.sync().catch(() => {});
          this.host.changed();
        }
      },
      { quiet: true },
    );
  }
}
