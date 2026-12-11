/**
 * Sequences: a HyperFrames composition read as a timeline model and edited
 * back into its HTML (src/core/hf-edit.ts, src/server/sequence.ts). Every
 * edit must change only the literal it is about; one test renders before and
 * after with the real HyperFrames CLI.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { captionsHtml, ufcatCaptionStyle } from "../src/core/captions.js";
import { applySequenceOp, readSequence, SequenceEditError, type SequenceModel, type SequenceOp } from "../src/core/hf-edit.js";
import { parseComposition, renderHyperframes } from "../src/core/hyperframes.js";
import { parseProject } from "../src/schema/project.js";
import { setClipVariable } from "../src/core/edit.js";
import { injectLive } from "../src/core/hf-live.js";
import { coerceValue, customValues, declaredVariables, parseDeclarations, valuesKey } from "../src/core/hf-variables.js";
import { startServer, type RunningServer } from "../src/server/server.js";
import { CAIXA, TARJA } from "./fixtures/hf-sequences.js";
import { freshDir, near, pixelAt } from "./helpers.js";
import { t } from "../src/i18n/index.js";

const require = createRequire(import.meta.url);
// HyperFrames renders one at a time per user account (other test files, other checkouts): this file's
// render gets its own slot instead of failing with "Another render is running" (renders use --no-wait).
process.env.HYPERFRAMES_RENDER_LOCK_DIR = path.join(import.meta.dirname, ".tmp", "hf-edit-lock");
const el = (m: SequenceModel, id: string) => m.elements.find((e) => e.id === id)!;
const apply = (html: string, op: SequenceOp) => applySequenceOp(html, op);
/** `html` with each [from, to] replaced once (each `from` must occur exactly once). */
function edited(html: string, ...changes: [string, string][]): string {
  let out = html;
  for (const [from, to] of changes) {
    expect(out.split(from).length - 1, `"${from}" once`).toBe(1);
    out = out.replace(from, () => to);
  }
  return out;
}
function rejects(html: string, op: SequenceOp, message: RegExp): void {
  let err: unknown;
  try {
    apply(html, op);
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(SequenceEditError);
  expect((err as Error).message).toMatch(message);
}

describe("sequence: reading", () => {
  it("the red box of the agent", () => {
    const m = readSequence(CAIXA);
    expect(m.composition).toEqual({ id: "main", width: 1080, height: 1920, duration: 2, fps: 30 });
    expect(m.warnings).toEqual([]);
    const box = el(m, "box");
    expect(box).toMatchObject({ idSource: "id", selector: "#box", tag: "div", kind: "visual", timed: false, track: 0, start: 0, duration: 2 });
    expect(box.tweens).toHaveLength(1);
    expect(box.tweens[0]).toMatchObject({ method: "from", start: 0, duration: 0.5, position: null, props: ["x"], editable: true, format: "flat" });
    expect(box.tweens[0].keyframes).toEqual([
      { time: 0, values: { x: -400 } },
      { time: 0.5, values: {} },
    ]);
    // The hold that sets the timeline length is not an element's tween.
    expect(m.otherTweens.map((tt) => tt.selector)).toEqual(["dwell/hold"]);
    expect(m.otherTweens[0].editable).toBe(false);
  });

  it("a lower third: tracks, timing, sound, text, variables; loops and CSS animations are read-only", () => {
    const m = readSequence(TARJA);
    expect(m.composition).toMatchObject({ id: "tarja", duration: 5 });
    expect(m.elements.map((e) => [e.id, e.kind, e.track, e.start, e.duration])).toEqual([
      ["barra", "visual", 0, 0, 5],
      ["nome", "visual", 1, 0.3, 4.4],
      ["cargo", "visual", 2, 0.5, 4.2],
      [expect.stringMatching(/^hf-/), "visual", 0, 0, 5],
      ["whoosh", "audio", 3, 0, 1.2],
    ]);
    expect(el(m, "nome").text).toBe("Ana Souza");
    expect(el(m, "whoosh")).toMatchObject({ src: "whoosh.mp3", volume: 0.8, fadeIn: 0, fadeOut: 0, timed: true });
    expect(m.variables.map((v) => [v.id, v.default])).toEqual([
      ["nome", "Ana Souza"],
      ["cargo", "Reitora"],
    ]);
    const ponto = m.elements[3];
    expect(ponto).toMatchObject({ idSource: "computed", cssAnimations: [".ponto"] });
    expect(ponto.selector).toBe(`[data-hf-id="${ponto.id}"]`);
    // Literal tweens are editable; the forEach exit is read-only, on both elements it animates.
    expect(el(m, "barra").tweens.map((tt2) => [tt2.method, tt2.props, tt2.editable])).toEqual([["from", ["scaleX"], true]]);
    const cargo = el(m, "cargo").tweens;
    expect(cargo[0]).toMatchObject({ format: "percentage", start: 0.5, duration: 0.5, editable: true });
    expect(cargo[0].keyframes).toEqual([
      { time: 0.5, values: { y: 30, opacity: 0 } },
      { time: 1, values: { y: 0, opacity: 1 } },
    ]);
    expect(cargo[1]).toMatchObject({ props: ["opacity"], editable: false, reason: t("hfEdit.inLoop"), targets: ["nome", "cargo"] });
    expect(el(m, "nome").tweens[1].id).toBe(cargo[1].id);
  });

  it("the animated subtitles (drawn by code every frame): read-only, with a warning", () => {
    const p = parseProject({ format: { aspect: "9:16" }, subtitles: { style: ufcatCaptionStyle(1080, 1920), items: [{ start: 0, end: 1, text: "Bom dia" }] } });
    const html = captionsHtml(p, { duration: 2, gsapUrl: "gsap.min.js", fonts: [] });
    const m = readSequence(html);
    expect(m.composition).toMatchObject({ id: "main", width: 1080, height: 1920, duration: 2 });
    expect(m.elements.map((e) => e.id)).toEqual(["g0", "g0w0", "g0w1"]);
    expect(el(m, "g0w1")).toMatchObject({ text: "dia", parent: "g0" });
    expect(m.otherTweens).toHaveLength(1);
    expect(m.otherTweens[0]).toMatchObject({ editable: false, reason: expect.stringMatching(/Drawn by code.*modifiers/) });
    expect(m.warnings.join(" ")).toMatch(/drawn by code/);
  });

  it("not a composition", () => {
    expect(() => readSequence("<html><body><p>oi</p></body></html>")).toThrow(/data-composition-id/);
  });
});

describe("sequence: edits change only what they need", () => {
  it("timing: the attributes, and the element's tweens move with it", () => {
    const out = apply(TARJA, { op: "timing", element: "barra", start: 0.25 });
    expect(out).toBe(
      edited(
        TARJA,
        ['id="barra" class="clip" data-start="0"', 'id="barra" class="clip" data-start="0.25"'],
        ['ease: "power3.out" }, 0);', 'ease: "power3.out" }, 0.25);'],
      ),
    );
    expect(el(readSequence(out), "barra")).toMatchObject({ start: 0.25, duration: 5 });
    expect(el(readSequence(out), "barra").tweens[0].start).toBe(0.25);
    // Duration only: one attribute.
    expect(apply(TARJA, { op: "timing", element: "cargo", duration: 3 })).toBe(edited(TARJA, ['data-duration="4.2"', 'data-duration="3"']));
    // Same values: nothing changes.
    expect(apply(TARJA, { op: "timing", element: "cargo", start: 0.5, duration: 4.2 })).toBe(TARJA);
  });

  it("timing of an element without timing (the box): it becomes a clip; an implicit tween position is written", () => {
    const out = apply(CAIXA, { op: "timing", element: "box", start: 0.5, duration: 1.5 });
    expect(out).toBe(
      edited(CAIXA, ['<div id="box">', '<div id="box" data-start="0.5" data-duration="1.5">'], ['tl.from("#box",{x:-400,duration:0.5});', 'tl.from("#box",{x:-400,duration:0.5},0.5);']),
    );
    const box = el(readSequence(out), "box");
    expect(box).toMatchObject({ timed: true, start: 0.5, duration: 1.5 });
    expect(box.tweens[0].start).toBe(0.5);
  });

  it("track, media, text and variables: attribute or text only", () => {
    expect(apply(TARJA, { op: "track", element: "nome", track: 4 })).toBe(edited(TARJA, ['data-start="0.3" data-duration="4.4" data-track-index="1"', 'data-start="0.3" data-duration="4.4" data-track-index="4"']));
    expect(apply(TARJA, { op: "media", element: "whoosh", volume: 0.5, fadeIn: 0.2, mediaStart: 1 })).toBe(
      edited(TARJA, ['data-volume="0.8">', 'data-volume="0.5" data-media-start="1" data-fade-in="0.2">']),
    );
    const out = apply(TARJA, { op: "text", element: "nome", text: "João & Lima" });
    expect(out).toBe(edited(TARJA, [">Ana Souza</h1>", ">João &amp; Lima</h1>"]));
    expect(el(readSequence(out), "nome").text).toBe("João & Lima");
    const v = apply(TARJA, { op: "variable", id: "cargo", value: "Pró-reitor" });
    expect(v).toBe(edited(TARJA, ['"default":"Reitora"', '"default":"Pró-reitor"']));
    expect(readSequence(v).variables[1].default).toBe("Pró-reitor");
  });

  it("an element with a computed id gets it written, so it keeps the same id", () => {
    const ponto = readSequence(TARJA).elements[3];
    const out = apply(TARJA, { op: "track", element: ponto.id, track: 5 });
    expect(out).toBe(edited(TARJA, ['<div class="ponto">', `<div class="ponto" data-hf-id="${ponto.id}" data-track-index="5">`]));
    expect(readSequence(out).elements[3]).toMatchObject({ id: ponto.id, idSource: "hf-id", track: 5 });
  });

  it("a static value without a tween is the element's base value (gsap.set before the timeline)", () => {
    const out = apply(TARJA, { op: "props", element: "barra", time: 1, values: { x: 30 } });
    expect(out).toBe(edited(TARJA, ["      const tl = gsap.timeline", '      gsap.set("#barra", { x: 30 });\n      const tl = gsap.timeline']));
    expect(el(readSequence(out), "barra").base).toEqual({ x: 30 });
    // Again: the same set is updated in place.
    const again = apply(out, { op: "base", element: "barra", values: { x: 45, rotation: 2 } });
    expect(again).toBe(edited(out, ['gsap.set("#barra", { x: 30 });', 'gsap.set("#barra", { x: 45, rotation: 2 });']));
    // The compact one-line script keeps its style.
    expect(apply(CAIXA, { op: "base", element: "box", values: { y: 100 } })).toBe(edited(CAIXA, ["var tl=gsap.timeline", 'gsap.set("#box",{y:100});var tl=gsap.timeline']));
  });

  it("crop: the edges are CSS variables in the script (quoted keys); the element gets the mask that reads them, once", () => {
    const out = apply(CAIXA, { op: "props", element: "box", time: 0, values: { "--crop-left": 20 } });
    expect(out).toContain('gsap.set("#box",{"--crop-left":20});var tl=gsap.timeline');
    expect(out).toContain('<div id="box" style="--crop-left: 0; --crop-top: 0; --crop-right: 0; --crop-bottom: 0; --crop-feather: 0; mask-image: linear-gradient(to right, #0000 calc(var(--crop-left, 0) * 1%)');
    expect(out).toContain("mask-composite: intersect; mask-repeat: no-repeat;");
    expect(el(readSequence(out), "box").base).toEqual({ "--crop-left": 20 });
    // The stopwatch on the top edge, then a value at another time: keyframes of their own, the mask stays one.
    let anim = apply(out, { op: "keyframe", element: "box", time: 0.5, values: { "--crop-top": 0 } });
    anim = apply(anim, { op: "props", element: "box", time: 1.5, values: { "--crop-top": 60 } });
    expect(anim.split("mask-image").length - 1).toBe(1);
    const top = el(readSequence(anim), "box").tweens.find((tt) => tt.props.includes("--crop-top"))!;
    expect(top.editable).toBe(true);
    expect(top.keyframes.map((k) => [k.time, k.values["--crop-top"]])).toEqual([
      [0.5, 0],
      [1.5, 60],
    ]);
    // An existing value in the style is kept, and is what the editor reads.
    const own = CAIXA.replace('<div id="box">', '<div id="box" style="--crop-right: 15">');
    expect(apply(own, { op: "props", element: "box", time: 0, values: { "--crop-left": 5 } })).toContain('style="--crop-right: 15; --crop-left: 0; --crop-top: 0; --crop-bottom: 0;');
    rejects(CAIXA, { op: "props", element: "box", time: 0, values: { "--crop-left": 120 } }, /0.*100/);
    rejects(CAIXA, { op: "props", element: "box", time: 0, values: { "--crop-feather": -1 } }, /0.*500/);
  });

  it("keyframes on a keyframed tween: add, update, move, remove", () => {
    const add = apply(TARJA, { op: "keyframe", element: "cargo", time: 0.75, values: { y: 10 } });
    expect(add).toBe(edited(TARJA, ['"0%": { y: 30, opacity: 0 }, "100%"', '"0%": { y: 30, opacity: 0 }, "50%": { y: 10 }, "100%"']));
    expect(el(readSequence(add), "cargo").tweens[0].keyframes.map((k) => k.time)).toEqual([0.5, 0.75, 1]);
    const upd = apply(TARJA, { op: "keyframe", element: "cargo", time: 1, values: { y: 5 } });
    expect(upd).toBe(edited(TARJA, ['"100%": { y: 0, opacity: 1 }', '"100%": { y: 5, opacity: 1 }']));
    // Moving the last keyframe stretches the tween.
    const mv = apply(TARJA, { op: "move-keyframe", element: "cargo", from: 1, to: 1.5 });
    expect(mv).toBe(edited(TARJA, ["opacity: 1 } }, duration: 0.5 }, 0.5);", "opacity: 1 } }, duration: 1 }, 0.5);"]));
    // A keyframe after the tween extends it (keys re-keyed in place).
    const ext = apply(TARJA, { op: "keyframe", element: "cargo", time: 1.5, values: { y: -10 } });
    expect(el(readSequence(ext), "cargo").tweens[0].keyframes).toEqual([
      { time: 0.5, values: { y: 30, opacity: 0 } },
      { time: 1, values: { y: 0, opacity: 1 } },
      { time: 1.5, values: { y: -10 } },
    ]);
    expect(ext).toBe(edited(TARJA, ['"100%": { y: 0, opacity: 1 } }, duration: 0.5 }', '"50%": { y: 0, opacity: 1 }, "100%": { y: -10 } }, duration: 1 }']));
    // Removing one of two keyframes leaves a single set (a lone keyframe).
    const rm = apply(TARJA, { op: "remove-keyframe", element: "cargo", time: 1 });
    expect(rm).toBe(edited(TARJA, ['tl.to("#cargo", { keyframes: { "0%": { y: 30, opacity: 0 }, "100%": { y: 0, opacity: 1 } }, duration: 0.5 }, 0.5);', 'tl.set("#cargo", { y: 30, opacity: 0 }, 0.5);']));
  });

  it("a keyframe on a plain from() converts only that call to keyframes, keeping its curve", () => {
    const out = apply(TARJA, { op: "keyframe", element: "nome", time: 0.55, values: { y: 20 } });
    expect(out).toBe(
      edited(TARJA, [
        'tl.from("#nome", { y: 40, duration: 0.5, ease: "power2.out" }, 0.3);',
        'tl.to("#nome", { keyframes: { "0%": { y: 40 }, "50%": { y: 20 }, "100%": { y: 0, ease: "power2.out" }, easeEach: "none" }, duration: 0.5, ease: "none" }, 0.3);',
      ]),
    );
    expect(el(readSequence(out), "nome").tweens[0].keyframes.map((k) => [k.time, k.values.y])).toEqual([
      [0.3, 40],
      [0.55, 20],
      [0.8, 0],
    ]);
  });

  it("the first keyframe of a property is a set at that time; the second makes the motion", () => {
    const one = apply(TARJA, { op: "keyframe", element: "barra", time: 2, values: { y: -20 } });
    expect(one).toBe(edited(TARJA, ["4.4 + i * 0.1));\n", '4.4 + i * 0.1));\n      tl.set("#barra", { y: -20 }, 2);\n']));
    const two = apply(one, { op: "keyframe", element: "barra", time: 3, values: { y: 0 } });
    expect(two).toBe(edited(one, ['tl.set("#barra", { y: -20 }, 2);', 'tl.to("#barra", { keyframes: { "0%": { y: -20 }, "100%": { y: 0 }, easeEach: "none" }, duration: 1, ease: "none" }, 2);']));
    // The inspector rule: y is animated now, so editing it at 2.5 s adds a keyframe there.
    const three = apply(two, { op: "props", element: "barra", time: 2.5, values: { y: -5 } });
    expect(el(readSequence(three), "barra").tweens.find((tt3) => tt3.props.includes("y"))!.keyframes.map((k) => [k.time, k.values.y])).toEqual([
      [2, -20],
      [2.5, -5],
      [3, 0],
    ]);
  });

  it("dissolve: an opacity tween at the start or end, found again and updated, moving with the element", () => {
    const fadeIn = apply(TARJA, { op: "dissolve", element: "barra", edge: "in", duration: 0.4 });
    expect(fadeIn).toBe(edited(TARJA, ["4.4 + i * 0.1));\n", '4.4 + i * 0.1));\n      tl.from("#barra", { opacity: 0, duration: 0.4, ease: "none", data: "chris-dissolve-in" }, 0);\n']));
    const both = apply(fadeIn, { op: "dissolve", element: "barra", edge: "out", duration: 0.5 });
    const m = readSequence(both);
    expect(el(m, "barra").dissolve).toMatchObject({ in: { duration: 0.4 }, out: { duration: 0.5 } });
    expect(el(m, "barra").tweens.find((tt4) => tt4.dissolve === "out")!.start).toBe(4.5);
    // Update: duration and position literals only.
    expect(apply(both, { op: "dissolve", element: "barra", edge: "out", duration: 1 })).toBe(edited(both, ['duration: 0.5, ease: "none", data: "chris-dissolve-out" }, 4.5)', 'duration: 1, ease: "none", data: "chris-dissolve-out" }, 4)']));
    // Shortening the element moves the dissolve out to the new end.
    const short = apply(both, { op: "timing", element: "barra", duration: 3 });
    expect(el(readSequence(short), "barra").dissolve.out).toMatchObject({ duration: 0.5 });
    expect(el(readSequence(short), "barra").tweens.find((tt5) => tt5.dissolve === "out")!.start).toBe(2.5);
    // Remove.
    expect(apply(fadeIn, { op: "dissolve", element: "barra", edge: "in", duration: null })).not.toContain("chris-dissolve-in");
  });

  it("read-only targets are refused with a clear message", () => {
    rejects(TARJA, { op: "props", element: "nome", time: 1, values: { opacity: 0.5 } }, /read only: Generated inside a loop/);
    rejects(TARJA, { op: "timing", element: "nome", start: 1 }, /read-only animation/);
    rejects(TARJA, { op: "dissolve", element: "cargo", edge: "in", duration: 0.3 }, /already animates the opacity/);
    rejects(TARJA, { op: "keyframe", element: "barra", time: 0.2, values: { scale: 1.2 } }, /scaleX\/scaleY/);
    rejects(TARJA, { op: "media", element: "nome", volume: 0.5 }, /neither audio nor video/);
    rejects(TARJA, { op: "track", element: "nada", track: 1 }, /does not exist/);
    rejects(TARJA, { op: "base", element: "cargo", values: { y: 3 } }, /is animated/);
    rejects(TARJA, { op: "keyframe", element: "cargo", time: 1, values: { opacity: 2 } }, /opacity goes from 0 to 1/);
    rejects(TARJA, { op: "variable", id: "cor", value: "x" }, /not declared/);
    rejects(TARJA, { op: "remove-keyframe", element: "cargo", time: 3 }, /there is no keyframe/);
    const p = parseProject({ format: { aspect: "9:16" }, subtitles: { style: ufcatCaptionStyle(1080, 1920), items: [{ start: 0, end: 1, text: "Bom dia" }] } });
    rejects(captionsHtml(p, { duration: 2, gsapUrl: "gsap.min.js", fonts: [] }), { op: "text", element: "g0", text: "x" }, /is not simple/);
  });

  it("every result still reads, and the rest of the file is byte-identical", () => {
    const ops: [string, SequenceOp][] = [
      [TARJA, { op: "keyframe", element: "cargo", time: 0.6, values: { x: 12, y: 3 } }],
      [TARJA, { op: "move-keyframe", element: "nome", from: 0.3, to: 0.2 }],
      [TARJA, { op: "remove-keyframe", element: "nome", time: 0.8 }],
      [CAIXA, { op: "keyframe", element: "box", time: 1, values: { x: 500 } }],
      [CAIXA, { op: "dissolve", element: "box", edge: "out", duration: 0.5 }],
    ];
    for (const [html, op] of ops) {
      const out = apply(html, op);
      expect(out).not.toBe(html);
      readSequence(out);
      // Everything outside the timeline script is untouched.
      const outside = (s: string) => s.slice(0, s.lastIndexOf("<script>")) + s.slice(s.lastIndexOf("</script>"));
      expect(outside(out)).toBe(outside(html));
    }
  });
});

describe("sequence: text variables ($nome)", () => {
  it("binding a text to a declared variable only adds data-var-text; the fallback text stays", () => {
    const out = apply(TARJA, { op: "bind-variable", element: "nome", id: "nome" });
    expect(out).toBe(edited(TARJA, ['data-track-index="1">Ana Souza', 'data-track-index="1" data-var-text="nome">Ana Souza']));
    const m = readSequence(out);
    expect(el(m, "nome")).toMatchObject({ variable: "nome", text: "Ana Souza" });
    expect(m.variables).toHaveLength(2);
  });

  it("a new variable is declared as a string whose default is the text shown, appended to the list as written", () => {
    const out = apply(TARJA, { op: "bind-variable", element: "cargo", id: "funcao_atual" });
    expect(out).toBe(
      edited(
        TARJA,
        ['data-track-index="2">Reitora', 'data-track-index="2" data-var-text="funcao_atual">Reitora'],
        ['"default":"Reitora"}]', '"default":"Reitora"},{"id":"funcao_atual","type":"string","label":"Funcao atual","default":"Reitora"}]'],
      ),
    );
    const m = readSequence(out);
    expect(m.variables.at(-1)).toEqual({ id: "funcao_atual", type: "string", label: "Funcao atual", default: "Reitora" });
    // Undo: back to static text, the unused declaration goes away.
    const back = apply(out, { op: "unbind-variable", element: "cargo" });
    expect(back).toBe(TARJA);
  });

  it("without declarations: the attribute is created on the root; a label is kept; an element without id gets one written", () => {
    const html = CAIXA.replace('<div id="box"></div>', '<div id="box"></div><p class="t" data-start="0">Olá "mundo" d\'água</p>');
    const tt6 = readSequence(html).elements.find((e) => e.tag === "p")!;
    const out = apply(html, { op: "bind-variable", element: tt6.id, id: "titulo", label: "Título" });
    const m = readSequence(out);
    expect(m.variables).toEqual([{ id: "titulo", type: "string", label: "Título", default: 'Olá "mundo" d\'água' }]);
    const bound = m.elements.find((e) => e.variable === "titulo")!;
    expect(bound).toMatchObject({ id: tt6.id, text: 'Olá "mundo" d\'água' });
    expect(out).toContain(`data-composition-variables='[{"id":"titulo","type":"string","label":"Título","default":"Olá \\"mundo\\" d&#39;água"}]'`);
    // Removing it brings the original back.
    const back = apply(out, { op: "unbind-variable", element: tt6.id });
    expect(back).toBe(html.replace('<p class="t" data-start="0">', `<p class="t" data-start="0" data-hf-id="${tt6.id}">`));
  });

  it("texts the AI bound already show as variables; unbinding writes the default as the static text", () => {
    const html = TARJA.replace('data-track-index="2">Reitora', 'data-track-index="2" data-var-text="cargo">Cargo aqui');
    expect(el(readSequence(html), "cargo").variable).toBe("cargo");
    const back = apply(html, { op: "unbind-variable", element: "cargo" });
    // The default ("Reitora") is what it showed; the declaration is gone (nothing else uses it).
    expect(el(readSequence(back), "cargo")).toMatchObject({ text: "Reitora" });
    expect(el(readSequence(back), "cargo").variable).toBeUndefined();
    expect(readSequence(back).variables.map((v) => v.id)).toEqual(["nome"]);
  });

  it("a declaration still used elsewhere (CSS var) is kept; invalid names and non-text variables are refused", () => {
    const html = TARJA.replace('data-track-index="2">Reitora', 'data-track-index="2" data-var-text="cargo">Reitora').replace("color: #fc831e; }", "color: #fc831e; --x: var(--cargo); }");
    expect(readSequence(apply(html, { op: "unbind-variable", element: "cargo" })).variables.map((v) => v.id)).toEqual(["nome", "cargo"]);
    rejects(TARJA, { op: "bind-variable", element: "nome", id: "1abc" }, /invalid variable name/);
    rejects(TARJA, { op: "bind-variable", element: "nome", id: "a b" }, /invalid variable name/);
    rejects(TARJA, { op: "unbind-variable", element: "nome" }, /is not a variable/);
    const num = TARJA.replace('"label":"Cargo","default":"Reitora"}', '"label":"Cargo","default":"Reitora"},{"id":"n","type":"number","label":"N","default":2}');
    rejects(num, { op: "bind-variable", element: "nome", id: "n" }, /is not text/);
  });
});


describe("sequence: server", () => {
  let srv: RunningServer;
  let dir: string;
  const api = (p: string, body?: unknown, method = "POST") =>
    fetch(srv.url + p, body === undefined ? undefined : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  beforeAll(async () => {
    dir = await freshDir("hf-edit-server");
    await mkdir(path.join(dir, "animacoes", "tarja"), { recursive: true });
    await writeFile(path.join(dir, "animacoes", "tarja", "index.html"), TARJA);
    await writeFile(path.join(dir, "Teste.chris"), JSON.stringify(parseProject({ assets: [{ id: "tarja", type: "hyperframes", path: "animacoes/tarja/index.html" }] })));
    srv = await startServer({ projectFile: path.join(dir, "Teste.chris"), port: 0, log: false });
  });
  afterAll(async () => srv?.close());

  it("reads the model, applies an edit with the hash, refuses a stale hash, undoes", async () => {
    const file = path.join(dir, "animacoes", "tarja", "index.html");
    const r0 = await (await api("/api/sequence/tarja")).json();
    expect(r0.file).toBe("animacoes/tarja/index.html");
    expect(r0.model.composition.id).toBe("tarja");
    const r1 = await api("/api/sequence/tarja/op", { hash: r0.hash, op: { op: "track", element: "nome", track: 4 } });
    expect(r1.status).toBe(200);
    const j1 = await r1.json();
    expect(j1.before).toBe(TARJA);
    expect(j1.after).toBe(await readFile(file, "utf8"));
    expect(j1.after).toContain('data-track-index="4"');
    expect(j1.hash).not.toBe(r0.hash);
    expect(j1.model.elements.find((e: { id: string }) => e.id === "nome").track).toBe(4);
    // The old hash: refused, nothing written, the current version comes back.
    const stale = await api("/api/sequence/tarja/op", { hash: r0.hash, op: { op: "track", element: "nome", track: 6 } });
    expect(stale.status).toBe(409);
    expect((await stale.json()).hash).toBe(j1.hash);
    expect(await readFile(file, "utf8")).toBe(j1.after);
    // A read-only target: 422 with the message.
    const ro = await api("/api/sequence/tarja/op", { hash: j1.hash, op: { op: "props", element: "nome", time: 1, values: { opacity: 0.5 } } });
    expect(ro.status).toBe(422);
    expect((await ro.json()).error).toMatch(/read only/);
    // Undo: writes "before" while the file is still "after".
    const undo = await api("/api/sequence/tarja", { hash: j1.hash, text: j1.before }, "PUT");
    expect(undo.status).toBe(200);
    expect(await readFile(file, "utf8")).toBe(TARJA);
    // Outside the animation's folder: refused.
    expect((await api("/api/sequence/tarja?file=../../Teste.chris")).status).toBe(400);
    expect((await api("/api/sequence/nada")).status).toBe(404);
  });
});

describe("sequence: the edit renders as expected (HyperFrames CLI)", () => {
  it("a keyframe added to the box moves it in the rendered frame; the rest of the frame is the same", async () => {
    const dir = await freshDir("hf-edit-render");
    const before = path.join(dir, "antes");
    const after = path.join(dir, "depois");
    const out = apply(CAIXA, { op: "keyframe", element: "box", time: 1, values: { x: 500 } });
    for (const [d, html] of [
      [before, CAIXA],
      [after, out],
    ]) {
      await mkdir(d, { recursive: true });
      await copyFile(require.resolve("gsap/dist/gsap.min.js"), path.join(d, "gsap.min.js"));
      await writeFile(path.join(d, "index.html"), html);
    }
    expect(parseComposition(out).duration).toBe(2);
    // At 1 s the box (300 px wide, at left 100) rests at x 0 before, and at x 500 after.
    const range = { start: 1, end: 1.2 };
    await renderHyperframes(path.join(before, "index.html"), path.join(dir, "antes.webm"), { fps: 10, range });
    await renderHyperframes(path.join(after, "index.html"), path.join(dir, "depois.webm"), { fps: 10, range });
    const red = [255, 0, 0];
    expect(near(await pixelAt(path.join(dir, "antes.webm"), 0, 250, 450), red)).toBe(true);
    expect(near(await pixelAt(path.join(dir, "antes.webm"), 0, 750, 450), red)).toBe(false);
    expect(near(await pixelAt(path.join(dir, "depois.webm"), 0, 750, 450), red)).toBe(true);
    expect(near(await pixelAt(path.join(dir, "depois.webm"), 0, 250, 450), red)).toBe(false);
  });
});

describe("sequence: crop inside the animation renders (HyperFrames CLI)", () => {
  it("a fixed left edge and an animated top edge cut the box in the rendered frame", async () => {
    const dir = await freshDir("hf-edit-crop");
    let html = apply(CAIXA, { op: "props", element: "box", time: 0, values: { "--crop-left": 50 } });
    html = apply(html, { op: "keyframe", element: "box", time: 0.5, values: { "--crop-top": 0 } });
    html = apply(html, { op: "props", element: "box", time: 1.5, values: { "--crop-top": 60 } });
    await copyFile(require.resolve("gsap/dist/gsap.min.js"), path.join(dir, "gsap.min.js"));
    await writeFile(path.join(dir, "index.html"), html);
    const out = path.join(dir, "crop.webm");
    await renderHyperframes(path.join(dir, "index.html"), out, { fps: 10, range: { start: 1, end: 1.2 } });
    // At 1 s the box is at x 100–400, y 300–600: its left half is cut (from x 250) and the top 30 % (to y 390).
    const red = [255, 0, 0];
    expect(near(await pixelAt(out, 0, 320, 500), red)).toBe(true);
    expect(near(await pixelAt(out, 0, 320, 420), red)).toBe(true);
    expect(near(await pixelAt(out, 0, 200, 500), red)).toBe(false);
    expect(near(await pixelAt(out, 0, 320, 340), red)).toBe(false);
  });
});

describe("animation variables per clip (pure)", () => {
  const decls = declaredVariables(TARJA);

  it("reads the declarations from the root (or <html>), with entities and a > inside the JSON", () => {
    expect(decls).toEqual([
      { id: "nome", type: "string", label: "Nome", default: "Ana Souza" },
      { id: "cargo", type: "string", label: "Cargo", default: "Reitora" },
    ]);
    const onHtml = `<!doctype html><html data-composition-variables="[{&quot;id&quot;:&quot;n&quot;,&quot;type&quot;:&quot;number&quot;,&quot;default&quot;:2,&quot;min&quot;:0}]"><body><!-- <div data-composition-id="x" data-composition-variables='[]'> --><div data-composition-id="m" data-width="10" data-height="10"></div></body></html>`;
    expect(declaredVariables(onHtml)).toEqual([{ id: "n", type: "number", default: 2, min: 0 }]);
    expect(declaredVariables(`<div data-composition-id="m" data-width="1" data-height="1" data-composition-variables='[{"id":"t","type":"enum","default":"a","options":[{"value":"a","label":"A > B"},{"value":"b"}]}]'></div>`)).toEqual([
      { id: "t", type: "enum", default: "a", options: [{ value: "a", label: "A > B" }, { value: "b", label: undefined }] },
    ]);
    expect(declaredVariables(CAIXA)).toEqual([]);
    expect(parseDeclarations("not json")).toEqual([]);
  });

  it("custom values: only declared ids, of their type, different from the default; stable key", () => {
    expect(customValues(undefined, decls)).toBeUndefined();
    expect(customValues({ nome: "Ana Souza" }, decls)).toBeUndefined();
    expect(customValues({ nome: "João", outro: "x" }, decls)).toEqual({ nome: "João" });
    expect(customValues({ nome: "João", outro: "x" })).toEqual({ nome: "João", outro: "x" });
    expect(coerceValue({ type: "number" }, "2,5")).toBe(2.5);
    expect(coerceValue({ type: "boolean" }, "x")).toBeNull();
    expect(coerceValue({ type: "enum", options: [{ value: "a" }] }, "b")).toBeNull();
    expect(valuesKey({ a: "1", b: 2 })).toBe(valuesKey(JSON.parse('{"b":2,"a":"1"}')));
    expect(valuesKey({ a: "1" })).not.toBe(valuesKey({ a: "2" }));
  });

  it("clip values in the project: setClipVariable, schema check", () => {
    const p = parseProject({
      assets: [{ id: "t", type: "hyperframes", path: "a/index.html" }, { id: "v", type: "video", path: "v.mp4" }],
      tracks: [{ id: "v1" }],
      clips: [{ id: "c", asset: "t", track: "v1", start: 0, out: 2 }],
    });
    const a = setClipVariable(p, "c", "nome", "João");
    expect(a.clips[0].variables).toEqual({ nome: "João" });
    expect(p.clips[0].variables).toBeUndefined();
    const b = setClipVariable(setClipVariable(a, "c", "n", 3), "c", "nome", undefined);
    expect(b.clips[0].variables).toEqual({ n: 3 });
    expect(setClipVariable(b, "c", "n", undefined).clips[0]).not.toHaveProperty("variables");
    expect(parseProject(JSON.parse(JSON.stringify(b))).clips[0].variables).toEqual({ n: 3 });
    const bad = (clip: object) => () => parseProject({ ...JSON.parse(JSON.stringify(p)), clips: [{ ...p.clips[0], ...clip }] });
    expect(bad({ variables: { "1x": "a" } })).toThrow();
    expect(bad({ variables: { a: { b: 1 } } })).toThrow();
    expect(bad({ asset: "v", variables: { a: "x" } })).toThrow(/only animation clips/);
  });

  it("the live page can change its values without a reload", () => {
    const out = injectLive(TARJA, { runtimeUrl: "/r.js", variables: { nome: "João" } });
    expect(out).toContain("window.__chrisSetVariables=");
    expect(out).toContain('window.__hfVariables={"nome":"João"}');
  });
});

describe("sequence: structure (delete, duplicate, split, hide, mute, layer order)", () => {
  it("delete removes the element's markup and its tweens, nothing else", () => {
    const out = apply(TARJA, { op: "delete", element: "barra" });
    expect(out).not.toContain(`id="barra"`);
    expect(out).not.toContain(`tl.from("#barra"`);
    expect(out).toContain(`tl.from("#nome"`);
    const m = readSequence(out);
    expect(m.elements.find((e) => e.id === "barra")).toBeUndefined();
    expect(el(m, "nome").tweens.length).toBe(el(readSequence(TARJA), "nome").tweens.length);
    rejects(TARJA, { op: "delete", element: "root" }, new RegExp(t("hfEdit.deleteRoot").slice(0, 12).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });

  it("delete leaves code it cannot read (a loop over several targets) as it is", () => {
    const out = apply(TARJA, { op: "delete", element: "nome" });
    expect(out).not.toContain(`id="nome"`);
    expect(out).not.toContain(`tl.from("#nome"`);
    expect(out).toContain(`["#nome", "#cargo"].forEach`);
  });

  it("duplicate copies the element with a free id and its tweens retargeted", () => {
    const out = apply(TARJA, { op: "duplicate", element: "barra" });
    expect(out).toContain(`id="barra-2"`);
    expect(out).toContain(`tl.from("#barra-2"`);
    const m = readSequence(out);
    expect(el(m, "barra-2")).toMatchObject({ timed: true, start: 0, duration: 5 });
    expect(el(m, "barra-2").tweens).toHaveLength(1);
    const again = readSequence(apply(out, { op: "duplicate", element: "barra" }));
    expect(el(again, "barra-3")).toBeDefined();
  });

  it("split cuts at the time: the original ends there, the copy starts there", () => {
    const m = readSequence(apply(TARJA, { op: "split", element: "barra", time: 2 }));
    expect(el(m, "barra")).toMatchObject({ start: 0, duration: 2 });
    expect(el(m, "barra-2")).toMatchObject({ start: 2, duration: 3 });
    rejects(TARJA, { op: "split", element: "barra", time: 6 }, /./);
  });

  it("hide adds a marker and display none; showing again restores the exact HTML", () => {
    const hidden = apply(TARJA, { op: "hide", element: "nome", hidden: true });
    expect(hidden).toContain("data-chriscut-hidden");
    expect(hidden).toMatch(/id="nome"[^>]*display: none !important/);
    expect(el(readSequence(hidden), "nome").hidden).toBe(true);
    expect(apply(hidden, { op: "hide", element: "nome", hidden: false })).toBe(TARJA);
  });

  it("mute adds the muted attribute (silent in the mix) and unmute takes it away", () => {
    const muted = apply(TARJA, { op: "mute", element: "whoosh", muted: true });
    expect(muted).toMatch(/<audio id="whoosh"[^>]*\smuted/);
    expect(el(readSequence(muted), "whoosh").muted).toBe(true);
    expect(apply(muted, { op: "mute", element: "whoosh", muted: false })).toBe(TARJA);
  });

  it("layer order renumbers the lanes and the paint order (z-index), audio left out of z", () => {
    const out = apply(TARJA, { op: "layer-order", order: [0, 3, 2, 1] });
    const m = readSequence(out);
    expect(el(m, "barra").track).toBe(3);
    expect(el(m, "nome").track).toBe(0);
    expect(out).toMatch(/id="barra"[^>]*z-index: 4/);
    expect(out).toMatch(/id="nome"[^>]*z-index: 1/);
    expect(out).not.toMatch(/id="whoosh"[^>]*z-index/);
    rejects(TARJA, { op: "layer-order", order: [0, 1] }, /./);
  });
});

describe("the chriscut-hyperframes skill's example", () => {
  it("is fully editable: one named layer per piece, every tween editable, texts as variables", async () => {
    const skill = await readFile(path.resolve(import.meta.dirname, "..", "assets", "agent-skills", "chriscut-hyperframes", "SKILL.md"), "utf8");
    const at = skill.indexOf("### A complete example");
    expect(at).toBeGreaterThan(0);
    const html = /```html\n([\s\S]*?)```/.exec(skill.slice(at))![1];
    const m = readSequence(html);
    expect(m.warnings).toEqual([]);
    const pieces = m.elements.filter((e) => e.timed && e.id !== "root");
    expect(pieces.map((e) => e.label)).toEqual(["Bar", "Name", "Role", "Logo", "Whoosh"]);
    expect(new Set(pieces.map((e) => e.track)).size).toBe(pieces.length);
    expect(pieces.every((e) => !e.readOnly)).toBe(true);
    const tweens = pieces.flatMap((e) => e.tweens);
    expect(tweens.length).toBe(8);
    expect(tweens.every((tw) => tw.editable)).toBe(true);
    expect(el(m, "name").variable).toBe("name");
    expect(el(m, "role").variable).toBe("role");
    // The structure actions work on it.
    expect(readSequence(apply(html, { op: "duplicate", element: "logo" })).elements.some((e) => e.id === "logo-2")).toBe(true);
    expect(apply(html, { op: "delete", element: "logo" })).not.toContain('"#logo"');
  });
});

describe("sequence: tweens with repeat / yoyo", () => {
  const LOOPED = TARJA.replace(
    `tl.from("#nome", { y: 40, duration: 0.5, ease: "power2.out" }, 0.3);`,
    `tl.to("#nome", { y: -100, duration: 1, repeat: 3, yoyo: true, repeatDelay: 0.2, ease: "sine.inOut" }, 0.3);`,
  ).replace(
    `["#nome", "#cargo"].forEach((sel, i) => tl.to(sel, { opacity: 0, duration: 0.3 }, 4.4 + i * 0.1));`,
    `tl.to("#nome", { opacity: 0, duration: 0.3 }, 4.4);\n      tl.to("#cargo", { opacity: 0, duration: 0.3 }, 4.5);`,
  );
  const KEEP = /repeat: 3, yoyo: true, repeatDelay: 0\.2/;

  it("is editable when repeat, yoyo and repeatDelay are literals; the model says how it repeats", () => {
    expect(LOOPED).not.toBe(TARJA);
    const tw = el(readSequence(LOOPED), "nome").tweens[0];
    expect(tw.editable).toBe(true);
    expect(tw.repeat).toEqual({ count: 3, yoyo: true, delay: 0.2 });
    expect(tw).toMatchObject({ start: 0.3, duration: 1 });
  });

  it("every edit keeps the repetition as written", () => {
    const outs = [
      apply(LOOPED, { op: "props", element: "nome", time: 1.3, values: { y: -150 } }),
      apply(LOOPED, { op: "move-keyframe", element: "nome", from: 1.3, to: 1.5 }),
      apply(LOOPED, { op: "keyframe", element: "nome", time: 0.8, values: { y: -50 } }),
      apply(LOOPED, { op: "timing", element: "nome", start: 1 }),
      apply(LOOPED, { op: "duplicate", element: "nome" }),
    ];
    for (const out of outs) {
      expect(out).not.toBe(LOOPED);
      expect(out).toMatch(KEEP);
      expect(readSequence(out).elements.find((e) => e.id === "nome")!.tweens[0].repeat).toEqual({ count: 3, yoyo: true, delay: 0.2 });
    }
    // Moving the element carries its tween (no longer blocked).
    expect(el(readSequence(outs[3]), "nome").tweens[0].start).toBeCloseTo(1, 5);
    expect(outs[4].match(KEEP)!.length).toBe(1);
    expect(outs[4].split("repeat: 3").length - 1).toBe(2);
  });

  it("a computed repeat stays locked", () => {
    const tw = el(readSequence(LOOPED.replace("repeat: 3", "repeat: n")), "nome").tweens[0];
    expect(tw.editable).toBe(false);
  });
});
