// @ts-check
import { defineConfig, fontProviders } from "astro/config";

// https://astro.build/config
export default defineConfig({
  fonts: [
    {
      name: "Kanit",
      cssVariable: "--font-kanit",
      provider: fontProviders.google(),
      weights: [400, 500, 800, 900],
      styles: ["normal", "italic"],
      subsets: ["latin"],
      fallbacks: ["sans-serif"],
    },
  ],
});
