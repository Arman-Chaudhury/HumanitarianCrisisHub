"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Atmosphere, DescentPlace } from "./places";
import { DEFAULT_ATMOSPHERE, DIVE_MS } from "./places";
import { buildBuildings, loadBuildingsFile } from "./buildings";
import {
  loadImagery,
  loadTerrain,
  makePatch,
  sampleHeight,
  type HeightGrid,
  type Patch,
} from "./tiles";

/* ── Ground levels ─────────────────────────────────────────────────────────
 * Four square patches of imagery, nested, each finer than the one around it.
 * Heights come from one terrain grid covering the middle patch; the far patch
 * is flat at the place's base elevation and hidden in haze. Sizes below are
 * for a point near the equator and shrink with latitude.
 *
 *   far      z11 × 6 tiles   ≈ 113 km   flat
 *   mid      z13 × 8 tiles   ≈  38 km   relief from z12 terrain
 *   near     z15 × 8 tiles   ≈   9 km   relief from the same grid
 *   landing  z18 × 12 tiles  ≈ 1.8 km   0.5 m imagery under the final pass
 */
const FAR = { z: 11, n: 6 };
const MID = { z: 13, n: 8 };
const NEAR = { z: 15, n: 8 };
const LANDING = { z: 18, n: 12 };
const TERRAIN = { z: 12, n: 4 };
/** Tiles to load in total; used for the progress figure. */
export const TILE_COUNT =
  FAR.n ** 2 + MID.n ** 2 + NEAR.n ** 2 + LANDING.n ** 2 + TERRAIN.n ** 2;
/** With a dated image for the ground, the landing tiles are not fetched. */
const TILE_COUNT_WITH_EVIDENCE = TILE_COUNT - LANDING.n ** 2 + 1;

const KM_PER_DEG_LAT = 110.574;
const kmPerDegLng = (lat: number) =>
  111.32 * Math.cos((lat * Math.PI) / 180);

/**
 * A dated satellite image to lay over the ground at the place, so the dive
 * lands on the same frame the evidence comparison starts from.
 */
export interface EvidenceGround {
  url: string;
  /** [west, south, east, north] in degrees. */
  bbox: [number, number, number, number];
  credit: string;
  /** Wider view from the same day, replacing the undated tiles around the place. */
  context?: { url: string; bbox: [number, number, number, number] };
}

/** A square of ground placed by its geographic bounds in the local frame. */
function patchFromBbox(
  bbox: [number, number, number, number],
  lat: number,
  lng: number,
) {
  const [west, south, east, north] = bbox;
  const centreLat = (south + north) / 2;
  const centreLng = (west + east) / 2;
  return {
    sizeKm: (east - west) * kmPerDegLng(centreLat),
    centreX: (centreLng - lng) * kmPerDegLng(lat),
    centreZ: -(centreLat - lat) * KM_PER_DEG_LAT,
  };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`could not load ${url}`));
    image.src = url;
  });
}

/**
 * Blends a sharp undated patch into the dated ground beneath it: its colour
 * balance is matched to the dated image over the same ground (a gain per
 * channel, nothing more), and its edges fade out so the join does not show.
 */
