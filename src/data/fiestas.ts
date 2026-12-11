import type { Fiesta } from "../lib/types";

// The fiesta on sale. One at a time: when it ends, the next one is added here.
// Prices and limits below are the starting point; the owner edits them from /admin.
export const fiestas: Fiesta[] = [
  {
    slug: "navidad-2026",
    name: "Navidad",
    tagline: "La noche más esperada del año",
    startsAt: "2026-12-25T01:00:00-03:00",
    venue: "Salón Mary's Hall",
    town: "Las Lomitas",
    mapsUrl: "https://maps.app.goo.gl/TfMzk2Fx4z78P4CX6",
    video: "/media/hero-4598.mp4",
    poster: "/media/hero-4598.webp",
    // Placeholder until the final Navidad flyer arrives.
    flyer: "/media/flyers/mary-x-vall-teaser.webp",
    song: {
      // Single "PANTI Y COLALE ✘ SEXY CHICK" (album 61Z2WQmTegTGJcD8htzL9l), linked by its only track.
      spotify: "https://open.spotify.com/track/60X1mXSIrf8oPeRFtf3cWj",
      title: "Panti y Colale ✘ Sexy Chick",
      artist: "Saanti DJ",
      cover: "/media/covers/panti-sexy-chick.jpg",
    },
    capacity: 600,
    lowStockThreshold: 60,
    stages: [
      { label: "Preventa 1", price: 8000, maxSold: 200 },
      { label: "Preventa 2", price: 10000, maxSold: 600 },
      { label: "Puerta", price: 12000 },
    ],
    djs: [{ name: "DJ Invitado" }, { name: "DJ Residente" }],
    faq: [
      { question: "¿Desde qué edad se puede entrar?", answer: "Mayores de 18, con DNI." },
      { question: "¿Cómo recibo mi entrada?", answer: "Te la mandamos por WhatsApp con un QR." },
    ],
  },
];

export function upcomingFiestas(now = new Date()): Fiesta[] {
  return fiestas
    .filter((fiesta) => new Date(fiesta.startsAt) > now)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
