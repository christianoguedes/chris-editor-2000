/** Clip sound: keyframed volume, independent fade in/out of the sound, and the render's volume filter. */
import { describe, expect, it } from "vitest";
import { volumeAt } from "../src/core/animation.js";
import { applyDissolve, moveClip, setAudioFade, setTransition } from "../src/core/edit.js";
import { audioGainAt, resolveTimeline, type SourceInfo } from "../src/core/timeline.js";
import { buildRenderPlan } from "../src/render/plan.js";
import { parseProject } from "../src/schema/project.js";

const src = (duration: number): SourceInfo => ({ kind: "video", duration, width: 100, height: 100, hasAudio: true });
const sources = new Map([["a", src(10)]]);
const project = (clip: Record<string, unknown>) =>
  parseProject({
    assets: [{ id: "a", type: "video", path: "a.mp4" }],
    tracks: [{ id: "v1" }],
    clips: [{ id: "A", asset: "a", track: "v1", start: 2, in: 0, out: 4, ...clip }],
  });

describe("clip sound", () => {
  it("volume keyframes override the static volume", () => {
    const p = project({ audio: { volume: 0.5 }, keyframes: { volume: [{ t: 0, v: 0 }, { t: 2, v: 2, ease: "linear" }] } });
    const c = p.clips[0]!;
    expect(volumeAt(c, 1)).toBeCloseTo(1);
    expect(volumeAt(c, 3)).toBeCloseTo(2);
    expect(volumeAt(project({ audio: { volume: 0.5 } }).clips[0]!, 1)).toBe(0.5);
  });

  it("the sound fades ramp the gain on their own, alongside a dissolve", () => {
    const p = project({ audio: { fadeIn: 1, fadeOut: 2 }, transitionIn: { duration: 0.5 } });
    const [A] = resolveTimeline(p, sources).clips;
    expect(A!.soundIn).toEqual({ start: 2, duration: 1 });
    expect(A!.soundOut).toEqual({ start: 4, duration: 2 });
    expect(audioGainAt(A!, 2.25)).toBeCloseTo(0.125);
    expect(audioGainAt(A!, 3.5)).toBe(1);
    expect(audioGainAt(A!, 5)).toBeCloseTo(0.5);
  });

  it("setAudioFade clamps so the two fades never overlap, and 0 removes it", () => {
    let p = project({});
    p = setAudioFade(p, sources, "A", "in", 3);
    p = setAudioFade(p, sources, "A", "out", 3);
    expect(p.clips[0]!.audio.fadeIn).toBe(3);
    expect(p.clips[0]!.audio.fadeOut).toBe(1);
    p = setAudioFade(p, sources, "A", "in", 0);
    expect(p.clips[0]!.audio.fadeIn).toBeUndefined();
  });

  it("the render multiplies the keyframed volume by the sound fades", () => {
    const p = project({ audio: { fadeIn: 1 }, keyframes: { volume: [{ t: 0, v: 1 }, { t: 2, v: 0.5 }] } });
    const plan = buildRenderPlan(p, resolveTimeline(p, sources), { inputFor: () => "a.mp4", output: "out.mp4" });
    const vol = plan.filterGraph.match(/volume='[^']*'/)?.[0] ?? "";
    expect(vol).toMatch(/\*/);
    expect(plan.filterGraph).toContain(":eval=frame");
  });
});

describe("dissolve: fade or cross", () => {
  const two = (bStart: number) =>
    parseProject({
      assets: [{ id: "a", type: "video", path: "a.mp4" }],
      tracks: [{ id: "v1" }],
      clips: [
        { id: "A", asset: "a", track: "v1", start: 0, in: 2, out: 4 },
        { id: "B", asset: "a", track: "v1", start: bStart, in: 5, out: 8 },
      ],
    });

  it("a dissolve applied on a cut between touching clips is a cross dissolve", () => {
    const r = applyDissolve(two(2), sources, "A", "out");
    expect(r.clipId).toBe("B");
    expect(r.project.clips[1]!.transitionIn).toMatchObject({ cross: true });
    expect(resolveTimeline(r.project, sources).dissolves).toHaveLength(1);
  });

  it("a fade stays a fade when a clip is later placed against it", () => {
    const r = applyDissolve(two(6), sources, "B", "in");
    expect(r.project.clips[1]!.transitionIn).toMatchObject({ cross: false });
    let p = moveClip(r.project, "B", 2, "v1");
    expect(p.clips.find((c) => c.id === "B")!.start).toBe(2);
    let tl = resolveTimeline(p, sources);
    expect(tl.dissolves).toHaveLength(0);
    expect(tl.clips.find((c) => c.clip.id === "B")!.fadeIn).toEqual({ start: 2, duration: 1 });
    // Changing its length keeps it a fade.
    p = setTransition(p, "B", "in", 0.5);
    expect(p.clips.find((c) => c.id === "B")!.transitionIn).toMatchObject({ duration: 0.5, cross: false });
    // Applying the dissolve again on the cut makes it a cross dissolve.
    p = applyDissolve(p, sources, "B", "in").project;
    tl = resolveTimeline(p, sources);
    expect(tl.dissolves).toHaveLength(1);
  });

  it("older projects without the flag keep crossing touching clips", () => {
    const p = two(2);
    p.clips[1]!.transitionIn = { type: "dissolve", duration: 1 };
    expect(resolveTimeline(p, sources).dissolves).toHaveLength(1);
  });
});
