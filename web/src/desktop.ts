/** Bridge to the desktop app (Electron preload, see electron/preload.cjs); undefined in a browser. */
export interface DesktopBridge {
  pickFolder(start?: string): Promise<string | null>;
  pickFiles(opts: { title?: string; filters?: { name: string; extensions: string[] }[]; multi?: boolean }): Promise<string[]>;
  openProject(): Promise<void>;
  newProject(): Promise<void>;
  showInFolder(path: string): Promise<void>;
  onMenu(fn: (cmd: string) => void): void;
}

declare global {
  interface Window {
    chrisDesktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = window.chrisDesktop;
