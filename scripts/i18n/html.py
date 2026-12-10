# usage: python3 html.py <file.html> <map.tsv>   map lines: pt|key|en|es|zh
# Marks texts and attributes with data-i18n / data-i18n-<attr> (English stays in the HTML as the fallback)
# and adds the messages (pt = the original).
import sys, re, json, os, subprocess
html_file, tsv = sys.argv[1], sys.argv[2]
s = open(html_file).read()
new = {}
for raw in open(tsv).read().split("\n"):
    if not raw.strip() or raw.startswith("#"): continue
    pt, key, en, es, zh = raw.split("|")
    count = 0
    # attributes
    for attr in ["data-tip", "aria-label", "title", "placeholder", "alt"]:
        pat = f'{attr}="{pt}"'
        if pat in s:
            count += s.count(pat)
            s = s.replace(pat, f'{attr}="{en}" data-i18n-{attr}="{key}"')
    # whole element text: <tag ...>pt</tag>
    def whole(m):
        return f'{m.group(1)} data-i18n="{key}">{en}</{m.group(2)}>'
    s, n = re.subn(r'(<(\w+)(?:\s[^<>]*)?)>' + re.escape(pt) + r'</\2>', whole, s)
    count += n
    # mixed text: >pt< inside other markup
    if n == 0:
        pat = re.compile(r'>' + re.escape(pt) + r'<')
        s, n2 = pat.subn(f'><span data-i18n="{key}">{en}</span><', s)
        count += n2
    if not count: raise SystemExit(f"not found: {pt}")
    area = key.split(".")[0]
    new.setdefault(area, []).append(f"{key}|{en}|{pt}|{es}|{zh}")
open(html_file, "w").write(s)
here = os.path.dirname(__file__)
for area, lines in new.items():
    # skip keys that already exist
    f = f"src/i18n/messages/{area}.ts"
    cur = open(f).read() if os.path.exists(f) else ""
    lines = [l for l in lines if f'"{l.split("|")[0]}":' not in cur]
    lines = list(dict.fromkeys(lines))
    if lines: subprocess.run(["python3", os.path.join(here, "add.py"), area], input="\n".join(lines), text=True, check=True)
