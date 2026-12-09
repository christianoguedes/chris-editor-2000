import { describe, expect, it } from "vitest";
import {
  addClip, addSubtitle, addTrack, deleteClip, moveClip, moveSubtitle, moveTrack, removeTrack,
  snapPoints, snapTo, splitClip, trimEnd, trimStart, updateClip,
  applyDissolve, rippleDelete, rippleTrim, setAnimated, setPropAt, toggleKeyframe, setTransition,
} from "../src/core/edit.js";
import type { SourceInfo } from "../src/core/timeline.js";
import { parseProject } from "../src/schema/project.js";

const sources = new Map<string, SourceInfo>([
  ["v", { kind: "video", duration: 10, width: 1080, height: 1920, hasAudio: true }],
  ["img", { kind: "image", duration: 0, width: 400, height: 160, hasAudio: false }],
]);

const base = parseProject({
  format: { fps: 30 },
  assets: [
    { id: "v", type: "video", path: "v.mp4" },
    { id: "img", type: "image", path: "logo.png" },
  ],
  tracks: [{ id: "v1" }, { id: "v2" }],
  clips: [{ id: "c1", asset: "v", track: "v1", start: 1, in: 2, out: 6 }],
  subtitles: { items: [{ start: 0, end: 1, text: "a" }, { start: 2, end: 3, text: "b" }] },
});

describe("edit operations", () => {
  it("never mutates the input and stays valid", () => {
    const before = JSON.stringify(base);
    const p = trimStart(splitClip(base, sources, "c1", 3).project, sources, "c1", 1.5);
    expect(JSON.stringify(base)).toBe(before);
    expect(() => parseProject(p)).not.toThrow();
  });

  it("adds clips: videos full length, images with default duration and native size", () => {
    const { project, clipId } = addClip(base, sources, { assetId: "v", trackId: "v2", start: 0.51 });
    const c = project.clips.find((c) => c.id === clipId)!;
    expect(c).toMatchObject({ start: 0.5, in: 0, out: 10 }); // snapped to frame 15 @30fps
    const img = addClip(base, sources, { assetId: "img", trackId: "v2", start: 0 });
    const ci = img.project.clips.find((c) => c.id === img.clipId)!;
    expect(ci).toMatchObject({ duration: 5, transform: { fit: "none" } });
  });

  it("moves in time and between tracks", () => {
    const p = moveClip(base, "c1", 4.02, "v2");
    expect(p.clips[0].track).toBe("v2");
    expect(p.clips[0].start).toBeCloseTo(121 / 30, 6);
    expect(moveClip(base, "c1", -5).clips[0].start).toBe(0);
  });

  it("trims the left edge keeping the right edge content in place", () => {
    const p = trimStart(base, sources, "c1", 2); // start 1→2, in 2→3, end stays 5
    expect(p.clips[0]).toMatchObject({ start: 2, in: 3, out: 6 });
    // cannot go before the start of the file: in would be < 0
    const q = trimStart(base, sources, "c1", -10);
    expect(q.clips[0]).toMatchObject({ start: 0, in: 1, out: 6 });
  });

  it("trims the right edge within the file length", () => {
    expect(trimEnd(base, sources, "c1", 3).clips[0]).toMatchObject({ out: 4 });
    expect(trimEnd(base, sources, "c1", 99).clips[0]).toMatchObject({ out: 10 });
    expect(trimEnd(base, sources, "c1", 0).clips[0].out).toBeCloseTo(2 + 1 / 30, 5); // min 1 frame
  });

  it("splits at the playhead", () => {
    const { project, newId } = splitClip(base, sources, "c1", 3);
    const [a, b] = project.clips;
    expect(a).toMatchObject({ id: "c1", start: 1, in: 2, out: 4 });
    expect(b).toMatchObject({ id: newId, start: 3, in: 4, out: 6 });
    expect(splitClip(base, sources, "c1", 0.5).newId).toBeNull(); // outside the clip
  });

  it("deletes and updates", () => {
    expect(deleteClip(base, "c1").clips).toHaveLength(0);
    const p = updateClip(base, "c1", { transform: { scale: 2 } as never, chromaKey: { color: "blue" } as never });
    expect(p.clips[0].transform).toMatchObject({ scale: 2, fit: "contain" });
    expect(updateClip(p, "c1", { chromaKey: undefined }).clips[0].chromaKey).toBeUndefined();
  });

  it("manages tracks", () => {
    const { project, trackId } = addTrack(base);
    expect(trackId).toBe("v3");
    expect(moveTrack(project, "v3", -1).tracks.map((t) => t.id)).toEqual(["v1", "v3", "v2"]);
    expect(removeTrack(base, "v1").clips).toHaveLength(0);
  });

  it("edits subtitles", () => {
    const moved = moveSubtitle(base, 1, 5);
    expect(moved.subtitles.items[1]).toMatchObject({ start: 5, end: 6 });
    const { project, index } = addSubtitle(base, 1.2, "nova");
    expect(project.subtitles.items[index]).toMatchObject({ start: 1.2, text: "nova" });
    expect(project.subtitles.items.map((i) => i.text)).toEqual(["a", "nova", "b"]);
  });

  it("snaps to edges and playhead", () => {
    const pts = snapPoints(base, sources, { playhead: 7.5 });
    expect(pts).toEqual([0, 1, 2, 3, 5, 7.5]);
    expect(snapTo(4.95, pts, 0.1)).toEqual({ t: 5, snapped: 5 });
    expect(snapTo(4.5, pts, 0.1).snapped).toBeNull();
  });
});


