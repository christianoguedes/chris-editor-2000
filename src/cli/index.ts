#!/usr/bin/env node
/**
 * chriscut — command line for people and AI agents.
 * Run `chriscut help` for the list of commands.
 */
import { readFile, writeFile } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { spawn } from "node:child_process";
import { ProbeCache, probe } from "../core/probe.js";
import { assetIdFor, loadProject, portablePath, probeAssets, projectFileName, saveProject, newProject } from "../core/project-io.js";
import { ensureProxy } from "../core/proxy.js";
import { parseSrt } from "../core/srt.js";
import { ProjectValidationError, projectJsonSchema, type ProjectInput } from "../schema/project.js";
import { commandLine, prepareRender, render } from "../render/render.js";
import { resolveTimeline } from "../core/timeline.js";

const HELP = `chriscut — motor de edição (fase 2: preview no navegador)

Uso: chriscut <comando> [opções]

  init <projeto.chris | pasta> [--aspect 9:16|16:9] [--fps 30] [--name "..."]
        Cria um projeto vazio com 3 trilhas (v1 base, v2 meio, v3 topo).
        Com uma pasta (ou um nome sem extensão), cria "<nome>.chris" nela.
  import <projeto.chris> <arquivos...>
        Adiciona arquivos como assets (id gerado pelo nome do arquivo).
  srt <projeto.chris> <legenda.srt>
        Importa as legendas de um .srt para o projeto (substitui as atuais).
  validate <projeto.chris>
        Valida o projeto e mostra duração, clipes e avisos.
  probe <arquivo>
        Mostra as informações de mídia de um arquivo (JSON).
  proxy <projeto.chris>
        Gera os proxies de preview (480p) de todos os vídeos do projeto.
  render <projeto.chris> [-o saida.mp4] [--draft] [--from s] [--to s] [--keep-temp] [--equilibrado] [--cpu]
        Renderiza. --draft usa os proxies em ~480p (rápido, para conferência).
        --from/--to renderizam só um trecho (em segundos).
        --equilibrado usa só metade dos núcleos, com prioridade baixa (o computador
        continua usável); o padrão é o máximo. --cpu codifica pelo processador em vez
        da placa de vídeo (por padrão a placa é usada quando existe uma que funcione).
  snapshot <projeto.chris> <segundos> [-o quadro.png] [--draft]
        Salva um quadro do vídeo final naquele instante (para conferir a edição).
  plan <projeto.chris> [--draft]
        Mostra o comando ffmpeg e o grafo de filtros sem renderizar.
  serve <projeto.chris> [--port 4800] [--host 127.0.0.1] [--open] [--recursos pasta]
        Abre o editor: servidor local + interface no navegador (http://127.0.0.1:4800).
        --open abre o navegador automaticamente.
        --recursos escolhe a pasta de recursos (transições, logos, vinhetas, músicas);
        padrão: Documentos/ChrisCut/Recursos.
  setup [--port 4801] [--open]
        Configuração inicial no navegador: assistentes de IA (baixar, entrar, chaves),
        transcrição, desempenho e pastas.
  schema [--out arquivo.json]
        Imprime o JSON Schema do arquivo do projeto (.chris).

O arquivo do projeto é um JSON com a extensão .chris. Nos comandos, dá para passar
também a pasta do projeto ou um project.json antigo (continua abrindo, com o mesmo nome).

Variáveis: CHRIS_FFMPEG / CHRIS_FFPROBE = caminho do ffmpeg/ffprobe.
           CHRISCUT_RECURSOS = pasta de recursos. HTTPS_PROXY = proxy para os catálogos de música.
`;

