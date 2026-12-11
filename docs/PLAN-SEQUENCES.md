# Animation sequences (HyperFrames): analysis and plan

> **Status: phases 0 to 6 are done** (live engine, idle render, real subtitles, the compositions' sound through the mixer, the sequence editor with editing written to the HTML, instances with per-clip variables, the chat aware of the open sequence; sections 13 to 15). What is still open is listed in `docs/ARCHITECTURE.md` › Sequences › "Not yet".
> Research done in December 2026, with HyperFrames 0.10.25 (the project uses CLI 0.10.23) and Electron 45.6 (Chromium 156).
> Updated after the user's answers: the target is **only the Electron app** (Chromium comes embedded, no other browsers). The quick HTML-in-Canvas test in our Electron 45 worked (section 7.5). Sound inside animations is in the plan (section 6.2).

## 1. Summary

The idea is like **nesting in Premiere**. Double-clicking a HyperFrames animation on the timeline opens it as a **sequence** with its own timeline, inspector and preview. Back out, and the main timeline shows the animation already updated.

To get there, I recommend:

1. **The HTML stays the animation's source of truth.** The project JSON only keeps the path of the `index.html` and, new, per-instance values (texts, colors) using HyperFrames variables. Editing the sequence writes the HTML while preserving the code. Since the path does not change, the JSON keeps pointing at the new version.
2. **Reuse what HyperFrames already publishes as open source** (Apache-2.0, on npm): the GSAP and HTML attribute readers and writers its Studio uses, and the runtime that edits animations live without reloading. We do not need to reinvent the parser.
3. **The sequence preview runs live, without rendering.** The animation opens in an iframe from the same server, and our clock drives its GSAP timeline (`window.__timelines`), as the HyperFrames player does.
4. **The main timeline also runs live, without rendering.** This uses **HTML-in-Canvas**, a Chromium feature that "photographs" a piece of HTML into a canvas. The iframe becomes a WebGL texture in our compositor, as if it were a video frame. So position, scale, opacity, dissolve, chroma and layer order keep working.
   - In our Electron 45 the feature exists but is off; one line turns it on (`enable-blink-features=CanvasDrawElement`). Tested: it works (section 7.5). From Chromium 157 (Electron 46+) it is on by default.
   - Rendering happens **while the app is idle**. With an up-to-date video, the preview uses the video; until then, it uses the live engine. Nobody waits for a render to see.
5. **Start with three small proofs of concept** before investing in the interface: HTML-in-Canvas performance, writing that preserves the code, and live editing.

## 2. How it is today

- The `type: "hyperframes"` asset points at an `index.html`.
- The server computes a fingerprint of the folder (`compositionFingerprint`) and has HyperFrames render a **WebM with transparency**. That video goes into the preview and the export like an ordinary video clip.
- Any change to the HTML (by Claude or by hand) needs a new render. That takes seconds to minutes, and meanwhile the clip shows the old version or nothing.
- The animation can only be edited through the chat or a code editor. The editor does not know what is inside it.

## 3. What HyperFrames does (research in the open-source code)

The code is at [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes) (Apache-2.0). The relevant pieces are already published on npm.

| Piece | Where | What it does | Use for us |
|---|---|---|---|
| Composition format | HTML | Root `[data-composition-id]` with `data-width`/`data-height`. Elements with `data-start`, `data-duration`, `data-track-index`. Sub-compositions via `data-composition-src`. Variables via `data-composition-variables`. | It is the sequence's "model": the inner tracks and clips come from here. |
| GSAP timelines | the composition's script | Timelines created paused and registered in `window.__timelines[id]`. | Controlling time is just a `seek`. |
| Runtime | `@hyperframes/core/runtime` (≈850 KB) | Injected into the iframe; handles media, fonts and readiness. | We serve it with the composition. |
| Player | `@hyperframes/player` (≈235 KB) | `<hyperframes-player>` loads the composition in an iframe. Seeks the timeline directly or via `postMessage`. API `play/pause/seek/currentTime`. | Reference, or direct use in the sequence preview. |
| GSAP reading and writing | `@hyperframes/parsers` (`gsap-parser`, `gsap-parser-acorn`, `gsap-writer-acorn`) | Reads tweens and keyframes. Adds, moves and removes keyframes **changing only the needed piece of code**. Says what is editable and what is not. | The core of "editing the sequence writes the HTML". |
| HTML attributes | `@hyperframes/parsers/html-attribute-spans`, `hf-ids` | Edits attributes without reformatting the file. Uses stable ids per element. | Moving and trimming elements (`data-start`/`data-duration`), changing texts. |
| Live editing | `@hyperframes/core/runtime/patch-tween`, `live-retime`, `soft-reload` | Changes a running tween, moves tweens in time or re-runs the script **without reloading the page and without losing the current time**. | Drag a keyframe and see it at once, at 60 fps. |
| HTML-in-Canvas | `@hyperframes/core/html-in-canvas` and `htmlInCanvasDefects` | HyperFrames itself already uses the API (motion blur, effects). It publishes support detection (the old `layoutsubtree` form and the new `drawable` form) and a list of known capture defects. | Ready-made detection and a map of the pitfalls. |
| Render | `hyperframes render` CLI | Accepts `--start/--end` (only a range), `-q draft` and `--variables '{...}'`. | Faster background render and per-instance values. |
| Studio | `@hyperframes/studio` (React 19 + zustand) | Their visual editor, with timeline, code and preview. Starts with `hyperframes preview`. | An alternative to building our own interface (section 6.3). |

**How the Studio makes small edits without rendering:**

1. It reads the HTML and the script with the parsers and builds the timeline.
2. While you drag something, it has the iframe's runtime change the live tween (`patch-tween`/`live-retime`).
3. On release, it writes the file through its server and does a `soft-reload`, which re-runs the script and returns to the same instant.

Rendering only happens on export. That is exactly the flow I propose to reproduce.

## 4. The sequence concept in ChrisCut

### 4.1 Experience

- **Open:** double-click the HyperFrames clip or the "Open sequence" menu (shortcut to be defined). The timeline area switches to the sequence and a breadcrumb shows at the top: `Project › Lower third Ana Souza`.
- **Sequence timeline:**
  - One track per `data-track-index`.
  - Elements with `data-start`/`data-duration` show as clips.
  - Under each element, the GSAP tweens show as bars, with diamonds at the keyframes.
  - The part trimmed away in the project (the clip's in point and duration) is shaded.
- **Inspector:** the same drag-the-value controls of today's screen (position, zoom, rotation, opacity, curve) act on the selected element and write GSAP keyframes. Text and declared variables can be edited too.
- **Preview:**
  - The composition runs live, without rendering.
  - A **"View in context"** option: shows the project's frame at that instant underneath, to place the lower third against the video.
- **Back:** through the breadcrumb or with Esc. The main timeline already shows the new version (section 7).
- **Nested compositions** (`data-composition-src`): double-clicking goes one level deeper, as in Premiere.

### 4.2 Instance rules (like Premiere's nest)

- Editing the sequence **changes every instance** that uses that HTML.
- **"Separate this clip"** copies the animation's folder (`animacoes/tarja` → `animacoes/tarja-2`), creates a new asset and repoints only that clip. It is part of the suggested actions when opening a sequence used in more than one place.
- **Per-instance values without copying the folder:** we use HyperFrames variables (`data-composition-variables`). The same lower-third HTML serves "Ana Souza" and "João Lima". The name lives in the JSON clip and goes to the render via `--variables` and to the preview via `data-variable-values`.
- **Duration:** if the sequence gets longer or shorter, a clip that used the whole duration follows. A trimmed clip keeps its trim, as in Premiere.

## 5. Problem 1: JSON × HTML

### 5.1 Principle

The HTML is the animation's source of truth. The JSON is the assembly's source of truth.

- **The JSON keeps:** the HTML's path (as today), where and for how long the clip shows, its transform in the frame and the per-instance variable values.
- **The JSON does not keep:** a copy of the animation. A copy would become two truths that drift apart, especially since Claude and the user edit the HTML directly.

Format change (backwards compatible, optional field):

```jsonc
{ "id": "c7", "asset": "tarja", "track": "v2", "start": 12, "in": 0, "duration": 5,
  "vars": { "nome": "Ana Souza", "cargo": "Reitora" } }   // new: per-instance values
```

(Implemented as `clips[].variables`; see section 15.)

### 5.2 Flow of one edit

1. You drag a keyframe in the sequence.
2. During the drag, the iframe's runtime changes the live tween and the preview updates at once, without touching the disk.
3. On release, the server applies the change with the HyperFrames writer. Only the changed literal changes; comments, formatting and the rest of the code stay intact.
4. The server writes atomically and returns the new content.
5. The editor records an undo step `{file, before, after}`.
6. The preview does a `soft-reload` at the same instant, to confirm that the written file matches what is shown.
7. HyperFrames' `lint` runs, only to warn.
8. The fingerprint changes and the export render is redone in the background (section 7.4).

### 5.3 What can be edited visually and what stays read-only

The HyperFrames parser classifies each tween as editable or not. Examples:

| Editable in the interface | Read-only (edit the code or ask Claude) |
|---|---|
| `tl.to/from/fromTo/set` with literal values | Tweens generated in a loop or by a function |
| Keyframes of x, y, scale, rotation, opacity, width and height | Computed values (`Math.random()`, JS variables) |
| Position in time, duration and curve | CSS animations (`@keyframes`) |
| `data-start`/`data-duration` of elements | Canvas, WebGL, Lottie, third-party libraries |
| Texts and declared variables | Arbitrary CSS styles (in the first version) |

Read-only shows in the sequence timeline with a lock and the tip "Ask Claude or edit the code".

### 5.4 Undo

- A single undo stack for the project, as in Premiere. HTML steps join it as `{file, before, after}`.
- Ctrl+Z writes the "before" back **if the file is still equal to the "after"**. If something else touched the file meanwhile, the editor warns and does not overwrite.
- Copying the folder ("Separate this clip") also joins the stack.

### 5.5 Outside edits (Claude, VS Code)

- While the sequence is open, the server watches its folder (today we only watch the project file).
- An outside change reloads the sequence model and does a `soft-reload` in the preview. It joins the stack as "External change", keeping the previous text.
- To avoid losses, every write from the editor sends the hash of the text it read. If the file changed, the write is refused and the model is reloaded.

### 5.6 Downsides and alternatives

- **Dependence on HyperFrames internal APIs.** The packages are 0.x and some exports have already moved (core's `gsap-parser` became `@hyperframes/parsers`). *Mitigation:*
  - Pin the same exact version as the CLI.
  - Isolate everything in an adapter module of ours (`src/core/hf-edit.ts`).
  - Write contract tests with our animations (lower third, subtitles, examples), so that an update that breaks something is caught before it reaches the user.
- **Not all HTML is editable in the interface** (table above). Animations made by Claude follow the literal pattern and stay editable. Templates downloaded from the internet may not.
- **Alternative A, our own parser** with `acorn` and `magic-string`. Full control, but weeks of work to redo what already exists and works.
- **Alternative B, the JSON keeps the animation** and generates the HTML on each change. The conversion becomes simple, but it loses code written by hand or by Claude and creates two sources of truth. **Not recommended.**

## 6. Problem 2: preview inside the sequence without rendering

### 6.1 How

- The server serves the animation's folder at the **editor's own address** (`/hf/<assetId>/…`), injecting the HyperFrames runtime and the clip's variables.
- The sequence preview is an iframe of that URL. Every frame, our clock does `__timelines[id].seek(t)`, with the same trick as `<hyperframes-player>`. Play, pause, J/K/L, scrubbing and shortcuts stay the same.
- Live editing with `patch-tween`, `live-retime` and `soft-reload` (section 5.2).
- **Fidelity:** it is the same HTML, the same runtime and the same engine (Chromium) the render uses. The expected difference is small: GPU rasterisation versus the render's capture, and the final video's color conversion.

### 6.2 Downsides

- **Media inside the composition** (video or audio in the HTML) must stay in sync on seek. The runtime handles it, but it is the most fragile case.
- **Composition sound.** Today the editor ignores sound inside animations (the animation goes in as video without audio). The proposal changes that:
  - The iframe stays muted.
  - The composition's `<audio>`/`<video>` (with `data-start`, `data-volume`, `data-fade-in/out`) are read from the HTML and played by **our mixer**, as if they were audio clips: sync, volume, keyframes, fades, mute and waveform already exist.
  - The export mixes those files through ffmpeg the same way.
  - Only sound synthesised by script is not covered (rare). Effort: S.
- **Fonts and images load asynchronously.** Before showing, wait for `document.fonts.ready` and the runtime's readiness, or a frame with the wrong font shows.

### 6.3 Alternative: embed the HyperFrames Studio

That would be running `hyperframes preview` in a panel or window pointed at the animation's folder.

- **For:** ready in a few days, with all their features.
- **Against:**
  - An interface foreign to the app, with another look.
  - It does not use our undo, shortcuts and inspector.
  - No "view in context".
  - One more server running.
  - Depends on React.

It works as a **temporary bridge**, not as the final solution.

## 7. Problem 3: back to the timeline and seeing it without rendering

### 7.1 Options

| Option | Fidelity | Integration with the compositor (transform, opacity, dissolve, chroma, layer order) | Availability | Effort |
|---|---|---|---|---|
| **A. Better render** (today's, in the background, draft, old version on screen) | Full (it is the render) | Full | Today | Small |
| **B. Overlaid iframe** (the canvas is split into layers and the iframes sit between them, positioned by CSS) | Very high | Partial: transform and opacity by CSS, no chroma, layer order laborious | Today, in any browser | Medium to large |
| **C. HTML-in-Canvas** (the iframe becomes a WebGL texture) | Very high | **Full**: it enters the compositor as a video frame | Electron 45 with the flag (**tested, works**). Electron 46+ without the flag. | Medium |
| **D. Hidden Electron window** (offscreen rendering becoming a texture) | Very high | Full | Desktop app only, today | Medium to large, with heavy frame copies at 1080p |

**Recommendation: C as the main engine and A as the fallback.**

- **Option C** truly integrates with what exists. The compositor treats the animation as it treats a video, so position, scale, keyframes, opacity, dissolve, chroma, layer masking and "View in context" work without special code.
- **Option A** stays: the rendered video is used in the preview whenever it is up to date (it is the lightest to play), in the export (ffmpeg needs a video) and for an animation too heavy to run live. Both sources show the same image, so the switch is invisible.
- **Option B** is only worth it if C fails the proof of concept.
- **Option D** is only worth it if it had to work on Electron 45 without the flag. Not recommended.

### 7.2 How option C works in our compositor

1. Each HyperFrames clip visible at the current instant gets an iframe (the same as in section 6), a child of the compositor's `<canvas>` with `content="drawable"`/`drawable`. Format detection comes ready from `@hyperframes/core/html-in-canvas`.
2. Every frame, the engine computes each clip's local time (`t - start + in`) and seeks its GSAP timeline.
3. On the canvas's `paint` event, the engine copies each iframe into a texture with `texElementSubImage2D`. Today's code, which draws the texture with transform, opacity and chroma, stays the same.
4. Iframes are created a little before the clip shows and dropped after it leaves, as we already do with the video pool.
5. Preview quality at 1, ½ and ¼, as HyperFrames does (`PREVIEW_QUALITY_LEVELS`), for weak machines.
6. If the frame time overflows, that clip switches to the WebM (option A) and shows a discreet warning.

### 7.3 Downsides of option C

- **Chromium version.** The target is only Electron, so we control the version.
  - On Electron 45 we turn on the `CanvasDrawElement` flag (tested).
  - On updating to Electron 46+, the feature's form changes a little (`layoutsubtree` becomes `content="drawable"`). The ready-made detection in `@hyperframes/core/html-in-canvas` covers both.
- **Performance.**
  - Same-origin iframes run on the **same thread** as the editor, so a heavy animation (lots of blur, filters, hundreds of elements) slows the interface.
  - Seeking every frame of several 1080p compositions at once still needs measuring in the proof of concept.
  - *Mitigation:* a limit on live layers, reduced quality and automatic fallback to the WebM.
- **Sync.** In the test, the capture came out at the exact requested instant in 30 of 30 frames (seek → `paint` event → texture). Still to confirm with real compositions.
- **Scale.** The capture comes out at the canvas's scale (inner size ÷ on-screen size). The capture canvas must have the composition's on-screen size or the texture must be larger. That is just an implementation detail, already seen in the test.
- **Security.** For the capture to work, the iframe must be at the editor's own address (content from another origin is not painted). That means HTML downloaded from the internet runs with access to our API's address. *Mitigation:*
  - Require a secret header on the API's mutations that the iframe does not know.
  - A restrictive content security policy on the composition pages.
  - A warning when importing third-party templates.
- **Known capture defects.** HyperFrames keeps a list (`findCaptureDefect`, e.g. back faces in 3D). When there is a defect, that clip uses the WebM.
- **Tests.** The Playwright Chromium installed here is 153. Tests of the live layer run in Electron itself (as the app test already does) or with the flag, and live × render pixel tests need a tolerance.
- **Updating Electron** can break the installers' signing and packaging and bring regressions. It is a separate track.

### 7.4 What changes in the render (option A, which stays)

Measured here (4 cores, no graphics card): a 5 s lower third at 1080p takes **14 s** to render. As a draft (`-q draft`) it takes 12 s, because the time goes into capturing frames in Chrome, not encoding. During the render, HyperFrames opens Chrome processes that load the CPU, so rendering while editing makes editing heavier. That is why the render only runs with the app idle.

**Rule decided by the user:**

- **Render when idle.** With the app still for a few seconds (no input and no edits), the editor renders the animations without an up-to-date video. It uses a single process and pauses at the first input, so it does not weigh on editing; it resumes when the app is idle again.
- **An up-to-date video is preferred in the preview.** The video is the lightest to play. While it does not exist, or once it is stale, the preview shows the animation **live**, without waiting.
- **Any change discards the render.** If any file in the animation's folder changed (HTML, CSS, image, font) or the clip's fields (`vars`): the old video stops being used at once, the preview switches to live in the same frame and a new render joins the idle queue. The render key is the folder fingerprint plus the clip's fields, so each combination of fields has its own video.
- **Inside the sequence, always live**, because that is where editing happens.
- **Export.** If any video is still missing, the export renders what is missing before it starts.
- **Per-animation fallback.** An animation too heavy to run live shows the old video, with a warning that it is outdated, until the new one is ready.
- **Range render** (`--start/--end`). Possible but fragile: a changed property keeps applying until the end. **Left for later.**

### 7.5 Quick test in our Electron 45 (Dec 2026)

Done before Phase 0, with a 1920×1080 iframe (a box with text and shadow moved by script), inside a WebGL2 canvas, on Electron 45.6.1 with the flag:

| Check | Result |
|---|---|
| Feature present without the flag | No |
| Feature present with the flag | Yes (`drawElementImage`, `texElementSubImage2D`, `requestPaint`, `paint` event) |
| Same-server iframe becomes a texture | Yes, the right pixel in the right place |
| Frame captured at the requested instant | 30 of 30 |
| Time per frame, 1080p, software rendering | 16.5 ms (the 60 Hz paint cadence limit) |
| Canvas outside the visible area | Does not paint: the capture canvas must be on screen (it can sit behind the interface) |

With a graphics card there should be more headroom. Real HyperFrames compositions (GSAP, fonts, several at once) were still to be measured in Phase 0.

## 8. Consolidated risks

| Risk | Impact | Likelihood | Mitigation |
|---|---|---|---|
| HyperFrames internal APIs change | Medium | High (0.x) | Pinned version, adapter, contract tests |
| Poor live performance on weak machines | High | Medium | ½/¼ quality, layer limit, fallback to the WebM |
| The Electron 45 flag changes behaviour on update | Medium | Medium | Detection of both forms, test in Electron, WebM as fallback |
| HTML hard to edit visually | Low | High | Read-only, with Claude and code |
| Write conflict with Claude or an outside editor | Medium | Medium | Hash on write, folder watcher, checked undo |
| Visual difference preview × export | Medium | Low | Same engine and runtime, pixel tests |
| Malicious script in a downloaded template | High | Low | Token on the API, CSP, warning on import |
| The sequence interface gets complex | Medium | Medium | Small phases, start read-only |

## 9. Phased plan

Effort: **S** ≈ 1 to 3 days, **M** ≈ 1 week, **L** ≈ 2 weeks or more of focused work.

| Phase | Deliverable | Effort | Done when |
|---|---|---|---|
| **0. Proofs of concept** | Three throwaway PoCs (below) | S | Performance, fidelity and round-trip measured; decision to proceed |
| **1. Live engine on the main timeline** | Flag on Electron 45; serve compositions at the same address; HTML-in-Canvas layer in the compositor with WebM fallback; render when idle, up-to-date video preferred and live until then, a change discards the render; preview quality; compositions' sound through our mixer | M | A Claude edit to the HTML shows on the timeline in under 1 s, without rendering, with sound |
| **2. Read-only sequence** | Double click, breadcrumb, inner timeline (elements, tweens, keyframes), synced preview, "View in context" | M | Navigate and play any animation of ours |
| **3. Editing** | Move and trim elements and tweens; keyframes from the inspector; texts and variables; live preview while dragging; writes that preserve the code; single undo; conflict detection; lint | L | Adjust the lower third's entrance without opening code; minimal HTML diff |
| **4. Instances** | Per-clip `vars` in the JSON (preview and render); "Separate this clip"; nested compositions; sequence duration following the clip | M | Two lower thirds with different names from the same HTML |
| **5. Claude in the sequence** | Chat context with the open sequence, the selected element and the local time; prompt adjustment | S | "Make the title come in slower" changes the right tween |
| **6. Tests, documentation, release** | Round-trip, pixel (live × render) and interface tests; new Playwright; PROJECT-FORMAT, ARCHITECTURE and README | M | Suite green locally and in CI |
| **Parallel track: Electron 46** | Update when the stable version ships (feature on by default) | S to M | Installers working, live layer without the flag |

Phase 1 bonus: **animated subtitles** are HyperFrames compositions too, so they can use the same engine. The preview would show the subtitle exactly as it comes out in the export, instead of today's DOM imitation.

### Phase 0: proofs of concept

1. **Live PoC.**
   - The mechanism was already validated (section 7.5). Still to repeat with **real HyperFrames compositions** (runtime, GSAP, fonts) inside the compositor's canvas.
   - Measure fps with 1, 3 and 5 simultaneous 1080p animations, on a machine with a graphics card.
   - Compare a frame's pixels with the rendered WebM.
2. **Round-trip PoC.** With `@hyperframes/parsers`:
   - Read the tweens of our animations (lower third, subtitles, examples).
   - Change a keyframe and write it.
   - Check that the diff only changes the literal and that the render of everything else comes out identical.
3. **Live editing PoC.** `patch-tween` and `soft-reload` in an iframe of ours, dragging a value, without losing the current time.

**Criteria to proceed:**
- 30 fps with 3 animations at ½ quality on an ordinary machine.
- Minimal diff on our animations.
- Imperceptible visual difference.

**If PoC 1 fails:** Phase 1 becomes the improved option A, and option B is to be evaluated.

## 10. Decisions for you

1. ~~Instances?~~ **Decided: A.** Editing the sequence changes every copy; the **"Separate this clip"** button makes a copy just for that clip.
2. ~~Flag on Electron 45 or wait for 46?~~ **Decided by the test:** the flag on Electron 45 now; Electron 46 comes as a normal update.
3. ~~Our own interface or the embedded Studio?~~ **Decided: our own interface.**
4. ~~Audio out of the first version?~~ **In Phase 1**, through our mixer (section 6.2).
5. ~~When to render?~~ **Decided:** when idle; an up-to-date video is preferred in the preview; any change discards the render and the preview stays live until the new one (section 7.4).

## 11. Sources

- HyperFrames, code and license: <https://github.com/heygen-com/hyperframes>
- npm packages used as reference: `@hyperframes/core`, `@hyperframes/parsers`, `@hyperframes/player`, `@hyperframes/studio` (0.10.25)
- HTML-in-Canvas, proposal and API: <https://github.com/WICG/html-in-canvas>
- Chrome announcement: <https://developer.chrome.com/blog/html-in-canvas>
- Compatibility: <https://github.com/mdn/browser-compat-data/pull/30938> and <https://html-in-canvas.dev/docs/browser-support/>
- Chrome 157: <https://dev.to/leobaniak/html-in-canvas-ships-in-chrome-157-and-the-canvas-finally-holds-real-markup-1kcl>

## 12. The user's decisions (Dec 2026)

- **Animation sound enabled.** The AI can make animations with sound. In the sequence, each element shows on its own layer (`data-track-index`), **audio included**, with a waveform.
- **Every edit in the sequence becomes HTML:** position, size, rotation, opacity, time (start/duration), layer, dissolve (fade in/out as an opacity tween), audio volume and fades. With a tween on the element, the edit becomes a GSAP keyframe at the playhead; without one, it becomes the element's base value.
- **CSS the editor does not understand** is left to the AI (it shows as read-only).
- **No special rule for subtitles:** animated subtitles show for real, with the live engine, in every preview, the transcription screen included (which used to show the subtitle without animation).
- **Subtitles are a special type:** they use the same engine to show for real, but clicking (or double-clicking) a subtitle **does not open the sequence**; it opens the text editing, as before.

## 13. Phase 0 (proof 1) and phase 1: what was done (Dec 2026)

**Done:**
- The `CanvasDrawElement` flag on Electron 45 (`src/electron/main.ts`). The installed Playwright Chromium (158) already has the feature on, in the `content="drawable"` form, so the interface tests exercise the live engine for real; the Electron app test checks it is on.
- `/hf/<asset>/…` serves the animation's folder at the same address (`src/core/hf-live.ts`), with the HyperFrames runtime of the CLI itself (0.10.23, no new dependency), a muted page and a hook for per-clip values (`?vars=` → `window.__hfVariables`).
- Live layer (`web/src/engine/live-layer.ts`). Unlike the sketch in section 7.2, the iframe is not a child of the compositor's canvas: the capture comes out at the scale inner size ÷ CSS size of the canvas, and the preview canvas has another size. Each clip has a 2D capture canvas (CSS size = the composition, inner size = the clip's size in the preview: the "preview quality" of section 7.2, automatic) and the compositor draws it like a video frame. The canvases sit in a 1×1 px box in the corner, behind the interface: tested that this way Chromium paints and captures the whole composition (at opacity 0 the capture comes out empty; off screen it does not paint).
- Render when idle, up-to-date video preferred, a change in the folder discarding the render (a recursive folder watcher), the export rendering what is missing: as in section 7.4 (`src/core/render-policy.ts`). Once ready, the video only replaces the live one when it already shows the right frame (no flicker).
- Real animated subtitles: the preview shows the export's composition (`captionsHtml`) in an iframe over the canvas. It does not need HTML-in-Canvas because subtitles are always the export's top layer; so it works in any browser and in the transcription screen, which no longer has its own rule.

**Measured** (4 cores without a graphics card, software rendering, Electron 45 with xvfb, a machine shared with other processes, load average 3 to 4 during the measurement; a 1080×1920 composition with GSAP, a font, shadows, a gradient and 12 animated elements; a 405×720 preview, automatic capture at 0.375):

| Live animations | Animations only (time per frame while playing) | With the example's 3 videos underneath | No animation (reference) |
|---|---|---|---|
| 1 | 16.7 ms (60 fps) | 32.6 ms | 26.1 ms |
| 3 | 20.1 ms (50 fps) | 49.3 ms | |
| 5 | 31.0 ms (32 fps) | 56.3 ms | |

- With full-resolution capture (1080×1920), 1 animation over the videos took ~67 ms per frame: automatic quality is what makes 3 to 5 animations workable without a graphics card.
- **Fidelity:** full-resolution live capture × the rendered WebM's frame (t = 1 s, 1080×1920, compared with alpha applied): mean difference 0.31 of 255, 0.2% of pixels with a difference above 24. On the preview canvas (282×501), live × video: mean difference 0.06.
- An edit to a file in the folder shows in the preview in 0.8 to 1.1 s (watcher, new fingerprint, reload of the iframe and the runtime).

**Still open from this phase:** automatic fallback to the WebM when the frame time overflows (7.2, item 6) and the capture defect list (`findCaptureDefect`); the secret header on API mutations and the compositions' CSP (7.3, security); measuring on a machine with a graphics card. (The compositions' sound through the mixer and the sequence, phases 2 to 5, were done afterwards.)

## 14. Code editor (Dec 2026)

For what the visual editor does not edit (the lock), the sequence got a code editor next to the preview (the **Code** button or the **E** key): CodeMirror 6 loaded on demand, tabs with the text files of the animation's folder, highlighting for HTML (with embedded CSS and JS), CSS, JS, JSON and Markdown, search, typing undo and auto-indent. Saving is explicit (Ctrl+S), with the "modified" dot. The main HTML is written through the same `PUT /api/sequence/:assetId` as undo, with the hash (one step in the project's Ctrl+Z; the live page follows as with a visual edit); the other files through `PUT /api/sequence/:assetId/file`, confined to the animation's folder, and the preview reloads. A conflict (409) and outside changes with pending edits become a warning with "reload" or "overwrite/keep mine"; without pending edits, the editor follows the new version keeping the cursor. Details in `docs/ARCHITECTURE.md` (Sequences › Code).

## 15. Variables: per-clip texts (Dec 2026)

Done as planned in 4.2: the HTML declares the variables (HyperFrames' native format) and the project clip keeps the values.

- **Creating them in the sequence.** In the sequence inspector, typing `$name` in an element's text (or the "Make variable" button) becomes the `bind-variable` operation (`src/core/hf-edit.ts`): the element gets `data-var-text="name"` and, if the variable does not exist yet, the declaration `{"id":"name","type":"string","label":"Name","default":<the text that was there>}` goes into `data-composition-variables` (on the root element, or on `<html>` if that is where they already are). The text stays inside the element as a fallback. "Remove variable" (`unbind-variable`) removes the attribute, writes the default as fixed text and deletes the declaration when nothing else uses it (another element, `var(--name)` in CSS, a script that reads the variables). Both are minimal splices in the HTML, like the other operations, and join Ctrl+Z. Texts Claude already bound with `data-var-text` show as variables, with the `$name` badge in the layers and the inspector.
- **Per-clip values.** `clips[].variables` (id → string, number or boolean; `setClipVariable` in `src/core/edit.ts`). The server sends each animation's declarations in the snapshot (`media[id].hyperframes.variables`, read by `declaredVariables` in `src/core/hf-variables.ts`). The project inspector shows "Texts / Variables": one field per variable by type (text, number, color, checkbox, list), the default as a hint and a button back to the default. Typing updates the preview at once (a transient edit) and becomes an undo step after a short pause or on leaving the field.
- **Preview.** The live page (`/hf/<assetId>/…`) receives the clip's values on load (`?vars=`, read by the runtime as `window.__hfVariables`) and, afterwards, through `window.__chrisSetVariables` (injected in `src/core/hf-live.ts`): it reapplies `data-var-text`, `data-var-src` and the `--id` properties without reloading, and the live layer captures the frame again. When a script of the composition reads the variables itself (`getVariables`), the page reloads with the new values (the previous version stays on screen until the new one is ready). Each clip has its own page, so two clips of the same animation show different texts.
- **Background render: decision.** Still one WebM per animation, with the defaults. A clip with values different from the defaults always shows live in the preview (re-rendering on every typed letter is not worth it). Without HTML-in-Canvas (or if the page fails), the preview falls back to the defaults' WebM.
- **Export and drafts.** `src/render/render.ts` renders each clip with its own values with `--variables-file` (a JSON next to the output file, absolute path) into a file of its own: `.chris-cache/hyperframes/<animation>-<version>-v<hash of the values>.webm` (`proxyPath` with the values; the hash is `valuesKey`, from `src/core/content-key.ts`). Clips with the same values share the file; only values different from the defaults count. `test/preview.test.ts` compares the live preview with the render of a clip with a variable, pixel by pixel.
- **Animated subtitles** (`captionsHtml`) do not use variables and did not change.
