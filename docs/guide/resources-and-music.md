# Resources and music

[← Guide](README.md) · [README](../../README.md)

The left column has three tabs: **Media** (the project's files), **Resources** and **Music**.

![Resources tab](../screenshots/resources.png)

**Resources** is a folder of yours, the same for every project: by default `Documents\ChrisCut\Resources` (named in the app's language: `Recursos`, `素材`; an existing one is used whatever its language) (change it with `serve --recursos D:\my-folder` or the `CHRISCUT_RECURSOS` variable). It has four subfolders; put files in them from the file manager, with each category's "+ Add…", by dragging files onto the category, or with the ☆ of an item in the Media tab. **Use** puts each type in the right place (you can also drag to the timeline):

| Category | What "Use" does |
|---|---|
| **Transitions** (videos with a green, blue or magenta background) | "Transitions" track, centered on the cut nearest the cursor, with chroma key (blue/magenta if the file name says so) |
| **Logos** (PNG with transparency) | "Logos" track on top, top-right corner, ~22% of the width, for the whole video |
| **Intros and outros** | **Start** pushes the edit (and the subtitles) later; **End** places it after the last clip |
| **Music** | "Music" track, from the start, 30% volume and a 2 s fade out |

![Music tab](../screenshots/music.png)

**Music** searches background tracks in public catalogs. Nothing is downloaded until you ask:

- **Kevin MacLeod** (incompetech.com): ~1,400 tracks made for video, with genre, mood, duration and sort filters. **CC BY 4.0** license: you can use them, including in monetized videos, **with credit**.
- **Openverse**: thousands of Creative Commons tracks (Jamendo and others). Each track has its own license; those marked **NC** (orange) can't be used commercially; check "Commercial use" to hide them. Without an account, Openverse limits searches per minute; if the warning appears, wait the seconds shown.
- **▶ listens before downloading**: the audio streams from the catalog, nothing is saved. **Download and use** saves it in `Resources\Music` and puts it in the video; **⬇** only downloads. A track already downloaded shows "✓ downloaded" and isn't downloaded again.
- The credit the license asks for is kept with the file and in the project. The **Credits** button (Media tab) gathers the credits of everything in the edit, ready to copy into the video description.
- If your network uses a proxy, set `HTTPS_PROXY` before opening the editor.
