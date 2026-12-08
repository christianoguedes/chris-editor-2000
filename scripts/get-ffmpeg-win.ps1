# Downloads ffmpeg.exe and ffprobe.exe for Windows (x64, GPL build with x264,
# zscale for HDR and libass for subtitles) into vendor/ffmpeg, from the latest
# release build of BtbN/FFmpeg-Builds. The installer ships them in resources/ffmpeg.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root "vendor\ffmpeg"
if ((Test-Path (Join-Path $out "ffmpeg.exe")) -and (Test-Path (Join-Path $out "ffprobe.exe"))) {
  Write-Host "ffmpeg já está em $out"
  exit 0
}
$headers = @{ "User-Agent" = "chris-editor-2000-build" }
if ($env:GITHUB_TOKEN) { $headers["Authorization"] = "Bearer $env:GITHUB_TOKEN" }
$rel = Invoke-RestMethod -Headers $headers "https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/tags/latest"
# Release branch builds (e.g. ffmpeg-n7.1-latest-win64-gpl-7.1.zip), newest first.
$asset = $rel.assets |
  Where-Object { $_.name -match '^ffmpeg-n(\d+)\.(\d+)-latest-win64-gpl-\d+\.\d+\.zip$' } |
  Sort-Object { [int]($_.name -replace '^ffmpeg-n(\d+)\..*$', '$1') }, { [int]($_.name -replace '^ffmpeg-n\d+\.(\d+)-.*$', '$1') } -Descending |
  Select-Object -First 1
if (-not $asset) { throw "nenhum build win64-gpl encontrado em BtbN/FFmpeg-Builds" }
Write-Host "Baixando $($asset.name)"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("ffmpeg-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$zip = Join-Path $tmp "ffmpeg.zip"
Invoke-WebRequest -Headers $headers -Uri $asset.browser_download_url -OutFile $zip
# tar (bsdtar, built into Windows 10+) instead of Expand-Archive, which fails on some PowerShell 5.1 setups.
$tar = Join-Path $env:SystemRoot "System32\tar.exe"  # not Git's GNU tar, which reads "C:" as a remote host
if (Test-Path $tar) { & $tar -xf $zip -C $tmp }
if (-not (Test-Path $tar) -or $LASTEXITCODE -ne 0) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $tmp)
}
$dir = Get-ChildItem -Path $tmp -Directory | Where-Object { Test-Path (Join-Path $_.FullName "bin\ffmpeg.exe") } | Select-Object -First 1
if (-not $dir) { throw "ffmpeg.exe não encontrado no zip" }
New-Item -ItemType Directory -Force -Path $out | Out-Null
Copy-Item (Join-Path $dir.FullName "bin\ffmpeg.exe"), (Join-Path $dir.FullName "bin\ffprobe.exe") $out
Copy-Item (Join-Path $dir.FullName "LICENSE.txt") (Join-Path $out "LICENSE-ffmpeg.txt") -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force $tmp
& (Join-Path $out "ffmpeg.exe") -hide_banner -version | Select-Object -First 1