function openBrowser(url: string): void {
  const cmd = process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

function bar(f: number, stage: string): void {
  const w = 30;
  const n = Math.round(f * w);
  process.stderr.write(`\r${stage.padEnd(8)} [${"#".repeat(n)}${".".repeat(w - n)}] ${(f * 100).toFixed(0).padStart(3)}%`);
}

async function main(argv: string[]): Promise<void> {
  const [cmd, ...rest] = argv;
  const { values: o, positionals: pos } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      aspect: { type: "string" },
      fps: { type: "string" },
      name: { type: "string" },
      output: { type: "string", short: "o" },
      out: { type: "string" },
      draft: { type: "boolean" },
      equilibrado: { type: "boolean" },
      cpu: { type: "boolean" },
      "keep-temp": { type: "boolean" },
      port: { type: "string" },
      host: { type: "string" },
      json: { type: "boolean" },
      open: { type: "boolean" },
      from: { type: "string" },
      to: { type: "string" },
      recursos: { type: "string" },
    },
  });

  const need = (i: number, what: string) => pos[i] ?? fail(`faltou ${what}. Veja: chriscut help`);

  switch (cmd) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return;

    case "schema": {
      const text = JSON.stringify(projectJsonSchema(), null, 2) + "\n";
      if (o.out) await writeFile(o.out, text);
      else process.stdout.write(text);
      return;
    }

    case "init": {
      let file = path.resolve(need(0, "o caminho do projeto (ex.: \"Meu vídeo.chris\")"));
      // A folder (existing, or a name without extension) gets "<folder name>.chris".
      if ((existsSync(file) && statSync(file).isDirectory()) || !path.extname(file)) file = path.join(file, projectFileName(o.name ?? path.basename(file)));
      if (existsSync(file)) fail(`${file} já existe`);
      const aspect = (o.aspect ?? "9:16") as "9:16" | "16:9";
      if (aspect !== "9:16" && aspect !== "16:9") fail("--aspect deve ser 9:16 ou 16:9");
      // Named after the .chris file ("Meu vídeo.chris" → "Meu vídeo"), or the folder of a project.json.
      const name = o.name ?? (path.extname(file).toLowerCase() === ".chris" ? path.basename(file, path.extname(file)) : path.basename(path.dirname(file)));
      await saveProject(file, newProject(name, aspect, o.fps ? Number(o.fps) : 30));
      console.log(`criado ${file}`);
      return;
    }

    case "import": {
      const file = need(0, "o arquivo do projeto (.chris)");
      const files = pos.slice(1);
      if (!files.length) fail("informe ao menos um arquivo");
      const lp = await loadProject(file);
      const taken = new Set(lp.project.assets.map((a) => a.id));
      for (const f of files) {
        const info = await probe(f);
        const id = assetIdFor(f, taken);
        taken.add(id);
        lp.project.assets.push({ id, type: info.kind, path: portablePath(lp.dir, f) });
        console.log(
          `+ ${id}  (${info.kind}${info.kind !== "audio" ? ` ${info.width}x${info.height}` : ""}${info.duration ? ` ${info.duration.toFixed(2)}s` : ""})`,
        );
      }
      await saveProject(lp.file, lp.project);
      return;
    }

    case "srt": {
      const file = need(0, "o arquivo do projeto (.chris)");
      const srt = need(1, "o arquivo .srt");
      const lp = await loadProject(file);
      const items = parseSrt(await readFile(srt, "utf8"));
      lp.project.subtitles.items = items;
      lp.project.subtitles.source = portablePath(lp.dir, srt);
      await saveProject(lp.file, lp.project);
      console.log(`${items.length} legendas importadas`);
      return;
    }

    case "probe": {
      console.log(JSON.stringify(await probe(need(0, "o arquivo")), null, 2));
      return;
    }

    case "validate": {
      const lp = await loadProject(need(0, "o arquivo do projeto (.chris)"));
      const media = await probeAssets(lp);
      const tl = resolveTimeline(lp.project, media);
      if (o.json) {
        console.log(JSON.stringify({ ok: true, duration: tl.duration, width: tl.width, height: tl.height, clips: tl.clips.length, warnings: tl.warnings }, null, 2));
        return;
      }
      console.log(`ok — ${tl.width}x${tl.height} @ ${tl.fps}fps, ${tl.duration.toFixed(2)}s, ${tl.clips.length} clipes, ${lp.project.subtitles.items.length} legendas`);
      for (const [id, m] of media) if (m.hdr) console.log(`"${id}" é HDR: convertido para SDR (BT.709) no preview e no render`);
      for (const w of tl.warnings) console.log(`aviso: ${w}`);
      return;
    }

    case "proxy": {
      const lp = await loadProject(need(0, "o arquivo do projeto (.chris)"));
      const media = await probeAssets(lp);
      for (const [id, info] of media) {
        if (info.kind !== "video") continue;
        const out = await ensureProxy(lp.dir, info, (p) => bar(p, id.slice(0, 8)));
        process.stderr.write("\n");
        console.log(`${id} → ${path.relative(process.cwd(), out!)}`);
      }
      return;
    }

    case "plan": {
      const lp = await loadProject(need(0, "o arquivo do projeto (.chris)"));
      const { plan, workDir } = await prepareRender(lp, { draft: o.draft });
      console.log(`# executar a partir de: ${workDir}\n# (graph.txt e subs.ass são gravados lá pelo render)\n`);
      console.log(commandLine(plan));
      console.log("\n# graph.txt\n" + plan.filterGraph);
      if (plan.ass) console.log("# subs.ass\n" + plan.ass);
      for (const w of plan.warnings) console.log(`aviso: ${w}`);
      return;
    }

    case "render": {
      const lp = await loadProject(need(0, "o arquivo do projeto (.chris)"));
      const t0 = Date.now();
      const r = await render(lp, {
        output: o.output,
        draft: o.draft,
        keepTemp: o["keep-temp"],
        performance: o.equilibrado ? "balanced" : "max",
        acceleration: o.cpu ? "cpu" : "gpu",
        range: o.from || o.to ? { start: Number(o.from ?? 0), end: Number(o.to ?? Infinity) } : undefined,
        probeCache: new ProbeCache(),
        onProgress: (p, stage) => bar(p, stage),
      });
      process.stderr.write("\n");
      for (const w of r.warnings) console.log(`aviso: ${w}`);
      if (r.encoder !== "libx264") console.log(`codificado pela placa de vídeo (${r.encoder})`);
      console.log(`✔ ${r.output}  (${r.width}x${r.height}, ${r.duration.toFixed(2)}s, em ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      return;
    }

    case "snapshot": {
      const lp = await loadProject(need(0, "o arquivo do projeto (.chris)"));
      const t = Number(need(1, "o instante em segundos"));
      if (!Number.isFinite(t) || t < 0) fail("instante inválido");
      const r = await render(lp, { output: o.output, draft: o.draft, still: true, range: { start: t, end: t + 1 }, probeCache: new ProbeCache() });
      for (const w of r.warnings) console.log(`aviso: ${w}`);
      console.log(`✔ ${r.output}`);
      return;
    }

    case "serve": {
      const { startServer } = await import("../server/server.js");
      const file = need(0, "o arquivo do projeto (.chris)");
      const srv = await startServer({ projectFile: file, port: Number(o.port ?? 4800), host: o.host ?? "127.0.0.1", recursosDir: o.recursos });
      if (o.open) openBrowser(srv.url);
      return;
    }

    case "setup": {
      const { startSetupServer } = await import("../server/setup-server.js");
      const { UserSettings } = await import("../server/settings.js");
      const srv = await startSetupServer({ settings: await new UserSettings().load(), port: Number(o.port ?? 4801), openExternal: openBrowser });
      console.log(`Configuração inicial: ${srv.url}/onboarding.html`);
      if (o.open) openBrowser(`${srv.url}/onboarding.html`);
      return;
    }

    default:
      fail(`comando desconhecido "${cmd}". Veja: chriscut help`);
  }
}

main(process.argv.slice(2)).catch((e: unknown) => {
  if (e instanceof ProjectValidationError) fail(e.message);
  fail(`erro: ${(e as Error).message}`);
});
