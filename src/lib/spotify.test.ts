import { describe, expect, it } from "vitest";
import { spotifyEmbedUrl } from "./spotify";

describe("spotifyEmbedUrl", () => {
  it("converts a track share link into a dark embed URL", () => {
    expect(spotifyEmbedUrl("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=abc123")).toBe(
      "https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC?utm_source=generator&theme=0",
    );
  });

  it("supports playlists, albums and localized links", () => {
    expect(spotifyEmbedUrl("https://open.spotify.com/intl-es/playlist/37i9dQZF1DXcBWIGoYBM5M")).toBe(
      "https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M?utm_source=generator&theme=0",
    );
    expect(spotifyEmbedUrl("https://open.spotify.com/album/1DFixLWuPkv3KT3TnV35m3")).toContain(
      "/embed/album/1DFixLWuPkv3KT3TnV35m3",
    );
  });

  it("returns undefined for anything that is not a Spotify link", () => {
    expect(spotifyEmbedUrl("https://youtube.com/watch?v=x")).toBeUndefined();
    expect(spotifyEmbedUrl("not a url")).toBeUndefined();
    expect(spotifyEmbedUrl(undefined)).toBeUndefined();
  });
});
