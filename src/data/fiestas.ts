import type { Fiesta } from "../lib/types";

// Sample data used while designing. It will be replaced by the D1 database.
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
    capacity: 600,
    sold: 563,
    lowStockThreshold: 60,
    stages: [
      { label: "Preventa 1", price: 8000, maxSold: 200 },
      { label: "Preventa 2", price: 10000, maxSold: 600 },
      { label: "Puerta", price: 12000 },
    ],
    djs: [{ name: "DJ Invitado" }, { name: "DJ Residente" }],
    faq: [
      { question: "¿Desde qué edad se puede entrar?", answer: "Mayores de 18, con DNI." },
      { question: "¿Cómo recibo mi entrada?", answer: "Quedás en la lista con tu nombre." },
    ],
  },
  {
    slug: "ano-nuevo-2027",
    name: "Año Nuevo",
    tagline: "Arrancá el 2027 en Valhalla",
    startsAt: "2027-01-01T01:30:00-03:00",
    venue: "Salón Mary's Hall",
    town: "Las Lomitas",
    mapsUrl: "https://maps.app.goo.gl/TfMzk2Fx4z78P4CX6",
    video: "/media/hero-4600.mp4",
    poster: "/media/hero-4600.jpg",
    capacity: 800,
    sold: 120,
    lowStockThreshold: 80,
    stages: [
      { label: "Preventa 1", price: 9000, maxSold: 250 },
      { label: "Preventa 2", price: 11000, maxSold: 800 },
      { label: "Puerta", price: 14000 },
    ],
    djs: [{ name: "DJ Invitado" }],
    faq: [],
  },
  {
    slug: "reyes-2027",
    name: "Reyes",
    startsAt: "2027-01-06T00:30:00-03:00",
    venue: "Salón Mary's Hall",
    town: "Las Lomitas",
    mapsUrl: "https://maps.app.goo.gl/TfMzk2Fx4z78P4CX6",
    capacity: 400,
    sold: 0,
    lowStockThreshold: 40,
    stages: [
      { label: "Preventa 1", price: 7000, maxSold: 150 },
      { label: "Puerta", price: 10000 },
    ],
    djs: [],
    faq: [],
  },
];

export function upcomingFiestas(now = new Date()): Fiesta[] {
  return fiestas
    .filter((fiesta) => new Date(fiesta.startsAt) > now)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
