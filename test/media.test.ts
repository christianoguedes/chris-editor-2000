/**
 * Phone video: HDR (HLG/PQ) is tone mapped to SDR the same way in the proxy
 * and in the render; variable frame rate becomes constant in the proxy; and
 * the waveform of the audio for the timeline.
 */
import { beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { proxyArgs, proxyFps } from "../src/core/proxy.js";
import { toneMapFilters } from "../src/core/color.js";
import { ffmpegPath, runFfmpeg } from "../src/core/ffmpeg.js";
import { probe } from "../src/core/probe.js";
import { ensureWaveform } from "../src/core/waveform.js";
import { render } from "../src/render/render.js";
import { loadProject, saveProject } from "../src/core/project-io.js";
import { freshDir, pixelAt, run } from "./helpers.js";

let dir: string;
let hlg: string;
let vfr: string;

beforeAll(async () => {
  dir = await freshDir("media");
  hlg = path.join(dir, "hlg.mp4");
  vfr = path.join(dir, "vfr.mp4");
  // 10-bit HEVC tagged BT.2020 / HLG, like an iPhone, with a tone for the waveform.
  await run(ffmpegPath(), ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:d=2:r=30", "-f", "lavfi", "-i", "sine=frequency=300:duration=2",
    "-vf", "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc", "-c:v", "libx265", "-x265-params", "log-level=error", "-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc",
    "-c:a", "aac", "-shortest", hlg]);
  // Variable frame rate: a 0.4 s gap after frame 45.
  await run(ffmpegPath(), ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x240:d=3:r=30", "-vf", "setpts='N/30/TB+if(gt(N,45),0.4,0)/TB'", "-fps_mode", "vfr", "-c:v", "libx264", vfr]);
});

describe("phone video", () => {
  it("detects HDR and variable frame rate", async () => {
    expect(await probe(hlg)).toMatchObject({ hdr: true, transfer: "arib-std-b67" });
    expect((await probe(vfr)).vfr).toBe(true);
    expect(proxyFps({ fps: 30 })).toBe(30);
    expect(proxyFps({ fps: 29.97 })).toBe(29.97);
    expect(proxyFps({ fps: 59.7 })).toBe(59.94);
  });

  it("the proxy of an HDR video is SDR BT.709, 720p max, and matches the render", async () => {
    const info = await probe(hlg);
    const out = path.join(dir, "hlg-proxy.mp4");
    await runFfmpeg(proxyArgs(hlg, out, info));
    const p = await probe(out);
    expect(p).toMatchObject({ hdr: false, transfer: "bt709", vfr: false, height: 360 });

    const file = path.join(dir, "hdr", "project.json");
    await saveProject(file, {
      format: { aspect: "16:9", width: 640, height: 360 },
      assets: [{ id: "h", type: "video", path: hlg }],
      tracks: [{ id: "v1" }],
      clips: [{ id: "c", asset: "h", track: "v1", start: 0 }],
    });
    const r = await render(await loadProject(file));
    // An unconverted HDR frame is off by far more; ffmpeg's arm64 (Mac) conversions
    // round a bit differently from x86 (seen: 25 on one channel of a dark blue).
    for (const [x, y] of [[100, 100], [400, 250], [600, 30]]) {
      const a = await pixelAt(r.output, 1, x, y);
      const b = await pixelAt(out, 1, x, y);
      for (let i = 0; i < 3; i++) expect(Math.abs(a[i] - b[i]), `(${x},${y}) render ${a} proxy ${b}`).toBeLessThan(32);
    }
  });

  it("tone mapping keeps the colors of the SDR range (not pale)", async () => {
    // SDR content encoded as real HLG (diffuse white at 203 nits), then tone mapped back.
    const src = path.join(dir, "sdr.mkv");
    const hdr = path.join(dir, "real-hlg.mkv");
    await run(ffmpegPath(), ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x180:d=1:r=30", "-frames:v", "1", "-pix_fmt", "yuv420p", src]);
    await run(ffmpegPath(), ["-v", "error", "-y", "-i", src, "-vf",
      "zscale=tin=bt709:min=bt709:pin=bt709:rin=tv:t=linear:m=bt709:p=bt709:r=tv:npl=203,format=gbrpf32le,zscale=p=bt2020:t=linear," +
      "zscale=t=arib-std-b67:m=bt2020nc:p=bt2020:r=tv:npl=203,format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv",
      "-c:v", "ffv1", "-frames:v", "1", hdr]);
    const stats = async (file: string, filters = "") => {
      const r = await run(ffmpegPath(), ["-v", "error", "-i", file, "-vf", `${filters}signalstats,metadata=print:file=-`, "-f", "null", "-"]);
      const num = (k: string) => Number(new RegExp(`${k}=([\\d.]+)`).exec(r)![1]);
      return { y: num("YAVG"), sat: num("SATAVG") };
    };
    const a = await stats(src);
    const b = await stats(hdr, `${toneMapFilters("arib-std-b67")},`);
    // ffmpeg 6 (Linux) to 9 (installers): ~0.97 luma, 0.88–0.94 saturation; the old hable chain gave ~0.79 and ~0.74.
    expect(b.y / a.y, `luma ${b.y} vs ${a.y}`).toBeGreaterThan(0.9);
    expect(b.sat / a.sat, `saturation ${b.sat} vs ${a.sat}`).toBeGreaterThan(0.82);
  });

  it("the proxy of a variable frame rate video is constant and keeps the timing", async () => {
    const info = await probe(vfr);
    const out = path.join(dir, "vfr-proxy.mp4");
    await runFfmpeg(proxyArgs(vfr, out, info));
    const p = await probe(out);
    expect(p.vfr).toBe(false);
    expect(Math.abs(p.duration - info.duration)).toBeLessThan(0.1);
  });

  it("waveform: 50 peaks per second, loud where the tone is", async () => {
    const w = (await ensureWaveform(dir, await probe(hlg)))!;
    const peaks = Buffer.from(w.peaks, "base64");
    expect(w.rate).toBe(50);
    expect(peaks.length).toBeGreaterThanOrEqual(95);
    expect(peaks[50]).toBeGreaterThan(80); // sine at 1/8 of full scale → √0.125 · 255 ≈ 90
    expect(await ensureWaveform(dir, await probe(vfr))).toBeNull();
  });
});
