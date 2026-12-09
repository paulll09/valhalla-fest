import type { Gallery } from "../lib/types";

// Photos from Valhalla Navidad. Sources in assets/galeria (git-ignored); converted to WebP: -sm (900px) for grids, -lg (1800px) for the lightbox.
const dir = "/media/galeria/navidad";

export const navidad: Gallery = {
  slug: "navidad",
  title: "Valhalla Navidad",
  photos: [
    { id: "01", width: 1800, height: 1200, alt: "DJ con remera a rayas en la cabina" },
    { id: "02", width: 1800, height: 1200, alt: "Dos amigos en la barra" },
    { id: "03", width: 1200, height: 1800, alt: "DJ en la cabina" },
    { id: "04", width: 1800, height: 1200, alt: "DJ mezclando de cerca" },
    { id: "05", width: 1800, height: 1200, alt: "Grupo de amigos en la fiesta" },
    { id: "06", width: 1800, height: 1200, alt: "La pista llena" },
    { id: "07", width: 1800, height: 1200, alt: "Grupo frente al escenario" },
    { id: "08", width: 1800, height: 1200, alt: "Selfie en la pista" },
    { id: "09", width: 1800, height: 1200, alt: "Amigas frente al escenario" },
    { id: "10", width: 1800, height: 1200, alt: "Grupo de amigas vestidas de rojo" },
    { id: "11", width: 1800, height: 1200, alt: "Amigos frente a las pantallas" },
    { id: "12", width: 1800, height: 1200, alt: "Grupo de amigos al aire libre" },
    { id: "13", width: 1800, height: 1200, alt: "Dos amigos con gorros de Papá Noel" },
    { id: "14", width: 1800, height: 1200, alt: "Amigos con gorros navideños" },
    { id: "15", width: 1200, height: 1800, alt: "DJ Gastón García en la cabina" },
    { id: "16", width: 1200, height: 1800, alt: "DJ con gorro navideño" },
    { id: "17", width: 1800, height: 1200, alt: "La pista con gorros navideños" },
    { id: "18", width: 1800, height: 1200, alt: "Tres amigos en la pista" },
  ].map((p) => ({ ...p, sm: `${dir}/${p.id}-sm.webp`, lg: `${dir}/${p.id}-lg.webp` })),
};

/** Photos shown in the home mosaic, in order: first one is the big tile. */
export const homePicks = ["06", "13", "10", "04", "17"].map((id) => navidad.photos.find((p) => p.id === id)!);
