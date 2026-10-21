/**
 * Streams map tiles for a patch of ground around one point and stitches them
 * into textures and a height grid. Web Mercator tiles, flat-earth local frame:
 * x east, z south (Three.js convention, y up), 1 unit = 1 km.
 *
 * Sources (both allow cross-origin reads from the browser):
 *   imagery  Esri World Imagery tile service
 *   terrain  Mapzen Terrarium tiles hosted by AWS Open Data
 */

const EARTH_CIRCUMFERENCE_M = 40075016.686;
const TILE_PX = 256;

const IMAGERY_URL = (z: number, x: number, y: number) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
const TERRAIN_URL = (z: number, x: number, y: number) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

/** Fractional tile coordinates of a point at zoom z. */
export function pointToTile(lat: number, lng: number, z: number) {
  const n = 2 ** z;
  const rad = (lat * Math.PI) / 180;
  return {
    x: ((lng + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n,
  };
}

/** Ground width of one tile at zoom z, in km, at the given latitude. */
export function tileKm(lat: number, z: number): number {
  return (
    (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / 2 ** z / 1000
  );
}

/** A square block of n×n tiles at zoom z that contains the point near its middle. */
export interface Patch {
  z: number;
  x0: number;
  y0: number;
  n: number;
  /** Side length in km. */
  sizeKm: number;
  /** Centre of the patch in local km (x east, z south) relative to the point. */
  centreX: number;
  centreZ: number;
}

export function makePatch(
  lat: number,
  lng: number,
  z: number,
  n: number,
): Patch {
  const tile = pointToTile(lat, lng, z);
  const x0 = Math.round(tile.x - n / 2);
  const y0 = Math.round(tile.y - n / 2);
  const km = tileKm(lat, z);
  return {
    z,
    x0,
    y0,
    n,
    sizeKm: km * n,
    centreX: (x0 + n / 2 - tile.x) * km,
    centreZ: (y0 + n / 2 - tile.y) * km,
  };
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** Runs the loader over every tile of the patch, a few at a time. */
async function eachTile(
  patch: Patch,
  concurrency: number,
  fn: (x: number, y: number, column: number, row: number) => Promise<void>,
) {
  const jobs: Array<() => Promise<void>> = [];
  for (let row = 0; row < patch.n; row++) {
    for (let column = 0; column < patch.n; column++) {
      jobs.push(() => fn(patch.x0 + column, patch.y0 + row, column, row));
    }
  }
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) await jobs[next++]();
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}

/**
 * Stitches the patch's imagery into one canvas. A tile the service lacks is
 * filled from the quarter of its parent tile that covers the same ground, so
 * a gap in the finest imagery shows coarser ground rather than a hole.
 */
export async function loadImagery(
  patch: Patch,
  onProgress?: () => void,
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = patch.n * TILE_PX;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2D canvas unavailable");
  context.fillStyle = "#c9ccc6";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await eachTile(patch, 6, async (x, y, column, row) => {
    const image = await loadImage(IMAGERY_URL(patch.z, x, y));
    if (image) {
      context.drawImage(image, column * TILE_PX, row * TILE_PX);
    } else if (patch.z > 0) {
      const parent = await loadImage(IMAGERY_URL(patch.z - 1, x >> 1, y >> 1));
      if (parent) {
        const half = TILE_PX / 2;
        context.drawImage(
          parent,
          (x & 1) * half,
          (y & 1) * half,
          half,
          half,
          column * TILE_PX,
          row * TILE_PX,
          TILE_PX,
          TILE_PX,
        );
      }
    }
    onProgress?.();
  });
  return canvas;
}

export interface HeightGrid {
  /** Metres above sea level, row-major, north to south. */
  data: Float32Array;
  size: number;
  patch: Patch;
}

/** Decodes the patch's Terrarium tiles into a grid of heights in metres. */
export async function loadTerrain(
  patch: Patch,
  onProgress?: () => void,
): Promise<HeightGrid> {
  const size = patch.n * TILE_PX;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("2D canvas unavailable");
  // Terrarium encodes 0 m as (128, 0, 0): fill with that so a missing tile is flat.
  context.fillStyle = "rgb(128,0,0)";
  context.fillRect(0, 0, size, size);
  await eachTile(patch, 6, async (x, y, column, row) => {
    const image = await loadImage(TERRAIN_URL(patch.z, x, y));
    if (image) context.drawImage(image, column * TILE_PX, row * TILE_PX);
    onProgress?.();
  });
  const pixels = context.getImageData(0, 0, size, size).data;
  const data = new Float32Array(size * size);
  for (let i = 0; i < data.length; i++) {
    const r = pixels[i * 4];
    const g = pixels[i * 4 + 1];
    const b = pixels[i * 4 + 2];
    data[i] = r * 256 + g + b / 256 - 32768;
  }
  return { data, size, patch };
}

/** Height in metres at a local position (km, x east, z south), bilinear. */
export function sampleHeight(grid: HeightGrid, x: number, z: number): number {
  const { patch, size, data } = grid;
  const u = ((x - patch.centreX) / patch.sizeKm + 0.5) * (size - 1);
  const v = ((z - patch.centreZ) / patch.sizeKm + 0.5) * (size - 1);
  const cu = Math.min(size - 1.001, Math.max(0, u));
  const cv = Math.min(size - 1.001, Math.max(0, v));
  const x0 = Math.floor(cu);
  const y0 = Math.floor(cv);
  const fx = cu - x0;
  const fy = cv - y0;
  const h00 = data[y0 * size + x0];
  const h10 = data[y0 * size + x0 + 1];
  const h01 = data[(y0 + 1) * size + x0];
  const h11 = data[(y0 + 1) * size + x0 + 1];
  return (
    (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy
  );
}
