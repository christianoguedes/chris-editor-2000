/**
 * One audio player for pre-listening (catalog tracks streamed through the
 * local server, music in the recursos folder). Starting one stops the other.
 */
type Listener = () => void;

const audio = new Audio();
audio.preload = "none";
let current: { key: string; title: string } | null = null;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());
for (const ev of ["play", "pause", "ended", "timeupdate", "loadedmetadata", "waiting", "playing", "error"]) audio.addEventListener(ev, emit);

export const player = {
  audio,
  on(l: Listener): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  get key(): string | null {
    return current?.key ?? null;
  },
  get title(): string {
    return current?.title ?? "";
  },
  playing(key: string): boolean {
    return current?.key === key && !audio.paused;
  },
  loading(key: string): boolean {
    return current?.key === key && !audio.paused && audio.readyState < 3;
  },
  /** Plays `url` (or pauses it if it is the one playing). */
  toggle(key: string, url: string, title: string): void {
    if (current?.key === key) {
      if (audio.paused) void audio.play().catch(() => {});
      else audio.pause();
      return;
    }
    current = { key, title };
    audio.src = url;
    void audio.play().catch(() => {});
    emit();
  },
  stop(): void {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    current = null;
    emit();
  },
};
