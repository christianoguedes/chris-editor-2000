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
    // drive.html: "Abrir do Google Drive" on the desktop app's start screen.
    rollupOptions: { input: { main: path.resolve(import.meta.dirname, "web", "index.html"), drive: path.resolve(import.meta.dirname, "web", "drive.html") } },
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
