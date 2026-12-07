import { describe, expect, it } from "vitest";
import { placeClip, rotatedBounds, visibleRegion } from "../src/core/layout.js";

const T = { fit: "contain" as const, scale: 1, rotation: 0, opacity: 1 };
const frame = { width: 1080, height: 1920 };

describe("layout", () => {
  it("contain / cover / none / fill", () => {
    const src = { width: 1920, height: 1080 };
    expect(placeClip(src, frame, T)).toMatchObject({ width: 1080, height: 607.5, cx: 540, cy: 960 });
    expect(placeClip(src, frame, { ...T, fit: "cover" })).toMatchObject({ width: 1920 * (1920 / 1080), height: 1920 });
    expect(placeClip(src, frame, { ...T, fit: "none", scale: 0.5 })).toMatchObject({ width: 960, height: 540 });
    expect(placeClip(src, frame, { ...T, fit: "fill" })).toMatchObject({ width: 1080, height: 1920 });
  });

  it("visible region of a zoomed clip", () => {
    const p = placeClip({ width: 2160, height: 3840 }, frame, { ...T, scale: 2 });
    const vr = visibleRegion(p, frame)!;
    expect(vr.dst).toEqual({ x: 0, y: 0, width: 1080, height: 1920 });
    expect(vr.src.x).toBeCloseTo(0.25);
    expect(vr.src.width).toBeCloseTo(0.5);
  });

  it("offscreen clip has no visible region", () => {
    const p = placeClip({ width: 100, height: 100 }, frame, { ...T, fit: "none", x: -500 });
    expect(visibleRegion(p, frame)).toBeNull();
  });

  it("rotated bounds", () => {
    const b = rotatedBounds(100, 50, 90);
    expect(b.width).toBeCloseTo(50);
    expect(b.height).toBeCloseTo(100);
  });
});
