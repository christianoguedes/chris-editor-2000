/**
 * Bridge between the pages (editor and start screen) and the desktop app.
 * Exposed as window.chrisDesktop (see web/src/desktop.ts).
 */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("chrisDesktop", {
  pickFolder: (start?: string): Promise<string | null> => ipcRenderer.invoke("pick-folder", start),
  pickFiles: (o: { title?: string; filters?: { name: string; extensions: string[] }[]; multi?: boolean }): Promise<string[]> =>
    ipcRenderer.invoke("pick-files", o),
  openProject: (): Promise<void> => ipcRenderer.invoke("open-project"),
  newProject: (): Promise<void> => ipcRenderer.invoke("new-project"),
  openRecent: (file: string): Promise<void> => ipcRenderer.invoke("open-recent", file),
  recent: (): Promise<string[]> => ipcRenderer.invoke("recent"),
  showInFolder: (file: string): Promise<void> => ipcRenderer.invoke("show-in-folder", file),
  version: (): Promise<string> => ipcRenderer.invoke("version"),
  strings: (): Promise<{ locale: string; messages: Record<string, string> }> => ipcRenderer.invoke("strings"),
  driveImport: (): Promise<void> => ipcRenderer.invoke("drive-import"),
  showStart: (): Promise<void> => ipcRenderer.invoke("show-start"),
  finishOnboarding: (): Promise<void> => ipcRenderer.invoke("finish-onboarding"),
  onMenu: (fn: (cmd: string) => void): void => {
    ipcRenderer.on("menu", (_e, cmd: string) => fn(cmd));
  },
});
