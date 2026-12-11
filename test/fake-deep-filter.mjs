#!/usr/bin/env node
/**
 * A FAKE `deep-filter` (DeepFilterNet's command line) for the tests: same
 * arguments (`[-D] [-a <dB>] -o <dir> <file.wav>`), writes <dir>/<file.wav>
 * with every sample halved (−6 dB), so a test can tell the cleaned sound from
 * the original. Logs its arguments (JSON lines) to FAKE_DF_LOG.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
if (process.env.FAKE_DF_LOG) appendFileSync(process.env.FAKE_DF_LOG, JSON.stringify(args) + "\n");
if (args.includes("--version")) {
  console.log("deep_filter 0.5.6 (fake)");
  process.exit(0);
}
const out = args[args.indexOf("-o") + 1];
const input = args[args.length - 1];
const buf = Buffer.from(readFileSync(input));
// RIFF chunks: halve the 16-bit samples of the "data" chunk.
let i = 12;
while (i + 8 <= buf.length) {
  const id = buf.toString("ascii", i, i + 4);
  const size = buf.readUInt32LE(i + 4);
  if (id === "data") {
    const end = Math.min(buf.length, i + 8 + size);
    for (let j = i + 8; j + 1 < end; j += 2) buf.writeInt16LE(Math.trunc(buf.readInt16LE(j) / 2), j);
    break;
  }
  i += 8 + size + (size % 2);
}
writeFileSync(path.join(out, path.basename(input)), buf);
