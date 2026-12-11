# Command line

[← Guide](README.md) · [README](../../README.md)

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
| `init <project.chris \| folder> [--aspect 9:16\|4:5\|1:1\|16:9] [--fps 30]` | Creates an empty project with 3 tracks |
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
