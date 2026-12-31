#!/usr/bin/env node
/**
 * Fetches two dated Sentinel-2 views of a place, before and after, and
 * writes them with their exact dates and scene identifiers:
 *
 *   public/evidence/<slug>-before.png
 *   public/evidence/<slug>-after.png
 *   public/evidence/<slug>-context.png   wider view from the "before" day
 *   public/evidence/<slug>.json
 *
 * Usage:
 *   node scripts/fetch-evidence.mjs <slug> --lat 13.49 --lng 25.31 --km 10 \
 *     --before 2023-02-01/2023-04-30 --after 2025-04-20/2025-06-30 \
 *     [--px 1536] [--context-km 40]
 *
 * The context view is the ground the descent flies over around the place.
 * It comes from the same "before" scene; if a centred box of that size would
 * cross the scene's edge, it is slid within the scene so it stays one image.
 *
 * Each window is searched for clear scenes whose footprint contains the whole
 * box, so the picture is one image taken on one day, never a mosaic. The
 * "before" view is the last clear day in its window and the "after" view the
 * first, so the pair brackets the event as tightly as the clouds allow.
 * Imagery comes from the Copernicus Sentinel-2 programme through Microsoft's
 * Planetary Computer, which needs no account. Run once per place and commit
 * the result; the site never fetches imagery at run time.
 */
import { mkdirSync, writeFileSync } from "node:fs";

const STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search";
const DATA = "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox";
const COLLECTION = "sentinel-2-l2a";
const MAX_CLOUD = 8;

const args = process.argv.slice(2);
const slug = args.find((arg) => !arg.startsWith("--"));
const option = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};
const lat = Number(option("lat"));
const lng = Number(option("lng"));
const km = Number(option("km") ?? 10);
const px = Number(option("px") ?? 1536);
const contextKm = Number(option("context-km") ?? km * 4);
/** Coarser than the place view; it is seen from further away and must load fast. */
const contextPx = 1536;
const before = option("before");
const after = option("after");
if (!slug || !Number.isFinite(lat) || !Number.isFinite(lng) || !before || !after) {
  console.error(
    "usage: node scripts/fetch-evidence.mjs <slug> --lat <deg> --lng <deg> --before <from/to> --after <from/to> [--km 10] [--px 1536]",
  );
  process.exit(1);
}

/** Square box of `size` km on a side centred on the point, in degrees. */
function boxAround(size) {
  const halfLat = size / 2 / 110.574;
  const halfLng = size / 2 / (111.32 * Math.cos((lat * Math.PI) / 180));
  return [lng - halfLng, lat - halfLat, lng + halfLng, lat + halfLat];
}
const bbox = boxAround(km);

function contains(sceneBbox, box = bbox) {
  return (
    sceneBbox[0] <= box[0] &&
    sceneBbox[1] <= box[1] &&
    sceneBbox[2] >= box[2] &&
    sceneBbox[3] >= box[3]
  );
}

/** Slides a box inside the scene's bounds, keeping its size. */
function slideInto(box, sceneBbox) {
  const width = box[2] - box[0];
  const height = box[3] - box[1];
  if (width > sceneBbox[2] - sceneBbox[0] || height > sceneBbox[3] - sceneBbox[1]) {
    throw new Error("context box is larger than the scene; lower --context-km");
  }
  const west = Math.min(Math.max(box[0], sceneBbox[0]), sceneBbox[2] - width);
  const south = Math.min(Math.max(box[1], sceneBbox[1]), sceneBbox[3] - height);
  return [west, south, west + width, south + height];
}

async function findScene(window, label) {
  const [from, to] = window.split("/");
  const response = await fetch(STAC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      collections: [COLLECTION],
      bbox,
      datetime: `${from}T00:00:00Z/${to}T23:59:59Z`,
      query: { "eo:cloud_cover": { lt: MAX_CLOUD } },
      limit: 100,
      sortby: [
        {
          field: "properties.datetime",
          direction: label === "before" ? "desc" : "asc",
        },
      ],
    }),
  });
  if (!response.ok) throw new Error(`STAC search failed: ${response.status}`);
  const { features } = await response.json();
  const scene = features.find((feature) => contains(feature.bbox));
  if (!scene) {
    throw new Error(
      `no clear Sentinel-2 scene covers the whole box in the ${label} window ${window}; widen the window or shrink --km`,
    );
  }
  return scene;
}

async function download(scene, path, box = bbox, pixels = px) {
  const url = `${DATA}/${box.join(",")}/${pixels}x${pixels}.png?collection=${COLLECTION}&item=${scene.id}&assets=visual`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`image fetch failed: ${response.status}`);
  writeFileSync(path, Buffer.from(await response.arrayBuffer()));
}

function describe(scene) {
  const date = scene.properties.datetime.slice(0, 10);
  return {
    date,
    sceneId: scene.id,
    cloudCover: Number(scene.properties["eo:cloud_cover"].toFixed(2)),
    platform: scene.properties.platform ?? "sentinel-2",
  };
}

mkdirSync("public/evidence", { recursive: true });
const [beforeScene, afterScene] = await Promise.all([
  findScene(before, "before"),
  findScene(after, "after"),
]);
console.log(`before: ${beforeScene.properties.datetime.slice(0, 10)} ${beforeScene.id}`);
console.log(`after:  ${afterScene.properties.datetime.slice(0, 10)} ${afterScene.id}`);
const contextBox = slideInto(boxAround(contextKm), beforeScene.bbox);
await Promise.all([
  download(beforeScene, `public/evidence/${slug}-before.png`),
  download(afterScene, `public/evidence/${slug}-after.png`),
  download(beforeScene, `public/evidence/${slug}-context.png`, contextBox, contextPx),
]);

const year = new Date().getUTCFullYear();
writeFileSync(
  `public/evidence/${slug}.json`,
  JSON.stringify(
    {
      slug,
      centre: { lat, lng },
      bbox,
      sizeKm: km,
      pixels: px,
      metresPerPixel: Number(((km * 1000) / px).toFixed(1)),
      nativeResolutionM: 10,
      before: describe(beforeScene),
      after: describe(afterScene),
      context: {
        bbox: contextBox,
        sizeKm: contextKm,
        pixels: contextPx,
        metresPerPixel: Number(((contextKm * 1000) / contextPx).toFixed(1)),
        date: beforeScene.properties.datetime.slice(0, 10),
      },
      source: "Copernicus Sentinel-2, via Microsoft Planetary Computer",
      credit: `Contains modified Copernicus Sentinel data ${year}`,
      fetched: new Date().toISOString().slice(0, 10),
    },
    null,
    2,
  ) + "\n",
);
console.log(`wrote public/evidence/${slug}.json and two ${px}px images`);
