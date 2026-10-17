/**
 * Builds one mesh of extruded building footprints from the file written by
 * scripts/fetch-buildings.mjs. Each vertex is coloured from the satellite
 * imagery beneath it, so roofs match the photograph and walls take a darker
 * shade of the same colour.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { sampleHeight, type HeightGrid, type Patch } from "./tiles";

interface BuildingsFile {
  origin: { lat: number; lng: number };
  /** [heightMetres, x0, z0, x1, z1, ...] in metres east and south of the origin. */
  buildings: number[][];
}

export const BUILDINGS_CREDIT = "Buildings: © OpenStreetMap contributors";

export async function loadBuildingsFile(
  slug: string,
): Promise<BuildingsFile | null> {
  try {
    const response = await fetch(`/descent/${slug}-buildings.json`);
    if (!response.ok) return null;
    return (await response.json()) as BuildingsFile;
  } catch {
    return null;
  }
}

const WALL_SHADE = 0.72;

/** Reads a colour from the stitched imagery at a local position in km. */
function makeSampler(canvas: HTMLCanvasElement, patch: Patch) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return () => [0.6, 0.58, 0.54] as const;
  const { data, width } = context.getImageData(
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return (x: number, z: number) => {
    const u = Math.floor(((x - patch.centreX) / patch.sizeKm + 0.5) * width);
    const v = Math.floor(((z - patch.centreZ) / patch.sizeKm + 0.5) * width);
    if (u < 0 || v < 0 || u >= width || v >= width)
      return [0.6, 0.58, 0.54] as const;
    const i = (v * width + u) * 4;
    return [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255] as const;
  };
}

/**
 * One merged geometry for every building, in scene units (km), lifted onto
 * the terrain. Colours come from the imagery canvas covering the area.
 */
export function buildBuildings(
  file: BuildingsFile,
  grid: HeightGrid,
  imagery: Array<{ canvas: HTMLCanvasElement; patch: Patch }>,
  /** Buildings beyond this radius (km) shrink to nothing, hiding the data's edge. */
  fadeFromKm = 1.8,
  fadeToKm = 2.4,
): THREE.BufferGeometry | null {
  // Finest imagery first; a point outside it falls back to the next level.
  const samplers = imagery.map((level) => ({
    sample: makeSampler(level.canvas, level.patch),
    contains: (x: number, z: number) =>
      Math.abs(x - level.patch.centreX) < level.patch.sizeKm / 2 &&
      Math.abs(z - level.patch.centreZ) < level.patch.sizeKm / 2,
  }));
  const sample = (x: number, z: number) => {
    const level = samplers.find((s) => s.contains(x, z)) ?? samplers[0];
    return level.sample(x, z);
  };
  const pieces: THREE.BufferGeometry[] = [];

  for (const building of file.buildings) {
    const radius = Math.hypot(building[1], building[2]) / 1000;
    const taper =
      1 -
      Math.min(1, Math.max(0, (radius - fadeFromKm) / (fadeToKm - fadeFromKm)));
    if (taper <= 0) continue;
    const height = (building[0] / 1000) * taper;
    const shape = new THREE.Shape();
    for (let i = 1; i < building.length; i += 2) {
      // Shape plane: x east, y north. Extruded along +z, then rotated so the
      // extrusion points up and north becomes negative z.
      const x = building[i] / 1000;
      const y = -building[i + 1] / 1000;
      if (i === 1) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    shape.closePath();
    let geometry: THREE.BufferGeometry;
    try {
      geometry = new THREE.ExtrudeGeometry(shape, {
        depth: height,
        bevelEnabled: false,
        curveSegments: 1,
      });
    } catch {
      continue;
    }
    geometry.rotateX(-Math.PI / 2);
    // Sit the building on the ground beneath its first corner.
    const baseX = building[1] / 1000;
    const baseZ = building[2] / 1000;
    geometry.translate(0, sampleHeight(grid, baseX, baseZ) / 1000, 0);
    // ExtrudeGeometry carries a uv attribute we do not need; drop it so
    // every piece has the same attributes and can be merged.
    geometry.deleteAttribute("uv");
    pieces.push(geometry);
  }
  if (pieces.length === 0) return null;

  const merged = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  if (!merged) return null;
  merged.computeVertexNormals();

  const positions = merged.attributes.position as THREE.BufferAttribute;
  const normals = merged.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i++) {
    const [r, g, b] = sample(positions.getX(i), positions.getZ(i));
    const shade = normals.getY(i) > 0.5 ? 1 : WALL_SHADE;
    colors[i * 3] = r * shade;
    colors[i * 3 + 1] = g * shade;
    colors[i * 3 + 2] = b * shade;
  }
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return merged;
}
