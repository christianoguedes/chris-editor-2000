/**
 * HDR → SDR. Phones (iPhone, Samsung) record HDR video (HLG or PQ, BT.2020).
 * Browsers and the H.264 output are SDR BT.709, so HDR sources look washed
 * out unless they are tone mapped. The proxy and the render use the same
 * filter chain, so the preview and the final video match.
 */

export type Transfer = "smpte2084" | "arib-std-b67";

export function isHdrTransfer(t: string | undefined): t is Transfer {
  return t === "smpte2084" || t === "arib-std-b67";
}

/**
 * Tags frames as SDR BT.709 (limited range) inside the filter graph. Since
 * ffmpeg 8/9 the frame's color properties win over the -color_trc /
 * -color_primaries output options, so the tags have to be set here.
 */
export const BT709_TAGS = "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv";

/**
 * Untagged video is shown as BT.709 by browsers (the preview). ffmpeg 8/9
 * negotiates color spaces in the graph and would treat it as BT.601 and
 * convert, shifting colors away from the preview; tagging it first avoids that.
 */
export function untaggedAsBt709(colorSpace: string | undefined): string {
  return !colorSpace || colorSpace === "unknown" ? `${BT709_TAGS},` : "";
}

/** Changes whenever the tone mapping below does, so HDR proxies made with an older one are redone. */
export const TONE_MAP_VERSION = "tm2";

/**
 * ffmpeg filters (comma separated) that tone map an HDR source to SDR BT.709 (limited range).
 * Mobius keeps the mid-tones and colors of the SDR range almost untouched (diffuse white
 * stays white) and only rolls off the highlights above it; hable compressed everything
 * and left phone footage dull and pale (~20% darker, ~25% less saturated).
 */
export function toneMapFilters(transfer: Transfer): string {
  return [
    `zscale=tin=${transfer}:min=bt2020nc:pin=bt2020:rin=tv:t=linear:npl=100`,
    "format=gbrpf32le",
    "zscale=p=bt709",
    "tonemap=tonemap=mobius:param=0.5:desat=0",
    "zscale=t=bt709:m=bt709:r=tv",
    "format=yuv420p",
  ].join(",");
}
