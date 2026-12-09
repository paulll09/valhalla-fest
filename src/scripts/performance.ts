const IDLE_TIMEOUT_MS = 1500; // upper bound when the main thread never goes idle

/** Runs work when the browser is idle (e.g. after a scroll transition), with a fallback. */
function whenIdle(work: () => void): void {
  if ("requestIdleCallback" in window) window.requestIdleCallback(work, { timeout: IDLE_TIMEOUT_MS });
  else setTimeout(work, 200);
}

/**
 * Third-party embeds (Spotify, Google Maps) are heavy and slow to boot. They start
 * loading one screen before their section arrives, during idle time, so they are
 * ready when the visitor gets there without competing with the scroll animation.
 */
export function deferEmbeds(): void {
  const frames = document.querySelectorAll<HTMLIFrameElement>("iframe[data-src]");
  const load = (frame: HTMLIFrameElement) => whenIdle(() => (frame.src = frame.dataset.src!));
  if (!("IntersectionObserver" in window)) {
    frames.forEach(load);
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        load(entry.target as HTMLIFrameElement);
      }
    },
    { rootMargin: "100% 0px" },
  );
  frames.forEach((frame) => observer.observe(frame));
}

/** Background videos stop decoding while they are off screen. */
export function pauseOffscreenVideos(): void {
  if (!("IntersectionObserver" in window)) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const video = entry.target as HTMLVideoElement;
      // Only resume videos that were started (have a src); never start one here.
      if (entry.isIntersecting && !reduced && video.currentSrc) video.play().catch(() => {});
      else video.pause();
    }
  });
  document.querySelectorAll<HTMLVideoElement>("video[data-src]").forEach((v) => observer.observe(v));
}

/**
 * Pinch zoom fights full-screen section scrolling, so it is disabled.
 * CSS `touch-action: pan-y` covers modern browsers; iOS Safari also needs its
 * proprietary gesture events cancelled. No touchmove listener on purpose: a
 * non-passive one would make every scroll wait for the main thread.
 */
export function preventPinchZoom(): void {
  const cancel = (event: Event) => event.preventDefault();
  document.addEventListener("gesturestart", cancel, { passive: false });
  document.addEventListener("gesturechange", cancel, { passive: false });
}