function blendIntoGround(
  canvas: HTMLCanvasElement,
  patch: Pick<Patch, "sizeKm" | "centreX" | "centreZ">,
  ground: HTMLImageElement,
  groundPatch: Pick<Patch, "sizeKm" | "centreX" | "centreZ">,
  featherFraction: number,
) {
  const SAMPLE = 64;
  const mean = (
    source: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
  ) => {
    const small = document.createElement("canvas");
    small.width = small.height = SAMPLE;
    const context = small.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(source, sx, sy, sw, sh, 0, 0, SAMPLE, SAMPLE);
    const pixels = context.getImageData(0, 0, SAMPLE, SAMPLE).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      sum[0] += pixels[i];
      sum[1] += pixels[i + 1];
      sum[2] += pixels[i + 2];
    }
    return sum.map((value) => value / (SAMPLE * SAMPLE));
  };
  // The part of the dated image under this patch.
  const scale = ground.naturalWidth / groundPatch.sizeKm;
  const groundLeft = groundPatch.centreX - groundPatch.sizeKm / 2;
  const groundTop = groundPatch.centreZ - groundPatch.sizeKm / 2;
  const left = (patch.centreX - patch.sizeKm / 2 - groundLeft) * scale;
  const top = (patch.centreZ - patch.sizeKm / 2 - groundTop) * scale;
  const side = patch.sizeKm * scale;
  const want = mean(ground, left, top, side, side);
  const have = mean(canvas, 0, 0, canvas.width, canvas.height);
  const gain =
    want && have
      ? want.map((w, i) =>
          Math.min(1.6, Math.max(0.6, w / Math.max(1, have[i]))),
        )
      : [1, 1, 1];

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const pixels = image.data;
  const feather = Math.max(1, Math.round(width * featherFraction));
  for (let y = 0; y < height; y++) {
    const edgeY = Math.min(y, height - 1 - y);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      pixels[i] = Math.min(255, pixels[i] * gain[0]);
      pixels[i + 1] = Math.min(255, pixels[i + 1] * gain[1]);
      pixels[i + 2] = Math.min(255, pixels[i + 2] * gain[2]);
      const edge = Math.min(edgeY, x, width - 1 - x);
      if (edge < feather) {
        const t = edge / feather;
        pixels[i + 3] = Math.round(255 * t * t * (3 - 2 * t));
      }
    }
  }
  context.putImageData(image, 0, 0);
}

/* ── Camera path ─────────────────────────────────────────────────────────── */
const START_ALTITUDE_KM = 20;
/** Low enough that buildings stand against the skyline. */
const END_ALTITUDE_KM = 0.16;
const START_PITCH = -88;
/** Nearly level: looking across the city, not down at it. */
const END_PITCH = -7;
const HEADING_SWING = -35;
const FOV = 55;
/** Slow turn around the place once the descent has finished, degrees per second. */
const DRIFT_DEG_PER_S = 1.0;
/** Bank into the turn, as an aircraft would, degrees at the steepest point. */
const BANK_DEG = 5;
/** Gentle rise and fall after arrival, so the camera feels airborne. */
const BOB_KM = 0.004;
const BOB_PERIOD_MS = 5200;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/* ── Sun and air ─────────────────────────────────────────────────────────── */

/**
 * Where the sun stands over a place at a local solar hour, as a unit vector
 * in scene units (x east, y up, z south). Standard declination and hour-angle
 * formulae; accurate to a degree or so, which is all the light needs.
 */
export function sunDirection(
  lat: number,
  month: number,
  hour: number,
): THREE.Vector3 {
  const dayOfYear = (month - 1) * 30.4 + 15;
  const declination = toRadians(
    23.44 * Math.sin(toRadians((360 / 365) * (284 + dayOfYear))),
  );
  const hourAngle = toRadians(15 * (hour - 12));
  const phi = toRadians(lat);
  const sinElevation =
    Math.sin(phi) * Math.sin(declination) +
    Math.cos(phi) * Math.cos(declination) * Math.cos(hourAngle);
  const elevation = Math.asin(sinElevation);
  const cosAzimuth =
    (Math.sin(declination) - Math.sin(phi) * sinElevation) /
    (Math.cos(phi) * Math.cos(elevation));
  let azimuth = Math.acos(Math.min(1, Math.max(-1, cosAzimuth)));
  if (hourAngle > 0) azimuth = 2 * Math.PI - azimuth;
  // Azimuth is clockwise from north; north is negative z.
  return new THREE.Vector3(
    Math.cos(elevation) * Math.sin(azimuth),
    Math.sin(elevation),
    -Math.cos(elevation) * Math.cos(azimuth),
  ).normalize();
}

/** The sun reddens and dims as it drops toward the horizon. */
function sunColor(elevation: number): THREE.Color {
  const low = new THREE.Color("#ffb070");
  const high = new THREE.Color("#fff6e8");
  return low.lerp(high, clamp01(elevation / 0.6));
}

