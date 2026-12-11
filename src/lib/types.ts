export interface PriceStage {
  label: string;
  price: number;
  /** Stage ends once this many tickets are sold (paid, including 4x3 free tickets). */
  maxSold?: number;
  /** Stage ends at this ISO date-time. */
  endsAt?: string;
  /** Closed by the owner from the panel ("agotada"), whatever its limit says. */
  closed?: boolean;
}

export interface Dj {
  name: string;
  role?: string;
}

export interface Faq {
  question: string;
  answer: string;
}

export interface Fiesta {
  slug: string;
  name: string;
  tagline?: string;
  /** ISO date-time when doors open. */
  startsAt: string;
  venue: string;
  town: string;
  mapsUrl?: string;
  video?: string;
  poster?: string;
  /** Song played under the flyer. */
  song?: Song;
  /** Vertical flyer image (9:16), shown on cards. */
  flyer?: string;
  capacity: number;
  sold: number;
  lowStockThreshold: number;
  stages: PriceStage[];
  djs: Dj[];
  faq: Faq[];
}

/** Announcement without a confirmed date yet ("se viene algo"). */
export interface Teaser {
  title: string;
  text: string;
  flyer: string;
  flyerFallback?: string;
  /** Song played under the flyer. */
  song?: Song;
}

export interface Song {
  /** Spotify share link (track, album or playlist). */
  spotify: string;
  title: string;
  artist: string;
  cover?: string;
}

export interface Photo {
  id: string;
  /** ~900px version for grids. */
  sm: string;
  /** ~1800px version for the lightbox. */
  lg: string;
  width: number;
  height: number;
  alt: string;
}

export interface Gallery {
  slug: string;
  title: string;
  photos: Photo[];
}
