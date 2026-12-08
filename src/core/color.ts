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

/** ffmpeg filters (comma separated) that tone map an HDR source to SDR BT.709 (limited range). */
export function toneMapFilters(transfer: Transfer): string {
  return [
    `zscale=tin=${transfer}:min=bt2020nc:pin=bt2020:rin=tv:t=linear:npl=100`,
    "format=gbrpf32le",
    "zscale=p=bt709",
    "tonemap=tonemap=hable:desat=0",
    "zscale=t=bt709:m=bt709:r=tv",
    "format=yuv420p",
  ].join(",");
}
