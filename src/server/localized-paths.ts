/**
 * Where a ChrisCut folder or file is on disk: the one that exists, in any of
 * the app's languages (the app's language first), or else a new one named in
 * the app's language (src/core/folder-names.ts).
 */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { folderName, folderNames, type FolderKind } from "../core/folder-names.js";

/** `parent/<name>` for an existing name of this kind (any language), else `parent/<name in the app's language>`. */
export function localizedPath(parent: string, kind: FolderKind): string {
  for (const n of folderNames(kind)) {
    const p = path.join(parent, n);
    if (existsSync(p)) return p;
  }
  // Another spelling on disk (case, accents in another Unicode form): use it as it is.
  const names = new Set(folderNames(kind).map(key));
  try {
    const found = readdirSync(parent).find((n) => names.has(key(n)));
    if (found) return path.join(parent, found);
  } catch {
    /* no parent yet */
  }
  return path.join(parent, folderName(kind));
}

/** Every existing `parent/<name>` of this kind (a folder may exist in two languages after a language change). */
export function localizedPaths(parent: string, kind: FolderKind): string[] {
  const names = new Set(folderNames(kind).map(key));
  let list: string[] = [];
  try {
    list = readdirSync(parent).filter((n) => names.has(key(n)));
  } catch {
    return [];
  }
  const order = folderNames(kind).map(key);
  return list.sort((a, b) => order.indexOf(key(a)) - order.indexOf(key(b))).map((n) => path.join(parent, n));
}

function key(n: string): string {
  return n.normalize("NFC").toLowerCase();
}
