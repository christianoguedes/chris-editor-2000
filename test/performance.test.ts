/**
 * Render performance ("Máximo" / "Equilibrado") and the graphics card (GPU)
 * or processor (CPU) for encoding. The GPU detection is faked (the CI has no
 * graphics card): the choice of encoder, its arguments, the automatic fall
 * back to the processor and the flags that reach ffmpeg and HyperFrames are
 * checked without one.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { t } from "../src/i18n/index.js";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeSample } from "../examples/make-sample.js";
import { h264OutputArgs, hwCandidates, type HwEncoder } from "../src/core/encoders.js";
import { chooseEncoder, detectHwEncoder, setAcceleration, setEncoderProbe, withH264Encoder } from "../src/core/gpu.js";
import { getHyperframesRunner, hyperframesPerfArgs, renderHyperframes, setHyperframesRunner } from "../src/core/hyperframes.js";
import { ffmpegGlobalThreadArgs, ffmpegThreads, hyperframesWorkers } from "../src/core/performance.js";
import { probe } from "../src/core/probe.js";
import { proxyArgs } from "../src/core/proxy.js";
import { loadProject } from "../src/core/project-io.js";
import { prepareRender, render } from "../src/render/render.js";
import { trimArgs } from "../src/server/export-project.js";
import { freshDir } from "./helpers.js";

let dir: string;
let projectFile: string;

beforeAll(async () => {
  dir = await freshDir("performance");
  projectFile = await makeSample(path.join(dir, "proj"), { long: false });
});

afterAll(() => {
  setEncoderProbe();
  setAcceleration("gpu");
});

describe("performance modes", () => {
  it("max leaves ffmpeg and HyperFrames on their own (all cores)", () => {
    expect(ffmpegThreads("max", 16)).toBeUndefined();
    expect(ffmpegThreads(undefined, 16)).toBeUndefined();
    expect(ffmpegGlobalThreadArgs("max", true, 16)).toEqual([]);
    expect(hyperframesWorkers("max", 16)).toBe("auto");
  });

  it("balanced uses about half", () => {
    expect(ffmpegThreads("balanced", 16)).toBe(8);
    expect(ffmpegThreads("balanced", 1)).toBe(1);
    expect(ffmpegGlobalThreadArgs("balanced", true, 8)).toEqual(["-filter_complex_threads", "4"]);
    expect(ffmpegGlobalThreadArgs("balanced", false, 8)).toEqual(["-filter_threads", "4"]);
    // HyperFrames auto: cores - 2, capped at max(6, cores / 8); half of that, at least 1.
    expect(hyperframesWorkers("balanced", 16)).toBe("3");
    expect(hyperframesWorkers("balanced", 8)).toBe("3");
    expect(hyperframesWorkers("balanced", 2)).toBe("1");
    expect(hyperframesWorkers("balanced", 128)).toBe("8");
  });

  it("the render's ffmpeg command gets the thread limits", async () => {
    const lp = await loadProject(projectFile);
    const { plan } = await prepareRender(lp, { performance: "balanced", encoder: "libx264" });
    const n = String(ffmpegThreads("balanced"));
    expect(plan.args.slice(0, 2)).toEqual(["-filter_complex_threads", n]);
    const out = plan.args.indexOf("-threads");
    expect(plan.args[out + 1]).toBe(n);
    expect(out).toBeGreaterThan(plan.args.indexOf("-c:v"));
    const max = await prepareRender(lp, { performance: "max", encoder: "libx264" });
    expect(max.plan.args).not.toContain("-threads");
    expect(max.plan.args).not.toContain("-filter_complex_threads");
  });

  it("proxies get them too", async () => {
    const info = await probe(path.join(dir, "proj", "media", "bruto.mp4"));
    const a = proxyArgs(info.path, "out.mp4", info, 480, { performance: "balanced" });
    expect(a[0]).toBe("-filter_threads");
    expect(a).toContain("-threads");
    expect(proxyArgs(info.path, "out.mp4", info, 480)).not.toContain("-threads");
  });

  it("HyperFrames: workers, Chrome without the GPU on \"processador\", lower priority on \"equilibrado\"", async () => {
    expect(hyperframesPerfArgs({ performance: "max", acceleration: "gpu" })).toEqual(["-w", "auto"]);
    expect(hyperframesPerfArgs({ performance: "balanced", acceleration: "cpu" })).toEqual(["-w", hyperframesWorkers("balanced"), "--no-browser-gpu"]);
    // `--gpu` (HyperFrames' H.264 hardware encoding) never applies to the WebM with transparency.
    expect(hyperframesPerfArgs({ acceleration: "gpu" })).not.toContain("--gpu");

    // A stand-in for the CLI records what it got and its own priority.
    const fake = path.join(dir, "fake-hf.mjs");
    const log = path.join(dir, "fake-hf.json");
    await writeFile(
      fake,
      `import { writeFileSync } from "node:fs"; import os from "node:os";
       const a = process.argv.slice(2);
       await new Promise((r) => setTimeout(r, 200));
       writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: a, priority: os.getPriority() }));
       writeFileSync(a[a.indexOf("-o") + 1], "webm");`,
    );
    const before = getHyperframesRunner()!;
    setHyperframesRunner({ command: process.execPath, args: [fake], env: { ...(process.env as Record<string, string>) } });
    try {
      const entry = path.join(dir, "anim", "index.html");
      await mkdir(path.dirname(entry), { recursive: true });
      await writeFile(entry, "<div data-composition-id=x data-width=10 data-height=10 data-duration=1></div>");
      await renderHyperframes(entry, path.join(dir, "anim.webm"), { performance: "balanced", acceleration: "cpu" });
      const got = JSON.parse(await readFile(log, "utf8")) as { args: string[]; priority: number };
      expect(got.args).toContain("--no-browser-gpu");
      expect(got.args[got.args.indexOf("-w") + 1]).toBe(hyperframesWorkers("balanced"));
      if (process.platform !== "win32") expect(got.priority).toBeGreaterThan(0);
      expect(existsSync(path.join(dir, "anim.webm"))).toBe(true);

      await renderHyperframes(entry, path.join(dir, "anim2.webm"), { performance: "max", acceleration: "gpu" });
      const got2 = JSON.parse(await readFile(log, "utf8")) as { args: string[]; priority: number };
      expect(got2.args).not.toContain("--no-browser-gpu");
      expect(got2.args[got2.args.indexOf("-w") + 1]).toBe("auto");
    } finally {
      setHyperframesRunner(before);
    }
  });
});

describe("graphics card (GPU) or processor (CPU)", () => {
  it("candidates per platform", () => {
    expect(hwCandidates("darwin")).toEqual(["h264_videotoolbox"]);
    expect(hwCandidates("win32")).toEqual(["h264_nvenc", "h264_qsv", "h264_amf"]);
    expect(hwCandidates("linux")).toEqual(["h264_nvenc", "h264_qsv", "h264_amf"]);
  });

  it("encoder arguments roughly match the x264 quality", () => {
    const q = { crf: 18, preset: "medium" };
    expect(h264OutputArgs("libx264", q)).toEqual(["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-profile:v", "high"]);
    expect(h264OutputArgs("h264_nvenc", q)).toEqual(["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "19", "-b:v", "0", "-pix_fmt", "yuv420p", "-profile:v", "high"]);
    expect(h264OutputArgs("h264_qsv", { crf: 28, preset: "veryfast" })).toEqual(["-c:v", "h264_qsv", "-preset", "veryfast", "-global_quality", "29", "-pix_fmt", "nv12", "-profile:v", "high"]);
    expect(h264OutputArgs("h264_amf", q).slice(0, 10)).toEqual(["-c:v", "h264_amf", "-quality", "balanced", "-rc", "cqp", "-qp_i", "18", "-qp_p", "20"]);
    expect(h264OutputArgs("h264_videotoolbox", q).slice(0, 4)).toEqual(["-c:v", "h264_videotoolbox", "-q:v", "65"]);
    expect(h264OutputArgs("h264_videotoolbox", { crf: 28, preset: "veryfast" })[3]).toBe("45");
  });

  it("detects the first encoder whose test encode works, once per process", async () => {
    const tried: HwEncoder[] = [];
    setEncoderProbe(async (e) => (tried.push(e), e === "h264_qsv"), "win32");
    expect(await detectHwEncoder()).toBe("h264_qsv");
    expect(await detectHwEncoder()).toBe("h264_qsv");
    expect(tried).toEqual(["h264_nvenc", "h264_qsv"]);
    expect(await chooseEncoder("gpu")).toBe("h264_qsv");
    expect(await chooseEncoder("cpu")).toBe("libx264");

    setEncoderProbe(async () => true, "darwin");
    expect(await chooseEncoder("gpu")).toBe("h264_videotoolbox");
    // A probe that throws counts as "doesn't work".
    setEncoderProbe(async () => {
      throw new Error("no device");
    }, "linux");
    expect(await chooseEncoder("gpu")).toBe("libx264");
  });

  it("the user's choice is the default", async () => {
    setEncoderProbe(async () => true, "linux");
    setAcceleration("cpu");
    expect(await chooseEncoder()).toBe("libx264");
    setAcceleration("gpu");
    expect(await chooseEncoder()).toBe("h264_nvenc");
  });

  it("a GPU failure is done again by the processor, with a warning; a cancel is not", async () => {
    setEncoderProbe(async () => true, "linux");
    const used: string[] = [];
    const r = await withH264Encoder({}, async (enc) => {
      used.push(enc);
      if (enc !== "libx264") throw new Error("ffmpeg exited with code 1:\nOpenEncodeSessionEx failed: out of memory");
      return "ok";
    });
    expect(used).toEqual(["h264_nvenc", "libx264"]);
    expect(r).toMatchObject({ value: "ok", encoder: "libx264" });
    expect(r.warning).toContain(t("gpu.fellBack", { encoder: "NVIDIA (NVENC)", why: " (OpenEncodeSessionEx failed: out of memory)" }));

    const ac = new AbortController();
    ac.abort();
    await expect(withH264Encoder({ signal: ac.signal }, async () => Promise.reject(new Error("cancelado")))).rejects.toThrow("cancelado");
    // The processor failing is a real failure.
    await expect(withH264Encoder({ acceleration: "cpu" }, async () => Promise.reject(new Error("broken")))).rejects.toThrow("broken");
  });

  it("export trims use the GPU encoder for SDR video and keep libx264 for HDR", async () => {
    const info = await probe(path.join(dir, "proj", "media", "bruto.mp4"));
    const a = await trimArgs(info.path, "x.mp4", 0, 1, info, "h264_nvenc");
    expect(a).toContain("h264_nvenc");
    const hdr = await trimArgs(info.path, "x.mp4", 0, 1, { ...info, hdr: true }, "h264_nvenc");
    expect(hdr).toContain("libx264");
    expect(hdr).not.toContain("h264_nvenc");
  });

  it("a real render with a GPU that does not work here falls back to the processor", async () => {
    // The fake detection says NVENC works; this machine has no NVIDIA card, so ffmpeg fails with it.
    setEncoderProbe(async (e) => e === "h264_nvenc", "linux");
    const lp = await loadProject(projectFile);
    const out = path.join(dir, "fallback.mp4");
    const r = await render(lp, { draft: true, output: out, range: { start: 0, end: 1 }, performance: "balanced" });
    expect(existsSync(out)).toBe(true);
    expect((await probe(out)).duration).toBeCloseTo(1, 1);
    expect(r.performance).toBe("balanced");
    if (r.encoder === "libx264") expect(r.warnings.join("\n")).toContain(t("gpu.fellBack", { encoder: "NVIDIA (NVENC)", why: "" }).split(";")[0]);
    else expect(r.encoder).toBe("h264_nvenc"); // a machine with a working NVIDIA card
  }, 300_000); // lower priority ("Equilibrado"): slow on a busy test machine
});
