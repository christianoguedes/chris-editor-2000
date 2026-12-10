import path from "node:path";
import { defineConfig } from "vite";

// The browser UI lives in web/. In development run the API server
// (`npm run dev -- serve <project.json>`) and `npm run web:dev` side by side.
export default defineConfig({
  root: "web",
  base: "./",
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
    sourcemap: true,
    target: "es2022",
    // The sequence editor loads the HyperFrames parsers (~630 kB) in a chunk of their own, on demand.
    chunkSizeWarningLimit: 800,
    // drive.html: "Abrir do Google Drive" on the desktop app's start screen; onboarding.html: the first-run setup.
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, "web", "index.html"),
        drive: path.resolve(import.meta.dirname, "web", "drive.html"),
        onboarding: path.resolve(import.meta.dirname, "web", "onboarding.html"),
      },
    },
  },
  resolve: {
    // linkedom (inside the HyperFrames parsers the sequence editor uses) tries the optional
    // native "canvas" package first: in the browser it gets its own shim.
    alias: [{ find: /^canvas$/, replacement: path.resolve(import.meta.dirname, "node_modules", "linkedom", "commonjs", "canvas-shim.cjs") }],
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:4800", ws: true },
      "/media": "http://127.0.0.1:4800",
      "/drive-picker": "http://127.0.0.1:4800",
    },
  },
});
