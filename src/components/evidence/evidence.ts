/**
 * Dated satellite evidence for a crisis: one place, two days, and what the
 * change between them shows. The editorial part lives here, typed and
 * reviewed; the dates, scene identifiers and images are written by
 * scripts/fetch-evidence.mjs into public/evidence/ and never guessed.
 */
export interface EvidenceSource {
  label: string;
  url: string;
}

export interface Evidence {
  slug: string;
  /** Place name as shown on the frame. */
  place: string;
  /** Region or country line under the place name. */
  region: string;
  lat: number;
  lng: number;
  /** Width of the view in km; matches the --km passed to the fetch script. */
  sizeKm: number;
  /** One sentence for the "before" image. */
  before: string;
  /** One sentence for the "after" image. */
  after: string;
  /** What the viewer can see change between the two, in plain words. */
  shows: string;
  /**
   * The subject of the comparison. The change highlight is computed only
   * inside this circle, so ordinary seasonal change in the surrounding
   * farmland does not drown the place itself.
   */
  focus: { lat: number; lng: number; radiusKm: number; label: string };
  /** Reporting the captions rest on. */
  sources: EvidenceSource[];
}

/** Written by scripts/fetch-evidence.mjs. */
export interface EvidenceRecord {
  slug: string;
  centre: { lat: number; lng: number };
  bbox: [number, number, number, number];
  sizeKm: number;
  pixels: number;
  metresPerPixel: number;
  nativeResolutionM: number;
  before: { date: string; sceneId: string; cloudCover: number; platform: string };
  after: { date: string; sceneId: string; cloudCover: number; platform: string };
  /** Wider view from the "before" day, flown over in the descent. */
  context?: {
    bbox: [number, number, number, number];
    sizeKm: number;
    pixels: number;
    metresPerPixel: number;
    date: string;
  };
  source: string;
  credit: string;
  fetched: string;
}

export const EVIDENCE: Record<string, Evidence> = {
  sudan: {
    slug: "sudan",
    place: "Zamzam camp",
    region: "North Darfur, Sudan",
    lat: 13.49,
    lng: 25.31,
    sizeKm: 10,
    before:
      "Before the war. Zamzam, south of El Fasher, had sheltered displaced families since 2004 and grew to several hundred thousand people.",
    after:
      "Twelve days after the Rapid Support Forces overran the camp in a four-day assault. Famine had been confirmed here the previous August.",
    shows:
      "The dark mass left of centre is the camp. In the later image its southern quarters are broken up and darkened where shelters burned, and most residents had fled toward Tawila and El Fasher.",
    focus: { lat: 13.494, lng: 25.3, radiusKm: 2.7, label: "the camp" },
    sources: [
      {
        label: "IPC Famine Review Committee, Zamzam camp, August 2024",
        url: "https://www.ipcinfo.org/ipc-country-analysis/details-map/en/c/1157049/",
      },
      {
        label: "UN OCHA, Sudan: El Fasher and Zamzam situation updates, April 2025",
        url: "https://www.unocha.org/sudan",
      },
      {
        label: "Reuters, RSF seizes Zamzam camp after four-day assault, 13 April 2025",
        url: "https://www.reuters.com/world/africa/",
      },
    ],
  },
};

export function getEvidence(slug: string): Evidence | undefined {
  return EVIDENCE[slug];
}

export function evidenceImagePath(
  slug: string,
  which: "before" | "after" | "context",
) {
  return `/evidence/${slug}-${which}.png`;
}

export function evidenceRecordPath(slug: string) {
  return `/evidence/${slug}.json`;
}

/** Formats an ISO date as "27 April 2025". */
export function formatEvidenceDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** How long the evidence frame holds in the descent before moving on. */
export const EVIDENCE_MS = 11000;
