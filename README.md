<p align="center">
  <img src="docs/hero.svg" alt="ChrisCut — the AI video editor. Assistants: Claude, Codex, Gemini, OpenCode. Animation engines: HyperFrames, Remotion, more to come." width="100%">
</p>

<h1 align="center">ChrisCut</h1>

<p align="center">
  <b>The most complete AI video editor: the best AI tools for video, in one place.</b><br>
  A real timeline for you, a real editing engine for your AI assistant, and the animation engine that fits each job.
</p>

<p align="center">
  <a href="#install">Download</a> ·
  <a href="#why-chriscut">Why ChrisCut</a> ·
  <a href="#features">Features</a> ·
  <a href="#using-the-editor">Guide</a> ·
  <a href="docs/PROJECT-FORMAT.md">Project format</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a>
</p>

<p align="center">
  <img alt="Windows" src="https://img.shields.io/badge/Windows-.exe-0078D6?logo=windows&logoColor=white">
  <img alt="macOS Apple Silicon" src="https://img.shields.io/badge/macOS-Apple%20Silicon-000000?logo=apple&logoColor=white">
  <img alt="Assistants" src="https://img.shields.io/badge/assistants-Claude%20·%20Codex%20·%20Gemini%20·%20OpenCode-d97757">
  <img alt="Engines" src="https://img.shields.io/badge/engines-HyperFrames%20·%20Remotion%20·%20more%20soon-7c3aed">
  <img alt="Languages" src="https://img.shields.io/badge/UI-EN%20·%20PT%20·%20ES%20·%20中文-555">
</p>

---

## Why ChrisCut

Most AI video tools are a single trick behind a single prompt box. ChrisCut is a **full non-linear editor** where AI is a first-class editor too:

- **🧠 Bring the assistant you like.** Claude Code, ChatGPT (Codex), Gemini or OpenCode, the official programs, running on your computer. Switch mid-conversation; the new one picks up where the other left off. They don't just answer: they **edit your timeline**, create animations, download assets, take screenshots to check their work and start renders. Every change shows up live and undoes with Ctrl+Z.
- **🎬 The best animation engine for each job.** **HyperFrames** (HTML + GSAP: titles, lower thirds, web pages turned into video, animated subtitles) and **Remotion** (React: data-driven graphics, charts, parameterized templates). The assistants know which one fits each request, and **your explicit choice always wins**. More engines will join the same pattern, so you always get the best tool available.
- **✂️ AI that does the boring part.** Transcribe with ElevenLabs and let the AI suggest the cuts (mistakes, repeated takes, hesitations, long pauses). Review them in a diff, approve, and the clean edit lands on the timeline with **word-by-word animated subtitles**.
- **🖐 And a real editor for you.** Premiere-style shortcuts, keyframes, dissolves, chroma key, multi-track audio with waveforms, a sequence editor that opens an animation from the inside, a code editor with live preview, and a GPU render in full quality.
- **📄 One source of truth.** The whole edit is a plain JSON file, `<name>.chris`. You, the interface, the render and any AI agent read and write the same file. No lock-in, no hidden state.

![The editor: timeline with keyframes and dissolves, live preview and the AI chat](docs/fase4.png)

## Features

**AI**
- Chat with **Claude Code, Codex, Gemini or OpenCode** inside the editor, with model and effort choice. The editor's tools are served to all of them over MCP, with the same guard rails: they ask before deleting files or touching anything outside the project.
- Every message carries the context: the exact cursor time and frame, what is on screen at that instant, the selection, the marked range and the open sequence. "Here", "now" and "this clip" just work.
- **Agent Skills** for every vendor: the official HyperFrames and Remotion skills plus a ChrisCut skill per engine with this editor's particulars. An engine that isn't installed is invisible to the assistants.
- **Memories**: a permanent one (your style, colors, way of editing) and one per project, editable in Settings.
- Conversation history per project or across all projects, and **Continue with…** another assistant, with a summary of what was done.
- **Transcription and automatic cuts** (ElevenLabs + the AI), with an approval screen.

**Animation**
- **HyperFrames** animations as blocks on the timeline, live in the preview without waiting for a render, with their own sound.
- **Remotion** animations (installed separately, under its own license) with parameters from the zod schema as fields in the inspector, live preview and render.
- **Sequences**: double-click an animation to edit it from the inside, like nesting in Premiere: layers, keyframes, inspector, preview handles, all written back to the code.
- **Variables**: type `$name` in a text and each clip of that animation gets its own value (two identical lower thirds, two names).
- **Code editor** next to the preview, with syntax colors, search, type checking and completions for Remotion, hot reload on save.
- Import animation scripts (`.html`, `.tsx`, `.jsx`), validated before anything runs.

**Editing**
- Multi-track video, images, audio and subtitles; position, scale, rotation, opacity, fit modes; 9:16 and 16:9.
- Keyframes with easing, Premiere-style cross dissolves, fades, audio keyframes and waveforms.
- Chroma key (green, blue, magenta or any color, with eyedropper, tolerance and softness).
- Animated subtitles, word by word, in 7 styles; subtitles linked to the clip they came from.
- **Resources** (transitions, logos, intros and outros, music) shared between projects, with one-click placement.
- **Background music** from public catalogs (Kevin MacLeod, Openverse): search, listen, download only what you pick, credits handled.
- Undo/redo and autosave.

**Speed and output**
- Fast preview from automatic 720p proxies (480p/1080p optional); the original 4K frame when paused.
- Phone HDR (HLG/PQ) converted to SDR with correct colors, in the preview and in the render.
- Render in H.264 or ProRes, full quality from the originals, encoded on the **graphics card** (NVIDIA, Intel, AMD or Apple) or the CPU; draft renders in seconds; render a marked range.
- **Export project** (whole or only the parts used, as a folder or `.zip`) and **Google Drive** export and open.
- Windows installer and Apple Silicon Mac app, with guided first-run setup, in **English, Portuguese (Brazil), Spanish and Simplified Chinese**.

<details>
<summary><b>Full feature list</b></summary>

