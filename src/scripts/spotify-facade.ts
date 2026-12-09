// One-tap Spotify playback: the facade button loads the official embed through
// Spotify's iFrame API and starts playback as soon as it is ready, so the user
// does not have to press play a second time inside the embed.
// Docs: https://developer.spotify.com/documentation/embeds/references/iframe-api

const API_SRC = "https://open.spotify.com/embed/iframe-api/v1";
const READY_TIMEOUT_MS = 8000;

interface EmbedController {
  play(): void;
  addListener(event: string, handler: (e: { data?: { isPaused?: boolean } }) => void): void;
}
interface IFrameAPI {
  createController(
    element: HTMLElement,
    options: { url: string; width: string; height: string },
    callback: (controller: EmbedController) => void,
  ): void;
}
declare global {
  interface Window {
    onSpotifyIframeApiReady?: (api: IFrameAPI) => void;
  }
}

let apiPromise: Promise<IFrameAPI> | undefined;

function loadApi(): Promise<IFrameAPI> {
  apiPromise ??= new Promise((resolve, reject) => {
    window.onSpotifyIframeApiReady = resolve;
    const script = document.createElement("script");
    script.src = API_SRC;
    script.async = true;
    script.onerror = reject;
    document.body.append(script);
  });
  return apiPromise;
}

export function initSpotifyFacades(): void {
  document.querySelectorAll<HTMLElement>("[data-spotify-url]").forEach((frame) => {
    const button = frame.querySelector<HTMLButtonElement>(".facade");
    const slot = frame.querySelector<HTMLElement>(".embed-slot");
    if (!button || !slot) return;

    // Warm the API script (tiny) when the user is about to tap.
    const warm = () => void loadApi().catch(() => {});
    button.addEventListener("pointerdown", warm, { once: true });

    button.addEventListener("click", async () => {
      if (frame.classList.contains("is-loading")) return;
      frame.classList.add("is-loading");
      const reveal = () => {
        frame.classList.remove("is-loading");
        frame.classList.add("is-loaded");
      };
      // If Spotify never reports ready, show the embed anyway so it can be used.
      const fallback = setTimeout(reveal, READY_TIMEOUT_MS);
      try {
        const api = await loadApi();
        api.createController(slot, { url: frame.dataset.spotifyUrl!, width: "100%", height: "80" }, (controller) => {
          controller.addListener("ready", () => {
            controller.play();
            // Some browsers (Safari) block programmatic play: reveal so the user can press it.
            setTimeout(reveal, 1200);
          });
          controller.addListener("playback_update", (e) => {
            if (e.data && e.data.isPaused === false) {
              clearTimeout(fallback);
              reveal();
            }
          });
        });
      } catch {
        clearTimeout(fallback);
        window.open(frame.dataset.spotifyUrl, "_blank", "noopener");
        frame.classList.remove("is-loading");
      }
    });
  });
}
