import type { Crisis, LiveIndicator, LiveStats } from "@/types/crisis";
import liveStats from "@/data/live-stats.json";

/** Nightly UN figures (HDX HAPI), written by scripts/update-live-stats.mjs. */
const DATA = liveStats as { generated: string; crises: Record<string, LiveStats> };

/** A figure older than this, counted back from the feed date, is not shown as current. */
const MAX_AGE_MONTHS = 18;

export type LiveKey = keyof Omit<LiveStats, "iso3">;

export const LIVE_ROWS: { key: LiveKey; label: string; matches: RegExp }[] = [
  { key: "peopleInNeed", label: "People in need", matches: /need/i },
  { key: "idps", label: "Internally displaced", matches: /displac/i },
  { key: "foodInsecure", label: "Acute food insecurity (IPC 3+)", matches: /hunger|food|famine|ipc/i },
];

/** Compact number: 33699770 → "33.7M", 4000000 → "4M", 812345 → "812K". */
export function compactNumber(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}

/**
 * The reference period as a reader would say it. Needs overviews cover a
 * plan year that ends after today, so those show the year alone.
 */
export function referencePeriod(asOf: string): string {
  if (!asOf) return "";
  if (asOf > DATA.generated) return asOf.slice(0, 4);
  return new Date(asOf).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function isCurrent(ind: LiveIndicator): boolean {
  const cutoff = new Date(DATA.generated);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - MAX_AGE_MONTHS);
  return new Date(ind.asOf) >= cutoff;
}

/** The current live indicators for a crisis, in display order. */
export function currentLiveRows(slug: string): { key: LiveKey; label: string; indicator: LiveIndicator }[] {
  const stats = DATA.crises[slug];
  if (!stats) return [];
  return LIVE_ROWS.flatMap(({ key, label }) => {
    const indicator = stats[key];
    return indicator && isCurrent(indicator) ? [{ key, label, indicator }] : [];
  });
}

export interface Figure {
  label: string;
  value: string;
  source: string;
  live: boolean;
}

/**
 * The headline figures for a crisis: current UN figures first, then the
 * hand-checked statistics for whatever the feed does not cover.
 */
export function headlineFigures(crisis: Crisis, count = 2): Figure[] {
  const live = currentLiveRows(crisis.slug).slice(0, count);
  const figures: Figure[] = live.map(({ label, indicator }) => ({
    label,
    value: compactNumber(indicator.value),
    source: `${indicator.source} · ${referencePeriod(indicator.asOf)}`,
    live: true,
  }));
  const covered = LIVE_ROWS.filter((r) => live.some((l) => l.key === r.key));
  for (const stat of crisis.stats) {
    if (figures.length >= count) break;
    if (covered.some((r) => r.matches.test(stat.label))) continue;
    figures.push({ label: stat.label, value: stat.value, source: stat.source, live: false });
  }
  return figures;
}
