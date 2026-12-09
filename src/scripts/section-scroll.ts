import type Lenis from "lenis";
import "lenis/dist/lenis.css";

const DURATION = 0.7; // seconds per section transition
const QUIET_MS = 150; // input silence required before the next transition (absorbs trackpad inertia)
const TOUCH_THRESHOLD = 40; // px of finger travel needed to change section
const EDGE = 2; // px tolerance when comparing scroll positions

// Responds instantly, then glides to a soft stop.
const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4);

/**
 * Desktop full-screen section scrolling: one wheel step or key press moves to the
 * next `.snap` section with an eased animation. Sections taller than the screen
 * scroll freely until their edge. Without JS, or with reduced motion, the native
 * CSS scroll snap in global.css applies instead (also on every touch screen).
 */
export async function initSectionScroll(): Promise<void> {
  const sections = [...document.querySelectorAll<HTMLElement>(".snap")];
  if (sections.length < 2) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // Touch screens use the native CSS scroll snap (global.css): it runs off the main thread,
  // so it stays smooth even in in-app browsers (Instagram) and low-end phones.
  if (window.matchMedia("(hover: none) and (pointer: coarse)").matches) return;

  // Loaded only where it is used (desktop), so phones never download it.
  const { default: LenisClass } = await import("lenis");

  let animating = false;
  let lastInputAt = 0;
  let touchTravel = 0;

  const lenis: Lenis = new LenisClass({
    duration: DURATION,
    easing: easeOutQuart,
    syncTouch: true,
    gestureOrientation: "vertical",
    autoRaf: true,
    virtualScroll: handleInput,
  });
  document.documentElement.classList.add("smooth-sections");

  function currentIndex(y: number): number {
    let index = 0;
    sections.forEach((section, i) => {
      if (section.offsetTop <= y + EDGE) index = i;
    });
    return index;
  }

  function goTo(section: HTMLElement) {
    animating = true;
    touchTravel = 0;
    lenis.scrollTo(section, {
      duration: DURATION,
      easing: easeOutQuart,
      force: true,
      onComplete: waitForQuiet,
    });
  }

  function waitForQuiet() {
    if (performance.now() - lastInputAt >= QUIET_MS) animating = false;
    else setTimeout(waitForQuiet, 60);
  }

  /** Returns true to let Lenis scroll freely, false to swallow the input. */
  function handleInput(data: { deltaX: number; deltaY: number; event: WheelEvent | TouchEvent }) {
    const allow = decide(data);
    // Only cancel movement (wheel / finger drag). Cancelling touchstart or touchend
    // would stop the browser from turning a tap into a click.
    const isMovement = data.event.type === "wheel" || data.event.type === "touchmove";
    if (!allow && isMovement && data.event.cancelable) data.event.preventDefault();
    return allow;
  }

  function decide({ deltaX, deltaY, event }: { deltaX: number; deltaY: number; event: WheelEvent | TouchEvent }): boolean {
    // Two-finger gestures (pinch) never move sections.
    if ("touches" in event && event.touches.length > 1) return false;
    // Horizontal gestures are left to the browser.
    if (Math.abs(deltaX) > Math.abs(deltaY)) return true;
    // Page stays still behind the open menu.
    if (document.documentElement.classList.contains("menu-open")) return false;
    // Touch: only finger movement counts, not the inertia Lenis emits on release.
    if (event.type.startsWith("touch") && event.type !== "touchmove") return false;
    lastInputAt = performance.now();
    if (animating) return false;

    const direction = Math.sign(deltaY);
    if (direction === 0) return true;

    const y = lenis.scroll;
    const index = currentIndex(y);
    const section = sections[index];
    const top = section.offsetTop;
    const bottom = top + section.offsetHeight;

    // Tall section: scroll inside it until its edge.
    if (direction > 0 && y + window.innerHeight < bottom - EDGE) return true;
    if (direction < 0 && y > top + EDGE) {
      if (section.offsetHeight > window.innerHeight + EDGE) return true;
    }

    if (event.type === "touchmove") {
      touchTravel += deltaY;
      if (Math.abs(touchTravel) < TOUCH_THRESHOLD) return false;
    }

    const target = direction > 0 ? sections[index + 1] : y > top + EDGE ? section : sections[index - 1];
    if (target) goTo(target);
    return false;
  }

  window.addEventListener("touchend", () => (touchTravel = 0), { passive: true });

  // In-page links (e.g. "Comprar entradas" -> #fechas) use the same eased transition.
  document.addEventListener("click", (event) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link || link.hash.length < 2) return;
    const target = document.querySelector<HTMLElement>(link.hash);
    if (!target) return;
    event.preventDefault();
    const section = target.closest<HTMLElement>(".snap") ?? target;
    goTo(section);
    history.replaceState(null, "", link.hash);
  });

  // Keyboard: same one-section steps for arrows, PageUp/PageDown and Space.
  window.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    const down = ["ArrowDown", "PageDown", " "].includes(event.key) && !event.shiftKey;
    const up = ["ArrowUp", "PageUp"].includes(event.key) || (event.key === " " && event.shiftKey);
    if (!down && !up) return;
    event.preventDefault();
    if (animating) return;
    const index = currentIndex(lenis.scroll);
    const next = sections[index + (down ? 1 : -1)];
    if (next) goTo(next);
  });

  // Freeze page scroll while the fullscreen menu is open.
  document.addEventListener("menu:toggle", (event) => {
    if ((event as CustomEvent<{ open: boolean }>).detail.open) lenis.stop();
    else lenis.start();
  });
}
