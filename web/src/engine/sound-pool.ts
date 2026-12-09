/**
 * The sounds inside HyperFrames animations, played by the preview as virtual
 * audio sources of their clip: one hidden <audio> per sound that is playing
 * now or starts soon, following the master clock like the VideoPool does.
 *
 * The volume is the clip's (keyframes, fades, dissolves, mute) times the
 * sound's own `data-volume` and fades. The browser caps an element's volume
 * at 1, as for any other clip in the preview; the export goes up to the real
 * gain.
 */
import { clipSoundGainAt, clipSounds, compositionTimeAt, soundSourceTime } from "../../../src/core/composition-audio.js";
import type { ResolvedClip } from "../../../src/core/timeline.js";

const LOOKAHEAD = 2.0;
const HARD_DRIFT = 0.15;

interface Slot {
  el: HTMLAudioElement;
  url: string;
  seekingTo: number | null;
}

export class SoundPool {
  private slots = new Map<string, Slot>();

  constructor(private readonly container: HTMLElement) {}

  /** Keeps the elements in step with the clock. Call once per animation frame. */
  sync(clips: ResolvedClip[], t: number, playing: boolean): void {
    const wanted = new Set<string>();
    for (const c of clips) {
      if (!c.audible || !c.source.sounds?.length) continue;
      for (const cs of clipSounds(c)) {
        const url = cs.sound.url;
        if (!url) continue;
        const active = t >= cs.start && t < cs.end;
        const upcoming = !active && cs.start > t && cs.start - t <= LOOKAHEAD;
        if (!active && !upcoming) continue;
        const key = `${c.clip.id}#${cs.index}`;
        wanted.add(key);
        const slot = this.slotFor(key, url);
        const el = slot.el;
        const s = cs.sound;
        el.loop = s.loop;
        el.volume = Math.max(0, Math.min(1, clipSoundGainAt(c, s, Math.max(t, cs.start))));
        const target = soundSourceTime(s, compositionTimeAt(c, active ? t : cs.start));
        if (!active || !playing) {
          if (!el.paused) el.pause();
          this.seek(slot, target);
          continue;
        }
        if (el.paused) {
          this.seek(slot, target);
          el.playbackRate = s.rate;
          void el.play().catch(() => {
            /* autoplay blocked: nothing to hear until the person interacts */
          });
        } else {
          const drift = el.currentTime - target;
          if (Math.abs(drift) > HARD_DRIFT * s.rate) {
            this.seek(slot, target);
            el.playbackRate = s.rate;
          } else {
            el.playbackRate = s.rate * Math.min(1.05, Math.max(0.95, 1 - drift * 0.5));
          }
        }
      }
    }
    for (const [key, slot] of this.slots) if (!wanted.has(key)) this.release(key, slot);
  }

  /** Sounds loaded now (clip id # sound index), for tests and debugging. */
  get keys(): string[] {
    return [...this.slots.keys()];
  }

  destroy(): void {
    for (const [key, slot] of this.slots) this.release(key, slot);
  }

  private slotFor(key: string, url: string): Slot {
    let s = this.slots.get(key);
    if (s && s.url !== url) {
      s.el.src = url;
      s.url = url;
      s.seekingTo = null;
    }
    if (!s) {
      const el = document.createElement("audio");
      el.preload = "auto";
      el.crossOrigin = "anonymous";
      el.dataset.sound = key;
      el.src = url;
      this.container.appendChild(el);
      const slot: Slot = { el, url, seekingTo: null };
      el.addEventListener("seeked", () => (slot.seekingTo = null));
      this.slots.set(key, slot);
      s = slot;
    }
    return s;
  }

  private seek(s: Slot, target: number): void {
    const el = s.el;
    if (s.seekingTo !== null && Math.abs(s.seekingTo - target) < 0.02) return;
    if (s.seekingTo === null && Math.abs(el.currentTime - target) < 0.02 && el.readyState >= 1) return;
    s.seekingTo = target;
    el.currentTime = target;
  }

  private release(key: string, s: Slot): void {
    s.el.pause();
    s.el.removeAttribute("src");
    s.el.load();
    s.el.remove();
    this.slots.delete(key);
  }
}
