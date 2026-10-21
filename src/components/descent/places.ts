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
  /** Light and air of the place; the defaults are a clear temperate afternoon. */
  atmosphere?: Partial<Atmosphere>;
  /** Height the dive ends at, in km. A city wants 0.16; a camp or a valley more. */
  endAltitudeKm?: number;
  /** Camera pitch at the end, degrees below level. */
  endPitch?: number;
  /**
   * Finest undated imagery to lay over the place itself, as a Web Mercator
   * zoom and a side length in tiles. Worth setting where the tile service
   * carries sub-metre imagery that the dated scene cannot match; the credit
   * line says so.
   */
  sharp?: { z: number; n: number };
}

/**
 * The sun and the air at the moment of arrival. The sun's position is
 * computed from the place's latitude, the month and the local solar hour, so
 * shadows fall the way they do there.
 */
export interface Atmosphere {
  /** Local solar hour, 0 to 24. */
  hour: number;
  /** Month, 1 to 12, for the sun's height. */
  month: number;
  /** Colour of the air at the horizon; also the fog and the backdrop. */
  haze: string;
  /** Colour of the sky overhead. */
  zenith: string;
  /** Distance, in km, at which the haze swallows the ground completely. */
  visibilityKm: number;
}

export const DEFAULT_ATMOSPHERE: Atmosphere = {
  hour: 15.5,
  month: 4,
  haze: "#e3dfd3",
  zenith: "#7ea6cb",
  visibilityKm: 70,
};

export const DESCENT_PLACES: Record<string, DescentPlace> = {
  sudan: {
    slug: "sudan",
    place: "Zamzam camp",
    lat: 13.49,
    lng: 25.31,
    // Looking south-west across the camp toward the open desert.
    heading: 200,
    elevation: 720,
    caption:
      "South of El Fasher in North Darfur. Famine was confirmed here in August 2024, and in April 2025 the camp was overrun and largely emptied.",
    // Late afternoon in the dry season: a low sun through Saharan dust.
    atmosphere: {
      hour: 16.6,
      month: 3,
      haze: "#d8c3a2",
      zenith: "#6d8fb3",
      visibilityKm: 32,
    },
    // Looking well down at the camp: the ground here is flat, so its depth
    // comes from the detail of the shelters and compounds, not from relief.
    endAltitudeKm: 0.9,
    endPitch: -42,
    // Esri carries roughly 1 m imagery of the camp at zoom 17 (blank beyond);
    // 16 tiles make about 4.7 km, enough to hold the whole camp.
    sharp: { z: 17, n: 16 },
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
