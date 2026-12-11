/**
 * Crop of an element inside an animation (HyperFrames or Remotion), written in
 * its code: each edge is a CSS variable in percent of the element's box
 * (`--crop-left`, `--crop-top`, `--crop-right`, `--crop-bottom`) and the soft
 * edge is `--crop-feather` (CSS pixels, inward). A mask made of two gradients
 * (left/right and top/bottom, intersected) reads the variables, so GSAP or
 * interpolate() animate each edge as a plain number and the browser draws the
 * same thing in the preview and in the render.
 *
 * No Node modules: the web UI uses it.
 */

export const CROP_VARS = ["--crop-left", "--crop-top", "--crop-right", "--crop-bottom", "--crop-feather"] as const;
export type CropVar = (typeof CROP_VARS)[number];

export const isCropVar = (p: string): p is CropVar => (CROP_VARS as readonly string[]).includes(p);

/** Largest value of each variable (edges in percent, feather in px). */
export const CROP_MAX: Record<CropVar, number> = { "--crop-left": 100, "--crop-top": 100, "--crop-right": 100, "--crop-bottom": 100, "--crop-feather": 500 };

const v = (name: string) => `var(--crop-${name}, 0)`;
const ramp = (dir: string, a: string, b: string) =>
  `linear-gradient(${dir}, #0000 calc(${v(a)} * 1%), #000 calc(${v(a)} * 1% + ${v("feather")} * 1px), #000 calc(100% - ${v(b)} * 1% - ${v("feather")} * 1px), #0000 calc(100% - ${v(b)} * 1%))`;

/** The mask that reads the crop variables. */
export const CROP_MASK_IMAGE = `${ramp("to right", "left", "right")}, ${ramp("to bottom", "top", "bottom")}`;

/** Declarations that turn the crop on (the variables start at 0, so GSAP has a number to animate from). */
export const CROP_DECLARATIONS: [string, string][] = [
  ...CROP_VARS.map((p): [string, string] => [p, "0"]),
  ["mask-image", CROP_MASK_IMAGE],
  ["mask-composite", "intersect"],
  ["mask-repeat", "no-repeat"],
];

/** An inline style with the crop turned on (keeps what it had; values of crop variables already there stay). */
export function withCropStyle(style: string): string {
  const has = (name: string) => new RegExp(`(?:^|;)\\s*${name.replace(/-/g, "\\-")}\\s*:`).test(style);
  const add = CROP_DECLARATIONS.filter(([k]) => !has(k)).map(([k, val]) => `${k}: ${val}`);
  if (!add.length) return style;
  const base = style.trim().replace(/;\s*$/, "");
  return [base, ...add].filter(Boolean).join("; ") + ";";
}

/** Value of a crop variable written in an inline style, if any. */
export function cropVarIn(style: string, name: CropVar): number | undefined {
  const m = new RegExp(`(?:^|;)\\s*${name.replace(/-/g, "\\-")}\\s*:\\s*(-?[\\d.]+)`).exec(style);
  return m ? Number(m[1]) : undefined;
}