interface Air {
  atmosphere: Atmosphere;
  sun: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  haze: THREE.Color;
  zenith: THREE.Color;
  /** Sky colour as a light source: paler than the sky looks. */
  skyLight: THREE.Color;
}

function makeAir(place: DescentPlace): Air {
  const atmosphere = { ...DEFAULT_ATMOSPHERE, ...place.atmosphere };
  const sun = sunDirection(place.lat, atmosphere.month, atmosphere.hour);
  // Keep the sun off the ground even for an hour chosen after sunset.
  sun.y = Math.max(sun.y, 0.08);
  sun.normalize();
  return {
    atmosphere,
    sun,
    sunColor: sunColor(sun.y),
    // A low sun strikes flat ground obliquely, so its intensity rises as it
    // drops, keeping the lit levels as bright as the unlit imagery around them.
    sunIntensity: 0.9 + 0.8 * (1 - clamp01(sun.y / 0.6)),
    haze: new THREE.Color(atmosphere.haze),
    zenith: new THREE.Color(atmosphere.zenith),
    skyLight: new THREE.Color(atmosphere.zenith).lerp(
      new THREE.Color("#ffffff"),
      0.55,
    ),
  };
}

interface GroundLevel {
  geometry: THREE.BufferGeometry;
  texture: THREE.CanvasTexture;
  position: THREE.Vector3;
  /** Lit and shadowed; only the inner levels, where buildings stand. */
  lit: boolean;
  /** Has faded edges, so it is drawn with alpha over the level beneath. */
  transparent?: boolean;
}

interface Built {
  levels: GroundLevel[];
  buildings: THREE.BufferGeometry | null;
  targetHeightKm: number;
}

function makeTexture(
  source: HTMLCanvasElement | HTMLImageElement,
  anisotropy: number,
) {
  const texture = new THREE.CanvasTexture(source);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}

/** A square of ground lying in the XZ plane, with heights from the grid. */
function makeGround(
  patch: Pick<Patch, "sizeKm" | "centreX" | "centreZ">,
  segments: number,
  grid: HeightGrid | null,
  baseKm: number,
): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(
    patch.sizeKm,
    patch.sizeKm,
    segments,
    segments,
  );
  // Lay the plane flat: plane (x, y) becomes world (x, 0, -y), so the top of
  // the texture faces north (negative z).
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i) + patch.centreX;
    const z = positions.getZ(i) + patch.centreZ;
    positions.setY(i, grid ? sampleHeight(grid, x, z) / 1000 : baseKm);
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