| Feature | Status |
|---|---|
| Interface in English (US), Portuguese (Brazil), Spanish and Simplified Chinese | ✅ |
| Several videos and PNGs in layers (tracks) | ✅ |
| Position in time, range of the file (`in`/`out`) | ✅ |
| Position, scale, rotation, opacity, `contain`/`cover`/`fill`/`none` modes | ✅ |
| Chroma key per clip: green, blue and magenta presets, or any `#RRGGBB` | ✅ |
| SRT subtitles (import, position, style, text editable in the JSON) | ✅ |
| 9:16 and 16:9 | ✅ |
| Automatic proxies (cached): 720p by default (480p or 1080p in Settings), constant frame rate | ✅ |
| HDR (iPhone/Samsung) converted to SDR in the preview and the render | ✅ |
| Audio waveform on the timeline clips | ✅ |
| Settings (⚙) in sections (General, Performance, AI assistants, Memories, Transcription, Google Drive, Remotion) | ✅ |
| Performance: encode on the **graphics card (GPU)** (NVIDIA, Intel, AMD or Apple, detected with a real test) or the **processor (CPU)**, for render, draft, proxies, export and animations. If the card fails, the processor finishes the job, with a warning | ✅ |
| **Render** window (Ctrl+M): high quality or draft, the whole video or the marked range, folder and file name, **Maximum** (default) or **Balanced** performance (half the cores at low priority: the computer stays usable), progress, open the video, show in folder | ✅ |
| Windows app (`.exe` installer) and Apple Silicon Mac app (`.dmg`) with a start screen and recent projects | ✅ |
| Final render (H.264 or ProRes) and draft render (`--draft`, from the proxies) | ✅ |
| Local server: HTTP API + WebSocket + media with *range* support | ✅ |
| WebGL preview: layers, chroma key, scale, subtitles, frame-by-frame play/pause | ✅ |
| "Original when paused": shows the frame of the original (4K) file when the video is stopped | ✅ |
| Automatic refresh when an agent edits the project file (`.chris`) | ✅ |
| Editable timeline: drag in time and across tracks, trim, cut, duplicate, delete, snapping, zoom | ✅ |
| Tracks: create, delete, reorder, hide, mute, lock, rename | ✅ |
| Preview handles: move, resize and rotate the clip, with center guides | ✅ |
| Inspector: position, scale, rotation, opacity, fit, volume, chroma key (presets, RGB, eyedropper, tolerance, softness) | ✅ |
| Subtitles: edit the text by double-clicking the preview, drag the position, style, add/delete, import and export SRT | ✅ |
| Media library: import files from the computer (without copying) or drag from the file manager (copied into `media/`) | ✅ |
| Undo/redo and autosave to the project file (`.chris`) | ✅ |
| Keyframes for position, scale, rotation and opacity, with easing (linear, smooth, ease in, ease out, hold) | ✅ |
| Premiere-style cross dissolve (at the cut, using the handles), fade in/out, duration adjustable by dragging | ✅ |
| Premiere-style keyboard shortcuts (J/K/L, I/O, Ctrl+K, Ctrl+D, Q/W, razor, ripple delete…) | ✅ |
| Chat with Claude Code inside the editor (acts on your computer, asks before deleting), with model and effort choice | ✅ |
| Other assistants in the chat: ChatGPT (Codex), Gemini and OpenCode, the official programs over ACP, downloaded on demand or detected if installed | ✅ |
| Guided first-run setup (assistants, keys, transcription, performance, folders), detecting what the computer already has | ✅ |
| Permanent memory and project memory, editable in Settings | ✅ |
| HyperFrames animations (created or downloaded by the assistant) as blocks on the timeline, with their sound, live in the preview without waiting for a render | ✅ |
| Remotion animations (installed separately): live preview, parameters as inspector fields, render, sound | ✅ |
| Agent Skills for every assistant: official HyperFrames and Remotion skills plus the ChrisCut skill of each engine; engines not installed are hidden | ✅ |
| Open an animation as a sequence (double-click, like nesting in Premiere): layers, keyframes, inspector and live preview, written back to the code | ✅ |
| Code editor for animations next to the preview (HTML, CSS, JS, TSX and JSON with colors, search, undo; type checking and completions for Remotion), saving with Ctrl+S and the preview following | ✅ |
| Variables in animations: type `$name` in a text of the sequence and each clip of that animation gets its own field (Texts / Variables in the inspector), live preview and per-clip render | ✅ |
| Resources: a folder of transitions, logos, intros/outros and music shared between projects, with "Use" placing each type | ✅ |
| Background music from public catalogs (Kevin MacLeod, Openverse): search, listen first, download only the chosen one, automatic credit | ✅ |
| `snapshot` (image of a frame) and range render (`--from/--to`, or the I/O marks) | ✅ |
| Animated word-by-word subtitles in 7 styles, made with HyperFrames; the preview shows the real composition | ✅ |
| Transcription with ElevenLabs (a list of keys with automatic rotation) and automatic cuts suggested by the AI, approved in a diff screen | ✅ |
| Export project: choose what to take, the whole files or only the parts used, as a folder or `.zip` | ✅ |
| Google Drive: export the project to a Drive folder and open a project (folder or `.zip`) from there, with OAuth sign-in | ✅ |

</details>

## Animation engines: the right tool for each job

| You want… | Best engine | Why |
|---|---|---|
| A video of an **HTML page**, a site, a landing page | **HyperFrames** | It *is* HTML: the page becomes the animation |
| Titles, lower thirds, logo reveals, kinetic type | **HyperFrames** | HTML + CSS + GSAP, fast to write and to tweak |
| Animated, word-by-word subtitles | **HyperFrames** | Built in: 7 styles, synced to the transcript |
| Charts, data-driven graphics, counters | **Remotion** | React components and props; the data is code |
| A reusable template filled with different values | **Remotion** | A zod schema turns into fields in the inspector |
| You already have a React/Remotion project | **Remotion** | Import it as it is |

The assistants follow this table, and they only offer engines you have installed. If you name an engine ("do it in Remotion"), they use it. HyperFrames ships with ChrisCut; **Remotion is never bundled**: you install it in **Settings › Remotion animations**, and declare its license (free for individuals, companies of up to 3 people and non-profits; other companies need a Company License). More engines will plug into the same pattern: each one comes with its official skills and a ChrisCut skill, so every assistant learns it at once.

## Install

### Windows: the app

