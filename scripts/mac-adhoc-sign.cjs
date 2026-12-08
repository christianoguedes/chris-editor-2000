// electron-builder "afterPack" hook: ad-hoc signs the macOS app (no Apple
// Developer ID). Apple Silicon refuses to run any Mach-O binary without a valid
// signature, and electron-builder's changes to the bundle (Info.plist, name,
// icon) break the seal of Electron's own ad-hoc signature. Runs before the
// .dmg is made. Does nothing on other platforms.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const MACHO_MAGIC = new Set([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca]);

function isMachO(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(4);
    if (fs.readSync(fd, buf, 0, 4, 0) < 4) return false;
    return MACHO_MAGIC.has(buf.readUInt32BE(0));
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) yield* walk(p);
    else if (entry.isFile()) yield p;
  }
}

function codesign(args) {
  execFileSync("codesign", args, { stdio: "inherit" });
}

function validSignature(file) {
  try {
    execFileSync("codesign", ["--verify", "--strict", file], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== "darwin") return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const resources = path.join(app, "Contents", "Resources");

  // Executables shipped as resources (ffmpeg, the Claude Code CLI, native
  // Node modules): keep a valid signature (e.g. the vendor's), ad-hoc sign
  // the rest. codesign --deep does not reach these.
  let signed = 0;
  for (const file of walk(resources)) {
    if (!isMachO(file)) continue;
    try {
      execFileSync("xattr", ["-c", file], { stdio: "ignore" });
    } catch {
      /* no extended attributes */
    }
    if (validSignature(file)) continue;
    codesign(["--force", "--sign", "-", file]);
    signed++;
  }
  console.log(`  • ad-hoc signed ${signed} binaries in Resources`);

  // Electron's frameworks, helpers and the main executable, then the bundle seal.
  codesign(["--force", "--deep", "--sign", "-", app]);
  codesign(["--verify", "--deep", "--strict", "--verbose=2", app]);
};
