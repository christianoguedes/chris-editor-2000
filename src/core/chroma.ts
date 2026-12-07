/**
 * Chroma key math, mirroring ffmpeg's `chromakey` filter (libavfilter/vf_chromakey.c)
 * so the preview shader removes exactly what the render removes. No Node imports.
 *
 * ffmpeg, per pixel:
 *   key (u,v)  = full-range BT.601 chroma of the key color (0..255)
 *   for the 3x3 neighbourhood in the chroma plane (yuv420: 2 luma px apart):
 *     diff += sqrt(((u-keyU)^2 + (v-keyV)^2) / (255^2 * 2))
 *   diff /= 9
 *   alpha = blend > 0.0001 ? clamp((diff - similarity) / blend, 0, 1) : (diff > similarity ? 1 : 0)
 *
 * The pixel (u,v) are the source's own YUV samples (normally limited-range
 * BT.709 for phone/camera footage). The browser hands the shader RGB, so the
 * shader converts back with limited-range BT.709 (see CHROMA_GLSL).
 */

/** "#RRGGBB" → key chroma [u, v] in 0..255, exactly like ffmpeg's RGB_TO_U/RGB_TO_V. */
export function keyColorUV(hex: string): [number, number] {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const FIX = (x: number) => Math.round(x * (1 << 10));
  const u = ((-FIX(0.16874) * r - FIX(0.33126) * g + FIX(0.5) * b + (1 << 9) - 1) >> 10) + 128;
  const v = ((FIX(0.5) * r - FIX(0.41869) * g - FIX(0.08131) * b + (1 << 9) - 1) >> 10) + 128;
  return [u, v];
}

/** GLSL snippet: alpha of the chroma key at `uv` (needs `sampler2D` and the uniforms below). */
export const CHROMA_GLSL = /* glsl */ `
uniform vec2 u_keyUV;        // key chroma, 0..255
uniform float u_similarity;
uniform float u_blend;
uniform vec2 u_keyStep;      // distance between chroma samples, in texture coords

vec2 rgbToUV709(vec3 c) {
  // limited-range BT.709, output 0..255 (what the decoder fed the browser)
  float u = 128.0 + 224.0 * (-0.114572 * c.r - 0.385428 * c.g + 0.5 * c.b);
  float v = 128.0 + 224.0 * (0.5 * c.r - 0.454153 * c.g - 0.045847 * c.b);
  return vec2(u, v);
}

float chromaAlpha(sampler2D tex, vec2 uv) {
  float diff = 0.0;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      vec2 d = rgbToUV709(texture(tex, uv + vec2(float(dx), float(dy)) * u_keyStep).rgb) - u_keyUV;
      diff += sqrt(dot(d, d) / (255.0 * 255.0 * 2.0));
    }
  }
  diff /= 9.0;
  if (u_blend > 0.0001) return clamp((diff - u_similarity) / u_blend, 0.0, 1.0);
  return diff > u_similarity ? 1.0 : 0.0;
}
`;
