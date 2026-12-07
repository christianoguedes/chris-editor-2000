import { describe, expect, it } from "vitest";
import { frameSize, parseProject, ProjectValidationError, projectJsonSchema, resolveKeyColor } from "../src/schema/project.js";

const base = {
  assets: [
    { id: "v", type: "video", path: "a.mp4" },
    { id: "img", type: "image", path: "logo.png" },
  ],
  tracks: [{ id: "t1" }, { id: "t2" }],
};

describe("project schema", () => {
  it("fills defaults", () => {
    const p = parseProject({ ...base, clips: [{ id: "c", asset: "v", track: "t1", start: 0 }] });
    expect(p.format).toEqual({ aspect: "9:16", fps: 30, background: "#000000" });
    expect(frameSize(p)).toEqual({ width: 1080, height: 1920 });
    expect(p.clips[0].transform).toEqual({ fit: "contain", scale: 1, rotation: 0, opacity: 1 });
    expect(p.clips[0].in).toBe(0);
    expect(p.subtitles.style.fontSize).toBe(64);
    expect(p.render.crf).toBe(17);
  });

  it("16:9 frame size", () => {
    expect(frameSize(parseProject({ format: { aspect: "16:9" } }))).toEqual({ width: 1920, height: 1080 });
  });

  it("reports readable errors", () => {
    try {
      parseProject({
        ...base,
        clips: [
          { id: "c", asset: "nope", track: "t9", start: 0 },
          { id: "c", asset: "img", track: "t1", start: 0 },
          { id: "d", asset: "v", track: "t1", start: 0, in: 5, out: 2 },
        ],
      });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ProjectValidationError);
      const msgs = (e as ProjectValidationError).issues.map((i) => `${i.path}: ${i.message}`);
      expect(msgs).toContain('clips.0.asset: unknown asset "nope"');
      expect(msgs).toContain('clips.0.track: unknown track "t9"');
      expect(msgs).toContain('clips.1.id: duplicate id "c"');
      expect(msgs).toContain("clips.1.duration: image clips need a `duration`");
      expect(msgs).toContain("clips.2.out: `out` must be greater than `in`");
    }
  });

  it("chroma key presets", () => {
    const p = parseProject({ ...base, clips: [{ id: "c", asset: "v", track: "t1", start: 0, chromaKey: {} }] });
    expect(p.clips[0].chromaKey).toEqual({ enabled: true, color: "green", similarity: 0.15, blend: 0.08 });
    expect(resolveKeyColor("green")).toBe("#00FF00");
    expect(resolveKeyColor("blue")).toBe("#0000FF");
    expect(resolveKeyColor("magenta")).toBe("#FF00FF");
    expect(resolveKeyColor("#12ab34")).toBe("#12AB34");
    expect(() => parseProject({ ...base, clips: [{ id: "c", asset: "v", track: "t1", start: 0, chromaKey: { color: "red" } }] })).toThrow();
  });

  it("exports a JSON Schema", () => {
    const s = projectJsonSchema() as { properties: Record<string, unknown> };
    expect(Object.keys(s.properties)).toEqual(expect.arrayContaining(["format", "assets", "tracks", "clips", "subtitles"]));
  });
});
