const TRANSITION_MS = 800; // a bit longer than the section transition

/**
 * Third-party embeds (Spotify, Google Maps) are heavy. They load only once their
 * section is on screen and the scroll transition has finished, so they never
 * compete with the animation.
 */
export function deferEmbeds(): void {
  const frames = document.querySelectorAll<HTMLIFrameElement>("iframe[data-src]");
  if (!("IntersectionObserver" in window)) {
    frames.forEach((frame) => (frame.src = frame.dataset.src!));
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const frame = entry.target as HTMLIFrameElement;
        observer.unobserve(frame);
        setTimeout(() => (frame.src = frame.dataset.src!), TRANSITION_MS);
      }
    },
    { threshold: 0.6 },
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