async function build(
  place: DescentPlace,
  anisotropy: number,
  onProgress: () => void,
  evidenceGround?: EvidenceGround,
): Promise<Built> {
  const { lat, lng } = place;
  const terrainPatch = makePatch(lat, lng, TERRAIN.z, TERRAIN.n);
  // The middle imagery patch covers exactly the terrain patch, so the heights
  // and the picture line up.
  const scale = 2 ** (MID.z - TERRAIN.z);
  const midPatch: Patch = {
    ...terrainPatch,
    z: MID.z,
    x0: terrainPatch.x0 * scale,
    y0: terrainPatch.y0 * scale,
    n: TERRAIN.n * scale,
  };
  const farPatch = makePatch(lat, lng, FAR.z, FAR.n);
  const nearPatch = makePatch(lat, lng, NEAR.z, NEAR.n);
  const landingPatch = makePatch(lat, lng, LANDING.z, LANDING.n);
  const sharpPatch = place.sharp
    ? makePatch(lat, lng, place.sharp.z, place.sharp.n)
    : null;

  const context = evidenceGround?.context;
  const counted = (url: string) =>
    loadImage(url).then((image) => {
      onProgress();
      return image;
    });
  const [
    grid,
    farCanvas,
    midCanvas,
    nearCanvas,
    landingCanvas,
    evidenceImage,
    contextImage,
    sharpCanvas,
    buildingsFile,
  ] = await Promise.all([
    loadTerrain(terrainPatch, onProgress),
    loadImagery(farPatch, onProgress),
    // A dated context view replaces the middle and near undated tiles, and
    // the dated place view replaces the finest ones.
    context ? null : loadImagery(midPatch, onProgress),
    context ? null : loadImagery(nearPatch, onProgress),
    evidenceGround ? null : loadImagery(landingPatch, onProgress),
    evidenceGround ? counted(evidenceGround.url) : null,
    context ? counted(context.url) : null,
    sharpPatch ? loadImagery(sharpPatch, onProgress) : null,
    loadBuildingsFile(place.slug),
  ]);

  const baseKm = place.elevation / 1000;
  const buildings = buildingsFile
    ? buildBuildings(
        buildingsFile,
        grid,
        [
          landingCanvas
            ? { canvas: landingCanvas, patch: landingPatch }
            : null,
          nearCanvas ? { canvas: nearCanvas, patch: nearPatch } : null,
        ].filter((source): source is NonNullable<typeof source> => !!source),
      )
    : null;

  // The middle ground: the dated context view, or the undated tiles.
  const middleLevels: GroundLevel[] =
    context && contextImage
      ? [
          (() => {
            const patch = patchFromBbox(context.bbox, lat, lng);
            return {
              geometry: makeGround(patch, 256, grid, baseKm),
              texture: makeTexture(contextImage, anisotropy),
              position: new THREE.Vector3(patch.centreX, 0.002, patch.centreZ),
              lit: true,
            };
          })(),
        ]
      : [
          {
            geometry: makeGround(midPatch, 256, grid, baseKm),
            texture: makeTexture(midCanvas as HTMLCanvasElement, anisotropy),
            position: new THREE.Vector3(midPatch.centreX, 0, midPatch.centreZ),
            lit: false,
          },
          {
            geometry: makeGround(nearPatch, 192, grid, baseKm),
            texture: makeTexture(nearCanvas as HTMLCanvasElement, anisotropy),
            position: new THREE.Vector3(
              nearPatch.centreX,
              0.003,
              nearPatch.centreZ,
            ),
            lit: true,
          },
        ];

  // The dated image, placed by its own bounds in the local frame.
  let topLevel: GroundLevel;
  if (evidenceGround && evidenceImage) {
    const patch = patchFromBbox(evidenceGround.bbox, lat, lng);
    topLevel = {
      geometry: makeGround(patch, 192, grid, baseKm),
      texture: makeTexture(evidenceImage, anisotropy),
      position: new THREE.Vector3(patch.centreX, 0.006, patch.centreZ),
      lit: true,
    };
  } else {
    topLevel = {
      geometry: makeGround(landingPatch, 96, grid, baseKm),
      texture: makeTexture(landingCanvas as HTMLCanvasElement, anisotropy),
      position: new THREE.Vector3(
        landingPatch.centreX,
        0.006,
        landingPatch.centreZ,
      ),
      lit: true,
    };
  }

  // The sharpest imagery there is of the place itself, over everything else,
  // toned and feathered to sit in the dated ground around it.
  const sharpLevels: GroundLevel[] = [];
  if (sharpPatch && sharpCanvas) {
    if (evidenceGround && evidenceImage) {
      blendIntoGround(
        sharpCanvas,
        sharpPatch,
        evidenceImage,
        patchFromBbox(evidenceGround.bbox, lat, lng),
        0.1,
      );
    }
    sharpLevels.push({
      geometry: makeGround(sharpPatch, 128, grid, baseKm),
      texture: makeTexture(sharpCanvas, anisotropy),
      position: new THREE.Vector3(
        sharpPatch.centreX,
        0.009,
        sharpPatch.centreZ,
      ),
      lit: true,
      transparent: true,
    });
  }

  return {
    targetHeightKm: sampleHeight(grid, 0, 0) / 1000,
    buildings,
    levels: [
      {
        geometry: makeGround(farPatch, 1, null, baseKm - 0.002),
        texture: makeTexture(farCanvas, anisotropy),
        position: new THREE.Vector3(farPatch.centreX, 0, farPatch.centreZ),
        lit: false,
      },
      ...middleLevels,
      topLevel,
      ...sharpLevels,
    ],
  };
}