describe("phase 4 edit operations", () => {
  const p0 = () =>
    parseProject({
      format: { fps: 10 },
      assets: [{ id: "a", type: "video", path: "a.mp4" }],
      tracks: [{ id: "v1" }],
      clips: [
        { id: "A", asset: "a", track: "v1", start: 0, in: 0, out: 2 },
        { id: "B", asset: "a", track: "v1", start: 2, in: 3, out: 5 },
        { id: "C", asset: "a", track: "v1", start: 6, in: 0, out: 1 },
      ],
    });
  const srcs = new Map([["a", { kind: "video" as const, duration: 10, width: 100, height: 100, hasAudio: true }]]);
  const frame = { width: 1080, height: 1920 };

  it("dissolve on the end of A becomes B's transitionIn (cross dissolve)", () => {
    const r = applyDissolve(p0(), srcs, "A", "out", 1);
    expect(r).toMatchObject({ clipId: "B", side: "in" });
    expect(r.project.clips[1].transitionIn).toEqual({ type: "dissolve", duration: 1, cross: true });
    expect(r.project.clips[0].transitionOut).toBeUndefined();
    // B's end touches nothing: fade out.
    const f = applyDissolve(r.project, srcs, "B", "out", 0.5);
    expect(f.project.clips[1].transitionOut).toEqual({ type: "dissolve", duration: 0.5, cross: false });
    expect(setTransition(f.project, "B", "in", undefined).clips[1].transitionIn).toBeUndefined();
  });

  it("ripple delete and ripple trim close the gap", () => {
    const d = rippleDelete(p0(), srcs, "A");
    expect(d.clips.map((c) => [c.id, c.start])).toEqual([["B", 0], ["C", 4]]);
    const q = rippleTrim(p0(), srcs, "B", 2.5, "start"); // Q: cut the first 0.5 s of B
    expect(q.clips.find((c) => c.id === "B")).toMatchObject({ start: 2, in: 3.5, out: 5 });
    expect(q.clips.find((c) => c.id === "C")!.start).toBe(5.5);
    const w = rippleTrim(p0(), srcs, "B", 3, "end"); // W: cut B after 3 s
    expect(w.clips.find((c) => c.id === "B")).toMatchObject({ start: 2, out: 4 });
    expect(w.clips.find((c) => c.id === "C")!.start).toBe(5);
  });

  it("keyframes: stopwatch, set at time, toggle", () => {
    let p = setAnimated(p0(), "A", "scale", 0, true, frame);
    expect(p.clips[0].keyframes!.scale).toEqual([{ t: 0, v: 1, ease: "linear" }]);
    p = setPropAt(p, "A", "scale", 1, 2);
    expect(p.clips[0].keyframes!.scale!.map((k) => [k.t, k.v])).toEqual([[0, 1], [1, 2]]);
    p = setPropAt(p, "A", "scale", 1, 3); // same time: updates
    expect(p.clips[0].keyframes!.scale!.length).toBe(2);
    p = toggleKeyframe(p, "A", "scale", 0.5, frame); // adds at 0.5 with the interpolated value
    expect(p.clips[0].keyframes!.scale![1]).toMatchObject({ t: 0.5, v: 2 });
    p = toggleKeyframe(p, "A", "scale", 0.5, frame); // removes it
    expect(p.clips[0].keyframes!.scale!.length).toBe(2);
    p = setAnimated(p, "A", "scale", 1, false, frame); // stopwatch off keeps the value at t
    expect(p.clips[0].keyframes).toBeUndefined();
    expect(p.clips[0].transform.scale).toBe(3);
  });
});