1. Open the repository's **Releases** tab on GitHub and download the latest `ChrisCut-<version>-setup.exe` (while the repository is private, you need to be signed in to GitHub).
2. Run it. Windows may show "Windows protected your PC" (the installer isn't signed yet): click **More info** and then **Run anyway**.
3. The installer has an options page with **Associate .chris files with ChrisCut** (checked by default): projects then open in the editor with a double-click and get the project icon. The app installs for your user only (no administrator needed), creates desktop and Start menu shortcuts, and brings ffmpeg. No Node or anything else needed. Uninstalling removes the association.
4. On the start screen: **New project** (choose a folder and 9:16 or 16:9; the project is created as `<folder name>.chris`) or **Open project…** (a `.chris` file, or a `project.json` from older projects). Recent projects are listed.
5. The first time, the app opens the **first-run setup**: choose and download the chat's AI assistant (Claude, ChatGPT, Gemini or OpenCode), sign in with your account (or use an API key), and set up transcription, the graphics card and the resources folder. It comes back from **Help → First-run setup…**, and everything is also in **⚙ Settings**.

Each new version (see [Versions](#versions)) appears in Releases with the list of changes. To update, download and run the new installer: projects and settings stay.

### Mac (Apple Silicon): the app

For Macs with an Apple chip (M1 or newer). Intel Macs are not supported.

1. Open the repository's **Releases** tab on GitHub and download the latest `ChrisCut-<version>-mac-arm64.dmg`.
2. Open the `.dmg` and drag **ChrisCut** to **Applications**.
3. **First time:** the app isn't notarized by Apple, so macOS won't open it with a double-click. Right-click the app (in Applications) → **Open** → **Open**. On macOS 15 (Sequoia) or newer, if there is no **Open** button: try opening it once, then go to **System Settings → Privacy & Security** and click **Open Anyway**. If macOS says the app "is damaged", run in Terminal:
   ```sh
   xattr -dr com.apple.quarantine /Applications/ChrisCut.app
   ```
   After that it opens normally.
4. The app brings ffmpeg (with subtitles, HDR→SDR and VP9 for animations). The AI assistants are not bundled: the first-run setup downloads the one you choose (or uses one already installed). No Homebrew, Node or anything else needed.
5. The first time, the app opens the **first-run setup** (AI assistant, transcription, performance, folders); it comes back from **Help → First-run setup…**. `.chris` files open in the app with a double-click (the app registers for them when copied to Applications). An old `project.json`: right-click the file → **Open With** → ChrisCut.

To update, download the new `.dmg` and drag the app to Applications again (replace): projects and settings stay.

<a id="what-changes-on-the-mac"></a>
**What changes on the Mac** (for the app and for the manual install):

- **Shortcuts:** where this README says Ctrl, use **⌘ Cmd** (Cmd+K cuts, Cmd+Z undoes, Cmd+. opens the chat…). Settings are in **ChrisCut → Settings…** (Cmd+,).
- **Claude Code** is downloaded by the first-run setup (or found, if already installed); signing in to a Claude account works the same. The commands it runs use your shell (usually `zsh`) and see what Homebrew installed even when the app is opened from Finder or the Dock.
- **HyperFrames:** on the first animation or animated subtitle it downloads the Chrome it renders with (about 150 MB, once).
- **Settings** live in `~/Library/Application Support/ChrisCut/` (`settings.json`, `memoria.md`); the API key, if you use one, is encrypted with the macOS **Keychain**. The first time, macOS may ask whether the app can use the Keychain: click **Always Allow**.
- **USB drives and memory cards** appear under **Volumes** in the "Import…" dialog.
- **Closing the window quits the app** (as on Windows), because the project's server lives with it.
- The preview uses the GPU (WebGL2), which Apple Silicon Macs handle well; the render encodes H.264 on the Mac's graphics hardware (VideoToolbox), unless you choose the processor in Settings → Performance.

### Development setup (Windows)

1. **Node.js 20 or newer:** https://nodejs.org (LTS).
2. **ffmpeg** (in PowerShell):
   ```powershell
   winget install --id Gyan.FFmpeg -e
   ```
   Close and reopen the terminal, then check with `ffmpeg -version`.
   If you'd rather not touch the PATH, put `ffmpeg.exe` and `ffprobe.exe` in the repository's `bin\` folder, or set `CHRIS_FFMPEG` and `CHRIS_FFPROBE` to the full path of each.
3. **The project:**
   ```powershell
   git clone https://github.com/christianoguedes/chris-editor-2000 ChrisCut
   cd ChrisCut
   npm install
   npm link   # optional: makes the `chriscut` command available in any folder
   ```

Without `npm link`, use `npx chriscut ...` inside the repository folder.

### Development setup (Mac, Apple Silicon)

To run from source (development, or to try something before a version). If you only want to use the editor, install the `.dmg` above.

1. **Apple command line tools** (brings `git`, which Claude Code uses). In Terminal:
   ```sh
   xcode-select --install
   ```
2. **Homebrew**, if you don't have it: follow https://brew.sh.
3. **Dependencies:**
   ```sh
   brew install node ffmpeg-full
   ```
   (Instead of Homebrew's `ffmpeg-full` you can use the same ffmpeg the app ships: `npm run ffmpeg:mac` downloads it to `vendor/ffmpeg/`; then set `CHRIS_FFMPEG` and `CHRIS_FFPROBE` to the full path of each.)
   - `node`: Node.js 20 or newer. It is only used to install and build; the app itself runs on Electron's Node.
   - `ffmpeg-full`: **don't use Homebrew's plain `ffmpeg`**: it lacks `libass` (subtitles in the render) and `zimg` (the `zscale` filter, which converts iPhone HDR video to SDR). `ffmpeg-full` has everything, but Homebrew doesn't put it on the PATH; the editor finds it by itself in `/opt/homebrew/opt/ffmpeg-full/bin`.
   - To check: `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg -hide_banner -filters | grep -E " (zscale|ass|chromakey|perspective) "` should list the four filters.
4. **The project:**
   ```sh
   git clone https://github.com/christianoguedes/chris-editor-2000 ChrisCut
   cd ChrisCut
   npm ci
   npm run app        # builds and opens the app
   ```
   To update later: `git pull && npm ci && npm run app`.
5. **Optional: build the app on your machine.**
   ```sh
   npm run ffmpeg:mac   # downloads the ffmpeg that goes inside the app (vendor/ffmpeg)
   npm run dist:mac     # builds release/ChrisCut-<version>-mac-arm64.dmg and release/mac-arm64/ChrisCut.app
   cp -R release/mac-arm64/ChrisCut.app /Applications/
   ```
   The app gets an ad-hoc signature (no Apple developer account). Built on your own machine, it opens normally.

## Quick test

```powershell
npm run example                                          # synthetic videos + examples\sample\Exemplo.chris
npx chriscut serve examples\sample\Exemplo.chris --open   # opens the editor in the browser
npx chriscut validate examples\sample\Exemplo.chris
npx chriscut render examples\sample\Exemplo.chris --draft # ~480p draft (from the proxies), seconds
npx chriscut render examples\sample\Exemplo.chris         # final 1080x1920
```

The result goes to `examples\sample\out\`.

## Working with your files

```powershell
mkdir C:\edits\video1; cd C:\edits\video1
chriscut init video1.chris --aspect 9:16
chriscut import video1.chris D:\raw\interview.mp4 D:\raw\broll.mp4 .\logo.png .\transition.mp4
chriscut srt video1.chris .\subtitles.srt
# edit video1.chris (it's JSON; or let an agent edit it) adding the clips
chriscut serve video1.chris --open   # editor in the browser (proxies are made in the background)
chriscut render video1.chris --draft
chriscut render video1.chris
```

In the commands, `<project.chris>` can also be the project folder or an old `project.json`. `init` with a folder (or a name without extension) creates `<name>.chris` inside it.

```powershell
chriscut init C:\edits\video2   # creates C:\edits\video2\video2.chris
```

## Commands

| Command | What it does |
|---|---|
| `init <project.chris \| folder> [--aspect 9:16\|16:9] [--fps 30]` | Creates an empty project with 3 tracks |
| `import <project.chris> <files...>` | Adds assets (the id comes from the file name) |
| `srt <project.chris> <file.srt>` | Imports subtitles |
| `validate <project.chris> [--json]` | Validates and shows the duration and warnings |
| `probe <file>` | Media information (JSON) |
| `proxy <project.chris>` | Makes the proxies (720p by default) |
| `render <project.chris> [-o out.mp4] [--draft] [--from s] [--to s] [--keep-temp] [--balanced] [--cpu]` | Renders (the whole project or a range); `--balanced` uses half the cores at low priority, `--cpu` doesn't use the graphics card |
| `snapshot <project.chris> <seconds> [-o frame.png] [--draft]` | Image of a frame of the final video |
| `plan <project.chris> [--draft]` | Shows the ffmpeg command and the filter graph, without rendering |
| `serve <project.chris> [--port 4800] [--open] [--recursos folder]` | Opens the editor: local server + interface at http://127.0.0.1:4800 |
| `setup [--port 4801] [--open]` | First-run setup in the browser: AI assistants, keys, transcription, performance and folders |
| `schema [--out file]` | JSON Schema of the project file (`.chris`) |

## Using the editor

Shortcuts follow **Premiere Pro**. Press **?** (or the ⌨ button below the preview) to open or close the full list: one category at a time, with search (just start typing); on the Mac it shows ⌘ ⌥ ⇧. On keyboards without a **?** key (Brazilian ABNT2), AltGr+W also works. The main ones:

| Shortcut | Action |
|---|---|
| Space · J / K / L | Play/pause · backwards / stop / forwards (press again for 2× and 4×) |
| ← / → (Shift: 5 frames) · ↑ / ↓ | Previous/next frame · previous/next edit point |
| I / O · Ctrl + Shift + X | Mark in/out (the render can use only the marked range) · clear |
| V · C | Selection tool · razor (click the clip to cut there) |
| Ctrl + K (Ctrl + Shift + K) | Cut the selected clip at the cursor (all tracks) |
| Ctrl + D | 1 s dissolve at the in and out of the selected clip; with no selection, at the edit point nearest the cursor |
| Delete · Shift + Delete | Delete · delete closing the gap (ripple delete) |
| Q / W | Trim the start / end of the clip to the cursor, closing the gap |
| Alt + ← / → | Move the clip 1 frame (Alt + Shift: 5) |
| Alt + drag clip | Duplicate by dragging the copy |
| Ctrl + C / X / V · Ctrl + Shift + D | Copy / cut / paste at the cursor · duplicate |
| Alt + K · [ / ] | Keyframe on every animated property · previous/next keyframe |
| S | Snapping on/off (hold Alt while dragging to release it for that drag) |
| = / − · \\ · Ctrl + wheel · Shift + wheel | Timeline zoom · fit to project · zoom with the mouse · scroll sideways |
| Ctrl + Z / Ctrl + Shift + Z (Ctrl + Y) | Undo / redo |
| Ctrl + S · Ctrl + M (Ctrl + Shift + M) | Save now · Render window (quick draft, directly) |
| Ctrl + . | Go to the AI chat |
| Esc | Back to selection / deselect / cancel |

**Editing:**
- **Add media:** "+ Import…" in the library (on the left) opens a browser of your computer's files; the project points at the file where it is, without copying. Dragging files from the file manager to the library copies them into the project's `media/` folder. Then drag the library item to the timeline (or use **＋**, which inserts at the cursor on a new track).
- **Timeline:** the top track is on top in the video. Drag the middle of a clip to move it (including to another track) and the edges to trim. Hover the track name to see its buttons (hide, mute, lock, up/down, delete).
- **Active track:** the track of the selected clip (or the last one whose name you clicked) is highlighted, with a blue strip on the left and a slightly lighter background: it's the layer you are working on.
- **Rename a track:** double-click its name; Enter (or clicking outside) saves, Esc cancels. Ctrl+Z undoes.
- **Zoom bar (as in Premiere):** below the timeline, the bar shows the visible range. Drag the middle to scroll; drag the end dots to zoom (the other end stays put); double-click the bar to fit the project. =, −, \\ and Ctrl+wheel move the same bar.
- **Side panels:** the **«** in the corner of the left panel (Media/Resources/Music) and the **»** on the inspector collapse the panel into a thin strip at the window edge; click the strip to open it again. The choice is remembered on this computer.
- **Preview:** click a clip to select it; drag to move, use the corners to scale and the round handle on top to rotate (Shift rotates in 15° steps). Near the center, the clip snaps to the guides. The frame and handles show even when the clip goes past the edge of the frame, and keep working there.
- **Chroma key:** select the clip and, in the inspector, click one of the swatches (green, blue, magenta), the colored swatch to pick any color (the `#RRGGBB` code can be typed), or use the **eyedropper** and click the background in the preview.
- **Subtitles:** double-click the subtitle in the preview to edit the text (Enter confirms, Shift+Enter breaks the line). Dragging a subtitle moves them all; in the inspector a subtitle can get its own position. Click "Subtitles" on the timeline for the style (font, size, colors, outline, background).
- **Inspector:** as in Premiere, the (blue) numbers change by **dragging sideways** (Shift: 10×); click to type, ↑/↓ to step. The clip's time on one line (Start, In, Duration); under **Motion**, Position (X and Y together), Scale, Rotation and Opacity; explanations are in each section's ⓘ.
- **Keyframes:** in the inspector, the ⏱ next to Position, Scale, Rotation, Opacity or Volume turns on animation for that property. From then on, changing the value (in the inspector or by dragging in the preview) records a keyframe at the cursor. ◆ adds/removes the keyframe at the cursor, ◀ ▶ jump between them, and "Until the next ◆" chooses the easing. Keyframes of the selected clip appear as yellow diamonds on the timeline.
- **Transitions:** drag **⧖ Dissolve** (on the timeline bar or in the inspector's Transitions section) onto a clip: the left half lights up for the **start**, the right half for the **end**; drop to apply (Esc cancels, Ctrl+Z undoes). Dropped **on the cut between two touching clips**, it becomes a cross dissolve; on a free end, the clip fades from/to transparent. Ctrl+D (or clicking ⧖ Dissolve) puts the dissolve at the in **and** out of the selected clip. The transition shows as a box over the cut; drag its edges to change the duration, click to select and Delete to remove.
- **Sound:** the waveform grows with the track height (button on the timeline bar or **Alt + wheel**: three heights). The line over the wave shows the volume; the **dots on the top corners** of the clip drag the sound's **fade in** and **fade out**, independent of the dissolve. The **speaker** on the right of the clip mutes it. In the inspector, **Audio** has the clip's volume (with ⏱ for volume keyframes), the fades and "No sound".
- **Right-click** a clip or subtitle: Edit transcript, Unlink subtitle, Mute, Split, Duplicate, Delete.
- Everything is saved to the project file (`.chris`) automatically (the indicator next to undo/redo shows "Saved").

### Resources and music

The left column has three tabs: **Media** (the project's files), **Resources** and **Music**.

![Resources tab](docs/recursos.png)

**Resources** is a folder of yours, the same for every project: by default `Documents\ChrisCut\Recursos` (change it with `serve --recursos D:\my-folder` or the `CHRISCUT_RECURSOS` variable). It has four subfolders; put files in them from the file manager, with each category's "+ Add…", by dragging files onto the category, or with the ☆ of an item in the Media tab. **Use** puts each type in the right place (you can also drag to the timeline):

| Category | What "Use" does |
|---|---|
| **Transitions** (videos with a green, blue or magenta background) | "Transitions" track, centered on the cut nearest the cursor, with chroma key (blue/magenta if the file name says so) |
| **Logos** (PNG with transparency) | "Logos" track on top, top-right corner, ~22% of the width, for the whole video |
| **Intros and outros** | **Start** pushes the edit (and the subtitles) later; **End** places it after the last clip |
| **Music** | "Music" track, from the start, 30% volume and a 2 s fade out |

![Music tab](docs/musicas.png)

**Music** searches background tracks in public catalogs. Nothing is downloaded until you ask:

- **Kevin MacLeod** (incompetech.com): ~1,400 tracks made for video, with genre, mood, duration and sort filters. **CC BY 4.0** license: you can use them, including in monetized videos, **with credit**.
- **Openverse**: thousands of Creative Commons tracks (Jamendo and others). Each track has its own license; those marked **NC** (orange) can't be used commercially; check "Commercial use" to hide them. Without an account, Openverse limits searches per minute; if the warning appears, wait the seconds shown.
- **▶ listens before downloading**: the audio streams from the catalog, nothing is saved. **Download and use** saves it in `Recursos\Músicas` and puts it in the video; **⬇** only downloads. A track already downloaded shows "✓ downloaded" and isn't downloaded again.
- The credit the license asks for is kept with the file and in the project. The **Credits** button (Media tab) gathers the credits of everything in the edit, ready to copy into the video description.
- If your network uses a proxy, set `HTTPS_PROXY` before opening the editor.

### Sequences: editing an animation from the inside

**Double-click** an animation block on the timeline (or right-click › **Open sequence**). The animation opens in place of the timeline, like a nested sequence in Premiere, with the `Project › <name>` trail on top; **Esc** or a click on **Project** goes back. **Animated subtitles** don't open as a sequence: double-clicking them still edits the text.

- **Layers:** one per `data-track-index` (HyperFrames) or per `<Sequence>` (Remotion), with each element of the animation as a block (text, image, **audio with its waveform**, video, composition). Under each element, its animations as bars, with diamonds on the keyframes. The range the project clip doesn't show is dimmed.
- **Editing:** drag a block to change its start (or to another layer), the edges to trim, the diamonds to move keyframes (Delete removes the selected keyframe). In the inspector, the selected element has position, scale, rotation, opacity and size at the cursor (if the property is already animated, it becomes a keyframe; if not, the fixed value changes), the stopwatch and diamond for keyframes, dissolve in and out, volume, fades and media start of the sound, text, and (with nothing selected) the animation's variables. For Remotion: `interpolate` and `spring()` values, literal styles and texts are editable; preview handles move and scale the selected element.
- **Live preview:** the preview shows the animation itself running, without a render; play, J/K/L, arrows, Home/End and scrubbing work as on the timeline. While you drag a number in the inspector, the preview already shows the result; the file is written when you release.
- **Sound:** playing the sequence plays the animation's sounds at the animation's time, with the volume and fades from the code.
- **Everything goes into the code** of the animation, changing only the part that needs it. Each change joins the project's **Ctrl+Z**. If the file was changed by another program (the assistant, a code editor), the editor reloads the sequence and tells you, instead of overwriting.
- **Read-only:** what the editor can't edit safely (animations generated in loops or computed by the code, CSS) shows a **lock**: ask the assistant or edit the code.
- **Variables (texts per clip):** in an element's text, type `$name` (or click **Make variable**): the text becomes the `name` variable, with the previous text as default. Back in the project, select a clip of the animation: the inspector shows **Texts / Variables**, one field per variable. The preview shows the text as you type, each clip with its own (two identical lower thirds with different names), and the export renders each with its values. Remotion parameters (from the zod schema) show the same way. The assistant also creates variables and fills in the clips' values.
- **Same animation in several places:** a change applies to every clip using that folder; the yellow bar shows how many and **Separate this clip** copies the folder (`tarja` → `tarja-2`) for the open clip only.
- **Code:** the **Code** button on the sequence bar (or the **E** key) opens a code editor next to the preview, with the animation folder's text files in tabs. Syntax colors (including the CSS and JS inside HTML), line numbers, bracket/tag matching, **Ctrl+F** search and replace, typing undo, auto indent; for Remotion, type errors and completions from the installed Remotion. A yellow dot marks unsaved changes; **Ctrl+S** (or **Save**) writes. The preview follows on save, without reloading. If the assistant or the inspector changes the file, the editor follows when you have no pending changes; if you do, it asks.

### The AI assistant

The **💬** button (or Ctrl + .) opens the chat on the right. Behind it runs an assistant on your computer, **Claude Code** or, if you prefer, **ChatGPT (Codex)**, **Gemini** or **OpenCode**, and it doesn't just answer, it acts. Ask in your own words: "put a half-second dissolve on every cut", "make a lower third with my name showing here for 4 seconds", "turn this landing page into a 10-second vertical video", "make a bar chart of these numbers", "animate the subtitles". It changes the project file, creates and renders animations, downloads files, runs commands, takes screenshots to check the result and starts renders. Every change in the project shows up on the timeline at once and undoes with Ctrl+Z.

- **Context in every message:** the exact cursor time (e.g. `00:12.400`, frame 372) and everything on screen at that instant (clips from top to bottom, with position, scale, opacity and chroma; the subtitle; the audio), plus the selection, the marked range (I/O) and the open sequence.
- **Screenshots when it needs them:** by time ("at 12 s"), by frame number ("frame 372"), by a spoken phrase ("where she says *our region*") or at the cursor; in the app, also of the editor window.
- **Autonomy with brakes:** it works on its own inside the project folder, the resources folder and the memories. Before **deleting files** or **touching anything outside those folders**, a request appears in the chat with **Allow** and **Deny**.
- **Picks the right engine:** it creates HyperFrames animations (or downloads them from the HyperFrames catalog) and Remotion animations in `animacoes/<name>/` inside the project, and places them on the timeline as blocks (✦), like a video with a transparent background. They show **live** in the preview right away, and any change to their files shows in under a second. The export video is rendered only when the editor is idle for a few seconds; if one is still missing at export time, the export renders it first.
- **Sound in animations:** an animation can have sound (effects, music): the sounds inside the composition play in the preview and go into the export, in time, even after moving or trimming the block. The block's volume, volume keyframes, fades and mute apply on top. Ask the assistant ("add a whoosh when the title comes in").
- **Memories:** a **permanent** memory (for every project: style preferences, colors, way of editing) and a **project** one (`memoria.md` next to the project file). It writes down what it learns; read, edit or clear both in **⚙ Settings → Memories**.
- **Which assistant:** the selector below the text box switches assistant (only ready ones show; "Set up assistants…" opens Settings). Each is the vendor's official program, downloaded by ChrisCut at the tested version or found on the computer: Claude Code through the Agent SDK, the others through [ACP](https://agentclientprotocol.com) (Codex through `codex-acp`, `gemini --acp`, `opencode acp`). All use the same editor tools (served over MCP) and the same brakes. Switching mid-conversation hands the new assistant the latest messages; each keeps its own session.
- **Accounts:** ChatGPT (ChatGPT account or `OPENAI_API_KEY`), Gemini (Google account or `GEMINI_API_KEY`), OpenCode (works without an account, with free models, and uses the others' saved keys). Signing in opens the browser; keys stay on your computer. Keys in environment variables and existing sign-ins are found automatically.
- **Claude account:** usually you sign in with your **Claude account** (Pro or Max plan): **⚙ Settings → AI assistants → Claude → Sign in with Claude** opens the browser; if the page shows a code, paste it in the field that appears. You can also use an **API key** (billed by usage in the Claude Console): click **Use an API key** and paste it (if it is already in `ANTHROPIC_API_KEY`, **Use this key** stores it in the app). The key stays on your computer (in the app, encrypted by Windows or the macOS Keychain); never paste it in the chat.
- **Credits:** each message uses credits from the assistant vendor's account (API or your plan's limit); OpenCode's free models cost nothing.
- **Attachments:** 📎 (or drag/paste into the chat) attaches files; they are copied to `anexos/` in the project folder and the assistant reads them from there.
- **Model** and **effort** sit quietly below the text box (the models are those the chosen assistant offers; effort is Claude only). For Claude: Sonnet 5.5 (default), Opus 5.5, Haiku 5.5 (fastest) or Fable 5.2 (most capable). **Effort** goes from Low to Max: how much it thinks before acting. The default changes in Settings; the chat selector changes only the current conversation.
- Your Claude Code settings and skills (`~/.claude`) also apply here.
- The conversation is saved in the project folder (`.chris-cache/chats/`) and keeps the same assistant session; "New conversation" starts another and keeps the current one in the **history** (clock button at the top of the chat): this project's conversations or **all projects**; **Continue with…** starts a new conversation with another assistant (or the same), which gets a summary of the previous one.

### Animated subtitles

Subtitles from the **transcription** (with each word's timing) are animated. Pick the animation on the transcription screen, in the **Subtitles** tab, with a preview of each:

| Animation | What it does |
|---|---|
| **Highlight** (default) | words come in one by one as they are spoken; the spoken one takes the highlight color |
| **Rise** | each word rises and appears when spoken |
| **Typewriter** | letters appear at the pace of speech |
| **Bold on speech** | the sentence shows dimmed and the spoken word turns bold and colored |
| **Karaoke** | the sentence lights up as it is spoken |
| **Word box** | a colored box follows the spoken word |
| **Word in focus** | the spoken word grows and changes color |

Each has its own parameters (highlight color, box color, how much the other words dim, size of the word in focus), plus font, size, color and words per line. The preview, the draft and the render show the same animation: the preview runs the export's composition itself. Hand-typed subtitles (without word timing) stay still. The default style is white Work Sans with a dark outline and an orange `#FC831E` highlight, above Instagram's interface; lines move up when a name lower third is on screen. The subtitles inspector has the style, **Text** (font, size, colors, outline, alignment), **Placement** (X and Y, and the maximum width, for all subtitles) and **Box behind the text**. The font can be any font installed on the computer (Work Sans ships with the app); the font for new projects is in **Settings › General**.

Drag the subtitle in the preview to change the position and **double-click** to change the text (Enter saves, Esc cancels).

**Subtitles linked to the video:** subtitles from the transcription stay attached to the piece of video the speech came from (🔗 icon on the clip). Moving, cutting or deleting the clip does the same to the subtitles, and dragging the subtitle moves the clip. **Right-click → Unlink** separates them.

### Transcription and automatic cuts

In the library, the **📝** button of a video (or audio) transcribes it with **ElevenLabs** and has the AI read the speech. The **Transcript** screen opens, like a diff:

- **On the left, "What was said"**: everything exactly as spoken, with hesitations, repeated sentences, sounds ("(laughs)", coughs) and pauses ("⏸ 3.2 s"). What the AI suggests cutting shows **struck through**, with the reason (mistake, repetition, hesitation, sound, pause, off-topic). Click a cut to toggle it; uncertain suggestions come off (dashed underline). Drag over words (or Shift + click) and press **X** to cut a range yourself.
- **On the right, "Final text"**: the clean text, with punctuation, only what stays. It updates as the cuts change.
- **Preview** in the project's format, with the animated subtitle on top, to check the timing before inserting. The tabs next to it hold **Cuts** (pauses and selection), **Subtitles** (animation, font and parameters) and **AI** (summary and adjustment request).
- **Cut pauses longer than _N_ s**: cuts long silences between sentences (default 5 s).
- Click a word to listen from there; **▶ Play result** plays only what stays.
- **Reanalyze** (with instructions, e.g. "be more aggressive with hesitations") and **Transcribe again**.
- **Approve and insert on the timeline**: the video goes in at the cursor already cut, one clip per range. With **Make subtitles from the final text** checked (the default), the subtitles go along, with each word's timing. Ctrl+Z undoes it all at once.
- **Edit transcript** (right-click the clip on the timeline): back to this screen with the previous choices; **Update on the timeline** replaces the video and its linked subtitles in place.

The chat assistant can do this too ("transcribe the raw footage and suggest cuts"), but it always asks for your approval before inserting. Transcripts are kept in `.chris-cache/transcricoes/` in the project folder; transcribing the same file again costs no credits unless you ask.

**ElevenLabs keys:** in **⚙ Settings → Transcription (ElevenLabs)**, add one or more keys (create them at elevenlabs.io → API Keys). They are tried in order: if one runs out of credit, is refused or hits its limit, the app moves to the next and marks the error in the list. **Test** shows the remaining credits. Keys stay on your computer (encrypted in the app) and never come back to the screen.

### Export project

**📦 Export project** at the top (or **File → Export project…** in the app) creates a folder (or a `.zip`), by default `<project name> - exported` next to the project folder, with a new project file (relative paths, opens on Windows and Mac) and everything the edit uses. The open project isn't changed.

- **What to take:** each group shows how many files and their size. Groups: videos, audio/music, images, animations (each one's whole folder), subtitles (an `.srt` made from the project's subtitles), project fonts, exported videos, transcripts and the project memory. A group used on the timeline that's left out keeps pointing at the original file on this computer (the screen warns you).
- **Export as .zip**: instead of the folder, a single `<name>.zip` at the destination.
- **More options:** by default videos and audio go **whole**. You can take **only the part used** of each (plus the dissolve handles and a margin), re-encoded in high quality; the clips then point at the parts, with an identical edit. You can also include library media that isn't on the timeline.

### Google Drive

The app talks directly to Google Drive (your Google account, no Drive app needed):

- **Connect:** in **⚙ Settings → Google Drive**, click **Connect with Google**. Google's sign-in page opens in the browser; after authorizing, go back to the app. **Disconnect** revokes the access at Google and deletes the token from this computer. The token stays on your computer (encrypted in the app).
- **Export to Drive:** on the **📦 Export project** screen, switch the **Destination** to **Google Drive**. By default it goes to the **ChrisCut** folder the app creates in your My Drive; **Choose…** browses its subfolders or opens **Another Google Drive folder…** (Google's own picker). The upload is resumable.
- **Open from Drive:** the **☁** button at the top, **File → Import project from Google Drive…** or **Open from Google Drive…** on the start screen. The list shows the projects the app uploaded. For another project, **Choose in Google Drive…** opens the picker: pick the project's **.zip** (easiest) or folder. The project is downloaded in full to `Documents/ChrisCut/Google Drive/<name>` and opens.

**Why the app only sees some files:** it uses Drive's narrowest permission (`drive.file`): it sees only what it created and what you pick in the picker. A folder uploaded by hand on the Drive website may look empty to the app even when picked: upload the project as a `.zip` and pick the `.zip`.

#### Creating the OAuth client in Google Cloud (once)

1. At [console.cloud.google.com](https://console.cloud.google.com/), create a project (e.g. "ChrisCut").
2. **APIs & Services → Library**: enable the **Google Drive API** and the **Google Picker API**.
3. **OAuth consent screen** (Google Auth Platform → Branding/Audience): type **External**, app name, support email; under **Data access**, add the scopes `.../auth/drive.file`, `openid` and `.../auth/userinfo.email` (all non-sensitive). Under **Audience**, click **Publish app** (status **In production**). Unpublished, the app stays in "Testing": only registered test users (up to 100) can sign in and the sign-in expires every 7 days.
4. **Credentials → Create credentials → OAuth client ID → Desktop app**: keep the **client ID** and **client secret**. (Google doesn't treat desktop client secrets as confidential, but don't put it in the code.)
5. **Credentials → Create credentials → API key**: restrict the key to the **Google Picker API** (no website restriction: the picker runs on a local `http://127.0.0.1` page).
6. The **project number** is in **Project settings** (or on the dashboard): digits only.

Where to put them:

- **In the app:** ⚙ Settings → Google Drive → **OAuth client ID**, **Client secret**, **Google Picker key** and **Project number** → Save.
- **In the installers** (so everyone gets it configured): on GitHub, **Settings → Secrets and variables → Actions**, create the secrets `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_PICKER_API_KEY` and `GOOGLE_CLOUD_PROJECT_NUMBER`. The build writes `dist/google-oauth.json` with them (`scripts/google-oauth-config.mjs`); without the secrets the build works the same and the user fills them in Settings. The same environment variables also apply when running the server. What is filled in Settings takes priority.

### Settings (⚙)

The ⚙ button at the top (or **File → Settings** in the app) keeps preferences for every project:

- **Language** (General): English (US), Portuguese (Brazil), Spanish or Simplified Chinese; **Automatic** follows the system language (English if it's none of them). It can also be chosen on the first-run setup's first screen. The assistant answers in the interface language, unless you write in another one.
- **AI assistants:** for each (Claude, ChatGPT, Gemini, OpenCode), whether it's installed (and where), download or remove, sign in or use an API key (keys never come back to the screen), and which one is the chat's default.
- **Remotion animations:** install or remove Remotion, after declaring the license.
- **Transcription (ElevenLabs):** the key list, in order (add, remove, reorder, test).
- **Google Drive:** the OAuth client, the picker key, connect and disconnect (see [Google Drive](#google-drive)).
- **Memories:** the permanent one and the project's, to read, edit or clear.
- **Default model** and **default effort** of the chat.
- **Resources folder** (transitions, logos, intros/outros, music).
- **Preview quality:** 480p, 720p or 1080p. Proxies are remade at the new size.
- **Performance:** graphics card or processor.

They live in `%APPDATA%\ChrisCut\settings.json` (on the Mac, `~/Library/Application Support/ChrisCut/`); the key is in a separate file next to it (in the app, encrypted by Windows or the macOS Keychain), and the permanent memory in `memoria.md`, in the same folder.

### About ChrisCut

The ⓘ button at the top (or **Help → About ChrisCut** on Windows, **ChrisCut → About ChrisCut** on the Mac, or the link at the bottom of Settings) shows the version, the author (Christiano Guedes), the [repository](https://github.com/christianoguedes/chris-editor-2000) and the **open source licenses** of everything that ships with the app: Electron/Chromium, ffmpeg (GPL builds), HyperFrames, GSAP, the Work Sans font and every production npm package, with search. The full license texts can be opened or downloaded (`THIRD-PARTY-NOTICES.txt`).

The list isn't written by hand: `scripts/licenses.mjs` (run by `npm run build`, or alone with `npm run licenses`) reads `package-lock.json` and `node_modules` and writes `dist/licenses.json` and `dist/THIRD-PARTY-NOTICES.txt`, which go into the installer. Run it after `npm run ffmpeg:win`/`ffmpeg:mac` to include the downloaded ffmpeg's version and license.

### Building the app

```powershell
npm run app          # builds and opens the Electron app from source
npm run ffmpeg:win   # downloads ffmpeg to vendor\ffmpeg (used by the installer)
npm run dist:win     # builds release\ChrisCut-<version>-setup.exe
npm run ffmpeg:mac   # (on a Mac) downloads the static arm64 ffmpeg to vendor/ffmpeg (used by the app)
npm run dist:mac     # (on a Mac) builds release/ChrisCut-<version>-mac-arm64.dmg (ad-hoc signature, no notarization)
```

Icons: `build/icon.png` is the app's and `build/file-icon.png` is the **document icon** of `.chris` files (square, 512 or 1024 px). The formats Windows and the Mac need (`build/file-icon.ico` and `build/file-icon.icns`) are generated from it on every build by `scripts/file-icons.cjs` (`beforePack` hook); to change the document icon, change only the PNG. The extension association on Windows is in `build/installer.nsh`; on the Mac, in `mac.fileAssociations` and `mac.extendInfo` in `package.json`.

The `.github/workflows/installers.yml` workflow does the same on GitHub Actions for each version. To test the build without a version, run it by hand (**Actions → Installers → Run workflow**): it builds the `.exe` and the `.dmg` as run artifacts, without publishing a Release.

### Versions

- Each commit on `main` (and each pull request) only runs the tests.
- A version comes from a **`release_…` branch created from `main`** ([semantic versioning](https://semver.org/): X changes what's incompatible, Y brings features, Z only fixes):

  ```bash
  git fetch origin && git push origin origin/main:refs/heads/release_0.5.0   # or release_patch / release_minor / release_major
  ```

- The pipeline (`.github/workflows/release.yml`) does the rest, with no one creating tags by hand:
  1. checks that every commit on the branch is already on `main` and that the version is higher than `package.json`'s and has no tag yet;
  2. runs the tests and builds the `.exe` (Windows) and the `.dmg` (Apple Silicon Mac) with the new version;
  3. only if everything passes: makes the "Version X.Y.Z" commit (`package.json` and `package-lock.json`), brings it to `main`, creates the `vX.Y.Z` tag, publishes the Release with both installers and the commit titles since the previous version, and deletes the branch.
- If something fails, nothing is published: fix it on `main` and push the branch again.

## Documentation

- [Project format](docs/PROJECT-FORMAT.md): the project file manual (`.chris`, JSON), for people and agents.
- [Architecture](docs/ARCHITECTURE.md): modules, decisions and the phase roadmap.
- Plans: [AI assistants](docs/PLAN-AI.md), [Sequences](docs/PLAN-SEQUENCES.md), [Remotion](docs/PLAN-REMOTION.md).
- [JSON Schema](schema/project.schema.json): to validate in editors and agents. In VS Code, associate `.chris` files with JSON and the schema (`"files.associations": {"*.chris": "json"}` and `"json.schemas": [{"fileMatch": ["*.chris"], "url": "./schema/project.schema.json"}]`); the `$schema` field of new projects already points at it.

## Development

```bash
npx playwright install chromium   # once, for the preview tests
npm test          # tests: real renders, preview in headless Chrome compared with the render, editing through the interface
npm run typecheck
npm run build     # builds the CLI/server and the interface (dist/web)
npm run web:dev   # interface with hot reload (together with: npm run dev -- serve <project.chris>)
```
