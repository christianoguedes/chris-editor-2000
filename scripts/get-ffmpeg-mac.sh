#!/usr/bin/env bash
# Downloads static ffmpeg and ffprobe for macOS Apple Silicon (arm64, with x264,
# libvpx (VP9), zimg (zscale) and libass) into vendor/ffmpeg, from the latest
# release build of https://ffmpeg.martin-riedl.de. The app ships them in
# Contents/Resources/ffmpeg (see "extraResources" in package.json).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="$root/vendor/ffmpeg"
base="https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release"

if [ -x "$out/ffmpeg" ] && [ -x "$out/ffprobe" ]; then
  echo "ffmpeg já está em $out"
  exit 0
fi
[ "$(uname -s)" = "Darwin" ] || echo "aviso: este ffmpeg é para macOS arm64; ele não roda aqui" >&2

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out"

for name in ffmpeg ffprobe; do
  echo "Baixando $name ($base/$name.zip)"
  curl -fsSL --retry 5 --retry-delay 3 --retry-all-errors -A "chris-editor-2000-build" -o "$tmp/$name.zip" "$base/$name.zip"
  # Checksum published next to each download.
  if curl -fsSL --retry 5 --retry-delay 3 --retry-all-errors -A "chris-editor-2000-build" -o "$tmp/$name.zip.sha256" "$base/$name.zip.sha256"; then
    want="$(grep -o -E '[0-9a-fA-F]{64}' "$tmp/$name.zip.sha256" | head -n 1 | tr 'A-F' 'a-f')"
    got="$(shasum -a 256 "$tmp/$name.zip" 2>/dev/null || sha256sum "$tmp/$name.zip")"
    got="${got%% *}"
    if [ -n "$want" ] && [ "$want" != "$got" ]; then
      echo "erro: checksum de $name.zip não confere ($got, esperado $want)" >&2
      exit 1
    fi
    echo "  sha256 ok: $got"
  else
    echo "aviso: sem checksum publicado para $name.zip" >&2
  fi
  mkdir -p "$tmp/$name"
  unzip -q -o "$tmp/$name.zip" -d "$tmp/$name"
  bin="$(find "$tmp/$name" -type f -name "$name" | head -n 1)"
  [ -n "$bin" ] || { echo "erro: $name não encontrado no zip" >&2; exit 1; }
  install -m 0755 "$bin" "$out/$name"
done

if [ "$(uname -s)" = "Darwin" ]; then
  for name in ffmpeg ffprobe; do
    # Downloaded files get the quarantine flag; Apple Silicon also refuses to
    # run a binary without a valid signature, so ad-hoc sign it if needed.
    xattr -c "$out/$name" 2>/dev/null || true
    codesign --verify "$out/$name" 2>/dev/null || codesign --force --sign - "$out/$name"
  done
  "$out/ffmpeg" -hide_banner -version | head -n 1
fi

cat > "$out/LICENSE-ffmpeg.txt" <<'EOF'
ffmpeg and ffprobe: static builds for macOS arm64 from https://ffmpeg.martin-riedl.de
(FFmpeg, https://ffmpeg.org, built with GPL components such as x264: licensed under the GNU GPL).
Source code: https://ffmpeg.org/download.html and the build scripts at
https://git.martin-riedl.de/ffmpeg/build-script
EOF
