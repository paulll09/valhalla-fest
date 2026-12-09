const TYPES = ["track", "album", "playlist", "episode", "show", "artist"];

/** Turns a Spotify share link into its dark-theme embed URL, or undefined if it is not one. */
export function spotifyEmbedUrl(link: string | undefined): string | undefined {
  if (!link) return undefined;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return undefined;
  }
  if (url.hostname !== "open.spotify.com") return undefined;
  // Paths look like /track/<id> or /intl-es/track/<id>.
  const parts = url.pathname.split("/").filter(Boolean);
  const typeIndex = parts.findIndex((part) => TYPES.includes(part));
  const id = parts[typeIndex + 1];
  if (typeIndex === -1 || !id || !/^[A-Za-z0-9]+$/.test(id)) return undefined;
  return `https://open.spotify.com/embed/${parts[typeIndex]}/${id}?utm_source=generator&theme=0`;
}
