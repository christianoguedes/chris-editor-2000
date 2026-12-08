/**
 * Preview of the animated subtitles ("palavra"): the exact HyperFrames
 * composition the render uses (src/core/captions.ts) in an iframe over the
 * canvas, its GSAP timeline sought to the playhead on every frame.
 */
import { animatedCaptions, captionFontFaces, captionsHtml, tarjaSpans, CAPTIONS_COMPOSITION } from "../../../src/core/captions.js";
import type { ResolvedTimeline } from "../../../src/core/timeline.js";
import { frameSize, type Project } from "../../../src/schema/project.js";

interface Seekable {
  seek(t: number, suppressEvents?: boolean): unknown;
}

export class CaptionsLayer {
  private frame: HTMLIFrameElement;
  private html = "";
  private last = -1;
  private project: Project | null = null;

  constructor(host: HTMLElement) {
    this.frame = document.createElement("iframe");
    this.frame.className = "captions-layer";
    this.frame.setAttribute("aria-hidden", "true");
    this.frame.tabIndex = -1;
    Object.assign(this.frame.style, {
      position: "absolute",
      left: "0",
      top: "0",
      border: "0",
      background: "transparent",
      transformOrigin: "0 0",
      pointerEvents: "none",
      zIndex: "2",
      display: "none",
    } as Partial<CSSStyleDeclaration>);
    this.frame.addEventListener("load", () => (this.last = -1));
    host.appendChild(this.frame);
  }

  /** True when the project's subtitles are animated (the static layer then hides). */
  get active(): boolean {
    return !!this.project && animatedCaptions(this.project);
  }

  setProject(p: Project, tl: ResolvedTimeline | null, fontUrls: string[]): void {
    this.project = p;
    if (!animatedCaptions(p)) {
      this.frame.style.display = "none";
      return;
    }
    const fonts = captionFontFaces(
      p.subtitles.style.fontFamily,
      "/assets/fonts/",
      fontUrls.map((url) => ({ url, name: decodeURIComponent(url.split("/").pop() ?? "") })),
    );
    const html = captionsHtml(p, {
      duration: Math.max(tl?.duration ?? 0, ...p.subtitles.items.map((i) => i.end)) + 1,
      tarjas: tl ? tarjaSpans(tl.clips) : [],
      gsapUrl: "/assets/gsap.min.js",
      fonts: fonts.map((f) => ({ ...f, url: new URL(f.url, location.href).href })),
    });
    this.frame.style.display = "";
    if (html !== this.html) {
      this.html = html;
      this.last = -1;
      this.frame.srcdoc = html;
    }
  }

  layout(displayW: number, displayH: number): void {
    if (!this.project) return;
    const { width, height } = frameSize(this.project);
    Object.assign(this.frame.style, {
      width: `${width}px`,
      height: `${height}px`,
      transform: `scale(${displayW / width}, ${displayH / height})`,
    });
  }

  update(t: number): void {
    if (!this.active || Math.abs(t - this.last) < 1e-4) return;
    const tl = (this.frame.contentWindow as (Window & { __timelines?: Record<string, Seekable> }) | null)?.__timelines?.[CAPTIONS_COMPOSITION];
    if (!tl) return;
    tl.seek(t, false);
    this.last = t;
  }
}