interface GroundProps {
  place: DescentPlace;
  evidenceGround?: EvidenceGround;
  timeRef: MutableRefObject<number>;
  onReady: () => void;
  onProgress?: (loaded: number, total: number) => void;
}

function Ground({
  place,
  evidenceGround,
  timeRef,
  onReady,
  onProgress,
}: GroundProps) {
  const { gl, camera } = useThree();
  const [built, setBuilt] = useState<Built | null>(null);
  const target = useRef(new THREE.Vector3());
  const offset = useRef(new THREE.Vector3());

  useEffect(() => {
    let cancelled = false;
    let loaded = 0;
    const total =
      (evidenceGround?.context
        ? FAR.n ** 2 + TERRAIN.n ** 2 + 2
        : evidenceGround
          ? TILE_COUNT_WITH_EVIDENCE
          : TILE_COUNT) + (place.sharp ? place.sharp.n ** 2 : 0);
    const anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    build(
      place,
      anisotropy,
      () => {
        loaded += 1;
        onProgress?.(loaded, total);
      },
      evidenceGround,
    )
      .then((result) => {
        if (cancelled) return;
        setBuilt(result);
        onReady();
      })
      .catch(() => {
        // The haze stays up and the overlay moves on to the photographs.
        if (!cancelled) onReady();
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place]);

  useEffect(() => {
    if (!built) return;
    return () => {
      for (const level of built.levels) {
        level.geometry.dispose();
        level.texture.dispose();
      }
      built.buildings?.dispose();
    };
  }, [built]);

  useFrame(() => {
    const ms = timeRef.current;
    const u = clamp01(ms / DIVE_MS);
    const t = easeInOutSine(u);
    const after = Math.max(0, ms - DIVE_MS);
    const endAltitude = place.endAltitudeKm ?? END_ALTITUDE_KM;
    const endPitch = place.endPitch ?? END_PITCH;
    const altitude =
      START_ALTITUDE_KM * Math.pow(endAltitude / START_ALTITUDE_KM, t) +
      BOB_KM * Math.sin((after / BOB_PERIOD_MS) * Math.PI * 2);
    const pitch = toRadians(START_PITCH + (endPitch - START_PITCH) * t);
    const drift = (after / 1000) * DRIFT_DEG_PER_S;
    const heading = toRadians(place.heading + HEADING_SWING * (1 - t) + drift);
    const distance = altitude / Math.tan(-pitch);

    target.current.set(0, built?.targetHeightKm ?? place.elevation / 1000, 0);
    offset.current.set(
      -Math.sin(heading) * distance,
      altitude,
      Math.cos(heading) * distance,
    );
    camera.position.copy(target.current).add(offset.current);
    camera.lookAt(target.current);
    // The heading swings fastest mid-dive; bank into it, then level off.
    const turnRate = Math.sin(Math.PI * u);
    camera.rotateZ(toRadians(BANK_DEG) * Math.sign(HEADING_SWING) * turnRate);
  });

  if (!built) return null;
  return (
    <>
      {built.levels.map((level, index) => (
        <mesh
          key={index}
          geometry={level.geometry}
          position={level.position}
          receiveShadow={level.lit}
        >
          {/* Satellite imagery already carries the sun's shading, so the
              outer levels are unlit; the inner ones take building shadows.
              Each level is pulled slightly toward the camera in depth, so a
              finer level never pokes through the one laid over it. */}
          {level.lit ? (
            <meshLambertMaterial
              map={level.texture}
              transparent={!!level.transparent}
              polygonOffset
              polygonOffsetFactor={-2 * index}
              polygonOffsetUnits={-2 * index}
            />
          ) : (
            <meshBasicMaterial
              map={level.texture}
              polygonOffset
              polygonOffsetFactor={-2 * index}
              polygonOffsetUnits={-2 * index}
            />
          )}
        </mesh>
      ))}
      {built.buildings && (
        <mesh geometry={built.buildings} castShadow receiveShadow>
          <meshLambertMaterial vertexColors />
        </mesh>
      )}
    </>
  );
}

/**
 * Sky that meets the haze at the horizon, warms toward the sun, and carries
 * the sun itself with its glare. Drawn without fog.
 */
function Sky({ air }: { air: Air }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          horizon: { value: air.haze },
          zenith: { value: air.zenith },
          sunDir: { value: air.sun },
          sunColor: { value: air.sunColor },
        },
        vertexShader: `
          varying vec3 vDirection;
          void main() {
            vDirection = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform vec3 horizon;
          uniform vec3 zenith;
          uniform vec3 sunDir;
          uniform vec3 sunColor;
          varying vec3 vDirection;
          void main() {
            vec3 dir = normalize(vDirection);
            float up = clamp(dir.y, 0.0, 1.0);
            vec3 col = mix(horizon, zenith, pow(up, 0.5));

            // The haze brightens and warms on the sun's side of the sky.
            vec3 flatDir = normalize(vec3(dir.x, 0.0, dir.z));
            vec3 flatSun = normalize(vec3(sunDir.x, 0.0, sunDir.z));
            float toward = max(dot(flatDir, flatSun), 0.0);
            col = mix(col, sunColor, pow(toward, 6.0) * (1.0 - up) * 0.35);

            // Sun disc and the glare around it.
            float cosAngle = max(dot(dir, sunDir), 0.0);
            float glare = pow(cosAngle, 24.0) * 0.35 + pow(cosAngle, 350.0) * 0.6;
            float disc = smoothstep(0.9995, 0.9999, cosAngle);
            col += sunColor * (glare + disc * 1.5);

            gl_FragColor = vec4(col, 1.0);
            // Same output conversion as the ground materials, so the sky
            // meets the fog at the horizon without a seam.
            #include <colorspace_fragment>
          }`,
      }),
    [air],
  );
  return (
    <mesh material={material} renderOrder={-1}>
      <sphereGeometry args={[800, 48, 32]} />
    </mesh>
  );
}

