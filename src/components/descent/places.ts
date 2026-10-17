/**
 * Where the descent lands for each crisis. A crisis without an entry keeps
 * the ordinary marker behaviour (select it in the explorer).
 *
 * Coordinates are the point the camera settles on, which is usually not the
 * marker's coordinates: the marker sits on a country, the descent on a place.
 */
export interface DescentPlace {
  slug: string;
  /** Place name shown on arrival. */
  place: string;
  lat: number;
  lng: number;
  /** Direction the camera faces on arrival, degrees clockwise from north. */
  heading: number;
  /** Base elevation in metres, used for the flat far ground. */
  elevation: number;
  /** One sentence of context, shown with the place name on arrival. */
  caption: string;
}

export const DESCENT_PLACES: Record<string, DescentPlace> = {
  sudan: {
    slug: "sudan",
    place: "Khartoum",
    lat: 15.603,
    lng: 32.527,
    heading: 155,
    elevation: 380,
    caption:
      "The capital, where the Blue and White Nile meet. Fighting began here in April 2023 and millions of residents have fled.",
  },
};

export function getDescentPlace(slug: string): DescentPlace | undefined {
  return DESCENT_PLACES[slug];
}

/** Public path of the pre-rendered dive, served to phones and browsers without WebGL. */
export function descentVideoPath(slug: string): string {
  return `/video/descent/${slug}.mp4`;
}

/* Timings shared by the globe approach and the overlay. */
export const APPROACH_MS = 2400;
export const DIVE_MS = 8500;
export const ARRIVAL_HOLD_MS = 2600;
export const PHOTO_MS = 3600;

/** Credit lines required by the streamed imagery and terrain sources. */
export const IMAGERY_CREDIT =
  "Imagery: Esri, Maxar, Earthstar Geographics, and the GIS User Community";
export const TERRAIN_CREDIT = "Terrain: Mapzen and AWS Terrain Tiles";
