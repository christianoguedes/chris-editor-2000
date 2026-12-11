/**
 * Fails when the project file schema (.chris) changed without a new format
 * version (`DOC_VERSION` in src/schema/doc-version.ts).
 *
 *   npx tsx scripts/check-doc-version.ts [--base <git ref>]
 *
 * Checks:
 * 1. The schema's fingerprint (without descriptions) is the one recorded for
 *    DOC_VERSION in schema/doc-versions.json, and DOC_VERSION is its last entry.
 * 2. schema/project.schema.json is up to date.
 * 3. With --base (the last released tag; CI and the release pipeline pass it):
 *    the versions recorded there are unchanged (the history only grows); if
 *    the schema changed since then, DOC_VERSION is greater than it was; and
 *    at most ONE version was added since: until it is released, further
 *    schema changes go into that same version (update its fingerprint).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { compareDocVersions, DOC_VERSION, MIN_DOC_VERSION, schemaFingerprintInput } from "../src/schema/doc-version.js";
import { projectJsonSchema } from "../src/schema/project.js";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const HISTORY = "schema/doc-versions.json";
const errors: string[] = [];

const schema = projectJsonSchema();
const fingerprint = createHash("sha256").update(schemaFingerprintInput(schema)).digest("hex");

const history = JSON.parse(readFileSync(path.join(root, HISTORY), "utf8")) as Record<string, string>;
const versions = Object.keys(history);
if (versions.at(-1) !== DOC_VERSION) errors.push(`${HISTORY} must end with DOC_VERSION ${DOC_VERSION} (it ends with ${versions.at(-1)}).`);
if (versions.some((v, i) => i > 0 && compareDocVersions(versions[i - 1], v) >= 0)) errors.push(`${HISTORY}: versions must be in increasing order.`);
if (compareDocVersions(MIN_DOC_VERSION, DOC_VERSION) > 0) errors.push(`MIN_DOC_VERSION ${MIN_DOC_VERSION} is greater than DOC_VERSION ${DOC_VERSION}.`);
if (history[DOC_VERSION] !== fingerprint) {
  errors.push(
    `The .chris schema changed (fingerprint ${fingerprint}). If DOC_VERSION ${DOC_VERSION} is not released yet, put that fingerprint on its entry in ${HISTORY}. ` +
      `If it is, bump DOC_VERSION in src/schema/doc-version.ts (last number when it only adds; a breaking change also needs a translator in DOC_MIGRATIONS), ` +
      `add "<version>": "${fingerprint}" to ${HISTORY} and a line to "Format version" in docs/PROJECT-FORMAT.md.`,
  );
}

const committed = readFileSync(path.join(root, "schema/project.schema.json"), "utf8");
if (committed !== JSON.stringify(schema, null, 2) + "\n") errors.push("schema/project.schema.json is out of date: run `npm run dev -- schema --out schema/project.schema.json`.");

const baseAt = process.argv.indexOf("--base");
const base = baseAt > 0 ? process.argv[baseAt + 1] : "";
if (base) {
  let old: Record<string, string> | null = null;
  try {
    old = JSON.parse(execFileSync("git", ["show", `${base}:${HISTORY}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    console.log(`${base} has no ${HISTORY} (released before format versions): nothing to compare.`);
  }
  if (old) {
    for (const [v, fp] of Object.entries(old)) {
      if (history[v] !== fp) errors.push(`Version ${v} was released with another schema (${base}): a released version never changes. Make a new version instead.`);
    }
    const oldLatest = Object.keys(old).at(-1)!;
    if (old[oldLatest] !== fingerprint && compareDocVersions(DOC_VERSION, oldLatest) <= 0) {
      errors.push(`The .chris schema changed since ${base} but DOC_VERSION is still ${DOC_VERSION} (released: ${oldLatest}).`);
    }
    const added = versions.filter((v) => !(v in old!));
    if (added.length > 1) {
      errors.push(
        `Format versions ${added.join(", ")} were all added since the last release (${base}, format ${oldLatest}). ` +
          `${added[0]} was never released: keep DOC_VERSION at ${added[0]}, put the new changes in it (update its fingerprint in ${HISTORY}) and merge their lines in docs/PROJECT-FORMAT.md.`,
      );
    }
    if (!errors.length) console.log(`Since ${base}: format ${oldLatest} → ${DOC_VERSION}${added.length ? " (not released yet)" : ""}.`);
  }
}

if (errors.length) {
  for (const e of errors) console.error(process.env.GITHUB_ACTIONS ? `::error::${e}` : `error: ${e}`);
  process.exit(1);
}
console.log(`Project format ${DOC_VERSION} (schema ${fingerprint.slice(0, 12)}…): ok.`);
