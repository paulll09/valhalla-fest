// @ts-check
import { defineConfig, fontProviders } from "astro/config";

// Kanit: only the four variants the site renders (body 400/500 normal, headings 800/900 italic).
const kanit = {
  name: "Kanit",
  cssVariable: "--font-kanit",
  provider: fontProviders.google(),
  subsets: ["latin"],
  fallbacks: ["sans-serif"],
};

// https://astro.build/config
export default defineConfig({
  // Public URL: used for canonical links and the WhatsApp/Instagram preview image.
  site: "https://valhalla-fest.aquinopaul2002.workers.dev",
  fonts: [
    { ...kanit, weights: [400, 500], styles: ["normal"] },
    { ...kanit, weights: [800, 900], styles: ["italic"] },
  ],
  build: {
    // Inline all CSS (a few KB) to save a round trip on slow mobile connections.
    inlineStylesheets: "always",
  },
});
