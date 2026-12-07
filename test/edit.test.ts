import { describe, expect, it } from "vitest";
import {
  addClip, addSubtitle, addTrack, deleteClip, moveClip, moveSubtitle, moveTrack, removeTrack,
  snapPoints, snapTo, splitClip, trimEnd, trimStart, updateClip,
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
