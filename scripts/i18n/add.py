# usage: python3 add.py <area> <<< 'key|en|pt|es|zh' lines  (key is full)
import sys, json, os, re
area = sys.argv[1]
d = "src/i18n/messages"
f = f"{d}/{area}.ts"
cur = open(f).read() if os.path.exists(f) else 'import type { Msgs } from "./types.js";\n\nexport default {\n} satisfies Msgs;\n'
lines = []
for raw in sys.stdin.read().split("\n"):
    if not raw.strip(): continue
    k, en, pt, es, zh = [x.replace("\\n", "\n") for x in raw.split("|")]
    if f'"{k}":' in cur: raise SystemExit("dup " + k)
    lines.append(f'  {json.dumps(k, ensure_ascii=False)}: {{ en: {json.dumps(en, ensure_ascii=False)}, pt: {json.dumps(pt, ensure_ascii=False)}, es: {json.dumps(es, ensure_ascii=False)}, zh: {json.dumps(zh, ensure_ascii=False)} }},')
cur = re.sub(r"\n\} satisfies Msgs;\n$", lambda _m: "\n" + "\n".join(lines) + "\n} satisfies Msgs;\n", cur)
open(f, "w").write(cur)
idx = open(f"{d}/index.ts").read()
ident = re.sub(r"-(\w)", lambda m: m.group(1).upper(), area) + "Msgs"
if f'"./{area}.js"' not in idx:
    idx = idx.replace('import commonMsgs from "./common.js";', f'import commonMsgs from "./common.js";\nimport {ident} from "./{area}.js";').replace("  ...commonMsgs,\n", f"  ...commonMsgs,\n  ...{ident},\n")
    open(f"{d}/index.ts", "w").write(idx)
