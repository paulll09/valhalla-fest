interface LightboxPhoto {
  id: string;
  lg: string;
  alt: string;
}

const SWIPE_PX = 50;

/**
 * Full-screen photo viewer on a native <dialog>. Opens from any [data-open-photo]
 * button or from the URL hash (/galeria#07). Arrows, Escape and horizontal swipes work.
 */
export function initLightbox(): void {
  const dialog = document.querySelector<HTMLDialogElement>("dialog.lightbox");
  if (!dialog) return;
  const photos: LightboxPhoto[] = JSON.parse(dialog.dataset.photos ?? "[]");
  const stage = dialog.querySelector<HTMLElement>(".stage")!;
  const img = stage.querySelector("img")!;
  const counter = dialog.querySelector<HTMLElement>(".counter")!;
  let index = 0;

  const preload = (i: number) => {
    const p = photos[(i + photos.length) % photos.length];
    if (p) new Image().src = p.lg;
  };

  function show(i: number) {
    index = (i + photos.length) % photos.length;
    const photo = photos[index];
    stage.classList.remove("is-ready");
    img.onload = () => stage.classList.add("is-ready");
    img.src = photo.lg;
    img.alt = photo.alt;
    counter.textContent = `${index + 1} / ${photos.length}`;
    history.replaceState(null, "", `#${photo.id}`);
    preload(index + 1);
    preload(index - 1);
  }

  function open(i: number) {
    show(i);
    if (!dialog!.open) dialog!.showModal();
    document.documentElement.classList.add("menu-open"); // reuses the scroll lock
  }

  dialog.addEventListener("close", () => {
    document.documentElement.classList.remove("menu-open");
    history.replaceState(null, "", location.pathname);
  });

  document.querySelectorAll<HTMLElement>("[data-open-photo]").forEach((el) =>
    el.addEventListener("click", (event) => {
      event.preventDefault();
      open(photos.findIndex((p) => p.id === el.dataset.openPhoto));
    }),
  );
  dialog.querySelector(".close")!.addEventListener("click", () => dialog.close());
  dialog.querySelector(".prev")!.addEventListener("click", () => show(index - 1));
  dialog.querySelector(".next")!.addEventListener("click", () => show(index + 1));
  // Tap on the dark background closes.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || event.target === stage) dialog.close();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") show(index + 1);
    if (event.key === "ArrowLeft") show(index - 1);
  });

  let startX = 0;
  let startY = 0;
  stage.addEventListener("touchstart", (e) => ([startX, startY] = [e.touches[0].clientX, e.touches[0].clientY]), { passive: true });
  stage.addEventListener(
    "touchend",
    (e) => {
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) show(index + (dx < 0 ? 1 : -1));
    },
    { passive: true },
  );

  const fromHash = photos.findIndex((p) => p.id === location.hash.slice(1));
  if (fromHash >= 0) open(fromHash);
}
