import type { Fiesta } from "../lib/types";

// Fiestas, newest first. The home page sells the next one that has not started yet.
// Prices and limits below are the starting point; the owner edits them from /admin.
export const fiestas: Fiesta[] = [
  {
    // Entry at 01:30 on the night of Dec 31, so already Jan 1.
    slug: "ano-nuevo-2027",
    name: "Año Nuevo",
    tagline: "La noche más esperada del año",
    startsAt: "2027-01-01T01:30:00-03:00",
    venue: "Salón Mary's Hall",
    town: "Las Lomitas",
    mapsUrl: "https://maps.app.goo.gl/TfMzk2Fx4z78P4CX6",
    video: "/media/hero-4598.mp4",
    poster: "/media/hero-4598.webp",
    // Placeholder until the flyer is uploaded from /admin ("Cambiar flyer").
    flyer: "/media/flyers/mary-x-vall-teaser.webp",
    song: {
      spotify: "https://open.spotify.com/track/22DODsQIBntWY33ZPoYqkV",
      title: "Perreito 80s (Funk Mode)",
      artist: "Facu Vazquez, Facu Infante Ar",
    },
    capacity: 600,
    lowStockThreshold: 60,
    // Same price as the Navidad stage saved in /admin.
    stages: [{ label: "Lote 1", price: 20000, maxSold: 500 }],
    djs: [{ name: "DJ Invitado" }, { name: "DJ Residente" }],
    faq: [
      { question: "¿Desde qué edad se puede entrar?", answer: "Mayores de 18, con DNI." },
      { question: "¿Cómo recibo mi entrada?", answer: "Te la mandamos por WhatsApp con un QR." },
    ],
  },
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