export interface TerrainSceneProps {
  place: DescentPlace;
  /** Dated image to land on instead of the finest undated tiles. */
  evidenceGround?: EvidenceGround;
  /** Milliseconds since the dive began, read every frame. */
  timeRef: MutableRefObject<number>;
  onReady: () => void;
  onProgress?: (loaded: number, total: number) => void;
}

/**
 * The real ground around a place, seen from a camera that descends from
 * high altitude to a low pass over it. Imagery, terrain and buildings come
 * from open data; nothing here is invented.
 */
export default function TerrainScene(props: TerrainSceneProps) {
  const air = useMemo(() => makeAir(props.place), [props.place]);
  const haze = `#${air.haze.getHexString()}`;
  const visibility = air.atmosphere.visibilityKm;
  return (
    <Canvas
      shadows
      camera={{ fov: FOV, near: 0.05, far: 1500, position: [0, 20, 1] }}
      dpr={[1, 1.5]}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      style={{ background: haze }}
    >
      <color attach="background" args={[haze]} />
      <fog attach="fog" args={[haze, visibility * 0.07, visibility]} />
      {/* Sky light from above, haze-coloured bounce from the ground. */}
      {/* Strong enough that flat lit ground matches the unlit imagery beyond it,
          which already carries the real sun's shading. */}
      <hemisphereLight args={[air.skyLight, air.haze, 1.9]} />
      <directionalLight
        castShadow
        color={air.sunColor}
        intensity={air.sunIntensity}
        position={[air.sun.x * 30, air.sun.y * 30, air.sun.z * 30]}
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.00005}
        shadow-camera-near={1}
        shadow-camera-far={80}
        shadow-camera-left={-3}
        shadow-camera-right={3}
        shadow-camera-top={3}
        shadow-camera-bottom={-3}
      />
      <Sky air={air} />
      <Ground {...props} />
    </Canvas>
  );
}
