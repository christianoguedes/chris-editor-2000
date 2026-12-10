import { extract } from "./lib.mts";
for (const f of process.argv.slice(2)) {
  const { cands } = extract(f);
  console.log(`## ${f} (${cands.length})`);
  for (const c of cands) console.log(`${c.id}|${c.line}|${c.pt.replace(/\n/g, "\\n")}`);
}
