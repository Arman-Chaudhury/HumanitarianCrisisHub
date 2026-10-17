#!/usr/bin/env node
/**
 * Fetches OpenStreetMap building footprints around a crisis's descent place
 * and writes them, in local metres, to public/descent/<slug>-buildings.json.
 *
 * Usage:  node scripts/fetch-buildings.mjs <slug> [--radius 2400]
 *
 * Run once per place and commit the result; the Overpass service is too slow
 * and too rate-limited to call from the browser. Data © OpenStreetMap
 * contributors, ODbL.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const slug = args.find((arg) => !arg.startsWith("--"));
if (!slug) {
  console.error("usage: node scripts/fetch-buildings.mjs <slug> [--radius m]");
  process.exit(1);
}
const radiusIndex = args.indexOf("--radius");
const radius = radiusIndex === -1 ? 2400 : Number(args[radiusIndex + 1]);

// places.ts is TypeScript; read the entry for this slug without importing it.
const source = readFileSync("src/components/descent/places.ts", "utf8");
const entry = source.match(new RegExp(`${slug}:\\s*\\{[\\s\\S]*?\\n  \\}`));
if (!entry) {
  console.error(`no DESCENT_PLACES entry for ${slug}`);
  process.exit(1);
}
const lat = Number(entry[0].match(/\blat:\s*([-\d.]+)/)[1]);
const lng = Number(entry[0].match(/\blng:\s*([-\d.]+)/)[1]);

const metresPerDegreeLat = 110574;
const metresPerDegreeLng = 111320 * Math.cos((lat * Math.PI) / 180);
const dLat = radius / metresPerDegreeLat;
const dLng = radius / metresPerDegreeLng;
const bbox = `${lat - dLat},${lng - dLng},${lat + dLat},${lng + dLng}`;

console.log(`fetching buildings within ${radius} m of ${lat}, ${lng}`);
const response = await fetch("https://overpass-api.de/api/interpreter", {
  method: "POST",
  headers: {
    "Content-Type": "application/x-www-form-urlencoded",
    "User-Agent": "crisis-hub/1.0 (https://crisis-hub.vercel.app)",
  },
  body: `data=${encodeURIComponent(
    `[out:json][timeout:120];way["building"](${bbox});out geom;`,
  )}`,
});
if (!response.ok) {
  console.error(`overpass returned ${response.status}`);
  process.exit(1);
}
const { elements } = await response.json();

/** Metres of height for a footprint, from tags where present, else estimated. */
function estimateHeight(tags, area, id) {
  const tagged = Number.parseFloat(tags.height ?? "");
  if (Number.isFinite(tagged) && tagged > 0) return tagged;
  const levels = Number.parseInt(tags["building:levels"] ?? "", 10);
  if (Number.isFinite(levels) && levels > 0) return levels * 3.2 + 1;
  // No data: small footprints are single-storey homes, large ones are
  // apartment blocks, offices or institutions. A little seeded variation
  // keeps rows of houses from looking stamped.
  const seed = ((id * 2654435761) >>> 0) / 2 ** 32;
  const variation = 0.8 + seed * 0.4;
  const kind = tags.building;
  if (kind === "commercial" || kind === "office" || kind === "hotel")
    return (area > 800 ? 18 : 10) * variation;
  if (kind === "hospital" || kind === "university" || kind === "government")
    return 12 * variation;
  if (area > 2500) return 11 * variation;
  if (area > 700) return 7.5 * variation;
  return 4 * variation;
}

const buildings = [];
let skipped = 0;
for (const way of elements) {
  if (way.type !== "way" || !way.geometry || way.geometry.length < 4) {
    skipped += 1;
    continue;
  }
  const points = way.geometry.map((node) => [
    Math.round((node.lon - lng) * metresPerDegreeLng),
    Math.round(-(node.lat - lat) * metresPerDegreeLat),
  ]);
  // Closed ways repeat the first node; drop it.
  const [fx, fz] = points[0];
  const [lx, lz] = points[points.length - 1];
  if (fx === lx && fz === lz) points.pop();
  if (points.length < 3) {
    skipped += 1;
    continue;
  }
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, z1] = points[i];
    const [x2, z2] = points[(i + 1) % points.length];
    area += x1 * z2 - x2 * z1;
  }
  area = Math.abs(area) / 2;
  if (area < 6) {
    skipped += 1;
    continue;
  }
  const height = Math.round(estimateHeight(way.tags ?? {}, area, way.id));
  buildings.push([height, ...points.flat()]);
}

mkdirSync("public/descent", { recursive: true });
const output = `public/descent/${slug}-buildings.json`;
writeFileSync(
  output,
  JSON.stringify({
    origin: { lat, lng },
    source: "© OpenStreetMap contributors, ODbL",
    buildings,
  }),
);
console.log(
  `wrote ${buildings.length} buildings to ${output} (${skipped} skipped)`,
);
