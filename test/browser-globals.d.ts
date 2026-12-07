// Shape of the automation hook exposed by the UI (web/src/main.ts), for page.evaluate() in tests.
interface Window {
  chrisEditor: {
    engine: { seek(t: number): void; play(): void; pause(): void };
    seek(t: number): Promise<void>;
    state(): { time: number; duration: number; playing: boolean; clips: number };
  };
}
