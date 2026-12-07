/**
 * Loads the project's fonts/ folder (served by the server) into the page so
 * the preview uses the same fonts as the render. The family name is read from
 * the font's own `name` table, exactly like libass/fontconfig do.
 */
const loaded = new Set<string>();

function readFamily(buf: ArrayBuffer): string | null {
  const dv = new DataView(buf);
  const numTables = dv.getUint16(4);
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(dv.getUint8(rec), dv.getUint8(rec + 1), dv.getUint8(rec + 2), dv.getUint8(rec + 3));
    if (tag !== "name") continue;
    const off = dv.getUint32(rec + 8);
    const count = dv.getUint16(off + 2);
    const strings = off + dv.getUint16(off + 4);
    let fallback: string | null = null;
    for (let j = 0; j < count; j++) {
      const r = off + 6 + j * 12;
      const platform = dv.getUint16(r);
      const nameId = dv.getUint16(r + 6);
      const len = dv.getUint16(r + 8);
      const start = strings + dv.getUint16(r + 10);
      if (nameId !== 1) continue;
      if (platform === 3 || platform === 0) {
        let s = "";
        for (let k = 0; k < len; k += 2) s += String.fromCharCode(dv.getUint16(start + k));
        return s;
      }
      if (platform === 1 && !fallback) {
        fallback = "";
        for (let k = 0; k < len; k++) fallback += String.fromCharCode(dv.getUint8(start + k));
      }
    }
    return fallback;
  }
  return null;
}

export async function loadProjectFonts(urls: string[]): Promise<void> {
  await Promise.all(
    urls
      .filter((u) => !loaded.has(u))
      .map(async (url) => {
        loaded.add(url);
        try {
          const buf = await (await fetch(url)).arrayBuffer();
          const family = readFamily(buf);
          if (!family) return;
          const face = new FontFace(family, buf);
          await face.load();
          document.fonts.add(face);
        } catch (e) {
          console.warn("font failed", url, e);
        }
      }),
  );
}
