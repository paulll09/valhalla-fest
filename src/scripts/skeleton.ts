const MAX_WAIT_MS = 6000; // never leave a skeleton spinning forever

function isLoaded(media: Element): boolean {
  if (media instanceof HTMLImageElement) return media.complete && media.naturalWidth > 0;
  if (media instanceof HTMLVideoElement) return media.readyState >= 2;
  return false; // iframes: wait for their load event
}

/** Marks every [data-skeleton] as ready once the media inside it has loaded. */
export function initSkeletons(): void {
  document.querySelectorAll<HTMLElement>("[data-skeleton]").forEach((box) => {
    // Only direct media (or a direct <picture>) belongs to the skeleton; nested logos do not.
    const media = box.querySelector(":scope > :is(img, video, iframe), :scope > picture > img");
    const ready = () => box.classList.add("is-ready");
    if (!media || isLoaded(media)) return ready();

    if (media instanceof HTMLIFrameElement) {
      // Deferred iframes start empty (about:blank also fires load): count only the real page.
      media.addEventListener("load", () => {
        if (media.src && !media.src.startsWith("about:")) ready();
      });
      return;
    }
    media.addEventListener(media instanceof HTMLVideoElement ? "loadeddata" : "load", ready, { once: true });
    media.addEventListener("error", ready, { once: true });
    setTimeout(ready, MAX_WAIT_MS);
  });
}
