/**
 * A minimal .zip reader (no dependencies), enough for exported projects:
 * stored and deflated entries, ZIP64, UTF-8 names. Reads the central
 * directory, then streams each entry to disk. Entries that would land outside
 * the destination ("../", absolute paths) are refused.
 */
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";

export interface ZipEntry {
  name: string;
  method: number;
  csize: number;
  usize: number;
  offset: number;
  dir: boolean;
}

/** Lists the entries of a .zip file. */
export async function readZipEntries(file: string): Promise<ZipEntry[]> {
  const fh = await open(file, "r");
  try {
    const size = (await fh.stat()).size;
    const tailLen = Math.min(size, 65_557);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("o arquivo não é um .zip válido");
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdStart = tail.readUInt32LE(eocd + 16);
    // ZIP64 end of central directory (locator just before the EOCD).
    if (eocd >= 20 && tail.readUInt32LE(eocd - 20) === 0x07064b50) {
      const at = Number(tail.readBigUInt64LE(eocd - 20 + 8));
      const z = Buffer.alloc(56);
      await fh.read(z, 0, 56, at);
      if (z.readUInt32LE(0) === 0x06064b50) {
        count = Number(z.readBigUInt64LE(32));
        cdSize = Number(z.readBigUInt64LE(40));
        cdStart = Number(z.readBigUInt64LE(48));
      }
    }
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdStart);
    const out: ZipEntry[] = [];
    let p = 0;
    for (let n = 0; n < count; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error("diretório do .zip corrompido");
      const method = cd.readUInt16LE(p + 10);
      let csize = cd.readUInt32LE(p + 20);
      let usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      let offset = cd.readUInt32LE(p + 42);
      const name = cd.subarray(p + 46, p + 46 + nameLen).toString("utf8");
      // ZIP64 extra field: the values that are 0xffffffff, in order.
      let e = p + 46 + nameLen;
      const end = e + extraLen;
      while (e + 4 <= end) {
        const id = cd.readUInt16LE(e);
        const len = cd.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          if (usize === 0xffffffff) (usize = Number(cd.readBigUInt64LE(q)), (q += 8));
          if (csize === 0xffffffff) (csize = Number(cd.readBigUInt64LE(q)), (q += 8));
          if (offset === 0xffffffff) offset = Number(cd.readBigUInt64LE(q));
        }
        e += 4 + len;
      }
      out.push({ name, method, csize, usize, offset, dir: name.endsWith("/") });
      p = end + commentLen;
    }
    return out;
  } finally {
    await fh.close();
  }
}

/** The safe relative path of an entry inside the destination, or null to refuse it. */
function safeRel(name: string): string | null {
  const parts = name.replace(/\\/g, "/").split("/").filter((s) => s && s !== ".");
  if (!parts.length || parts.some((s) => s === "..") || /^[a-zA-Z]:/.test(parts[0]) || name.startsWith("/")) return null;
  return parts.join("/");
}

/**
 * Extracts `file` into `dest`. With `stripTop`, a single top folder shared by
 * every entry (how the editor's own .zip is made) is left out.
 */
export async function extractZip(
  file: string,
  dest: string,
  o: { stripTop?: boolean; signal?: AbortSignal; onProgress?: (bytes: number, total: number) => void } = {},
): Promise<{ files: number; bytes: number }> {
  const entries = await readZipEntries(file);
  const rels = entries.map((e) => ({ e, rel: safeRel(e.name) }));
  if (rels.some((r) => r.rel === null)) throw new Error("o .zip tem caminhos inválidos (fora da pasta)");
  let strip = "";
  if (o.stripTop) {
    const tops = new Set(rels.map((r) => r.rel!.split("/")[0]));
    const onlyDirs = rels.every((r) => r.rel!.includes("/") || r.e.dir);
    if (tops.size === 1 && onlyDirs) strip = `${[...tops][0]}/`;
  }
  const total = entries.reduce((n, e) => n + (e.dir ? 0 : e.usize), 0);
  let done = 0;
  let files = 0;
  await mkdir(dest, { recursive: true });
  const fileSize = (await stat(file)).size;
  for (const { e, rel } of rels) {
    o.signal?.throwIfAborted();
    let r = rel!;
    if (strip) {
      if (r === strip.slice(0, -1)) continue;
      r = r.slice(strip.length);
    }
    const out = path.join(dest, ...r.split("/"));
    if (e.dir) {
      await mkdir(out, { recursive: true });
      continue;
    }
    if (e.method !== 0 && e.method !== 8) throw new Error(`o .zip usa uma compressão que o app não lê (${r})`);
    await mkdir(path.dirname(out), { recursive: true });
    const head = Buffer.alloc(30);
    const fh = await open(file, "r");
    try {
      await fh.read(head, 0, 30, e.offset);
    } finally {
      await fh.close();
    }
    if (head.readUInt32LE(0) !== 0x04034b50) throw new Error("entrada do .zip corrompida");
    const start = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
    if (start + e.csize > fileSize) throw new Error("o .zip está incompleto");
    const steps: (Readable | Transform | NodeJS.WritableStream)[] = [];
    steps.push(e.csize ? createReadStream(file, { start, end: start + e.csize - 1, highWaterMark: 1 << 20 }) : Readable.from([]));
    if (e.method === 8) steps.push(zlib.createInflateRaw());
    steps.push(
      new Transform({
        transform(chunk: Buffer, _enc, cb) {
          done += chunk.length;
          o.onProgress?.(done, total);
          cb(null, chunk);
        },
      }),
    );
    steps.push(createWriteStream(out));
    await pipeline(steps as never, { signal: o.signal });
    files++;
  }
  return { files, bytes: total };
}
