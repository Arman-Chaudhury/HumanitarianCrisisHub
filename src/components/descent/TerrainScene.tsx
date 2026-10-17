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
import type { DescentPlace } from "./places";
import { DIVE_MS } from "./places";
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
 *   landing  z17 × 12 tiles  ≈ 3.5 km   1 m imagery under the final pass
 */
const FAR = { z: 11, n: 6 };
const MID = { z: 13, n: 8 };
const NEAR = { z: 15, n: 8 };
const LANDING = { z: 17, n: 12 };
const TERRAIN = { z: 12, n: 4 };
/** Tiles to load in total; used for the progress figure. */
export const TILE_COUNT =
  FAR.n ** 2 + MID.n ** 2 + NEAR.n ** 2 + LANDING.n ** 2 + TERRAIN.n ** 2;

/* ── Atmosphere ──────────────────────────────────────────────────────────── */
const HAZE = "#e3dfd3";
const ZENITH = "#7ea6cb";
const SUN_COLOR = "#fff3e0";
/** Sun direction, scene units: afternoon light from the west-south-west. */
const SUN_POSITION: [number, number, number] = [-14, 18, 9];

/* ── Camera path ─────────────────────────────────────────────────────────── */
const START_ALTITUDE_KM = 20;
const END_ALTITUDE_KM = 0.6;
const START_PITCH = -88;
const END_PITCH = -16;
const HEADING_SWING = -35;
const FOV = 55;
/** Slow turn around the place once the descent has finished, degrees per second. */
const DRIFT_DEG_PER_S = 1.0;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

interface GroundLevel {
  geometry: THREE.BufferGeometry;
  texture: THREE.CanvasTexture;
  position: THREE.Vector3;
  /** Lit and shadowed; only the inner levels, where buildings stand. */
  lit: boolean;
}

interface Built {
  levels: GroundLevel[];
  buildings: THREE.BufferGeometry | null;
  targetHeightKm: number;
}

function makeTexture(canvas: HTMLCanvasElement, anisotropy: number) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}

/** A square of ground lying in the XZ plane, with heights from the grid. */
function makeGround(
  patch: Patch,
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

  const [grid, farCanvas, midCanvas, nearCanvas, landingCanvas, buildingsFile] =
    await Promise.all([
      loadTerrain(terrainPatch, onProgress),
      loadImagery(farPatch, onProgress),
      loadImagery(midPatch, onProgress),
      loadImagery(nearPatch, onProgress),
      loadImagery(landingPatch, onProgress),
      loadBuildingsFile(place.slug),
    ]);

  const baseKm = place.elevation / 1000;
  const buildings = buildingsFile
    ? buildBuildings(buildingsFile, grid, [
        { canvas: landingCanvas, patch: landingPatch },
        { canvas: nearCanvas, patch: nearPatch },
      ])
    : null;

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
      {
        geometry: makeGround(midPatch, 256, grid, baseKm),
        texture: makeTexture(midCanvas, anisotropy),
        position: new THREE.Vector3(midPatch.centreX, 0, midPatch.centreZ),
        lit: false,
      },
      {
        geometry: makeGround(nearPatch, 192, grid, baseKm),
        texture: makeTexture(nearCanvas, anisotropy),
        position: new THREE.Vector3(
          nearPatch.centreX,
          0.003,
          nearPatch.centreZ,
        ),
        lit: true,
      },
      {
        geometry: makeGround(landingPatch, 96, grid, baseKm),
        texture: makeTexture(landingCanvas, anisotropy),
        position: new THREE.Vector3(
          landingPatch.centreX,
          0.006,
          landingPatch.centreZ,
        ),
        lit: true,
      },
    ],
  };
}

interface GroundProps {
  place: DescentPlace;
  timeRef: MutableRefObject<number>;
  onReady: () => void;
  onProgress?: (loaded: number, total: number) => void;
}

function Ground({ place, timeRef, onReady, onProgress }: GroundProps) {
  const { gl, camera } = useThree();
  const [built, setBuilt] = useState<Built | null>(null);
  const target = useRef(new THREE.Vector3());
  const offset = useRef(new THREE.Vector3());

  useEffect(() => {
    let cancelled = false;
    let loaded = 0;
    const anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    build(place, anisotropy, () => {
      loaded += 1;
      onProgress?.(loaded, TILE_COUNT);
    })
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
    const t = easeInOutSine(clamp01(ms / DIVE_MS));
    const altitude =
      START_ALTITUDE_KM * Math.pow(END_ALTITUDE_KM / START_ALTITUDE_KM, t);
    const pitch = toRadians(START_PITCH + (END_PITCH - START_PITCH) * t);
    const drift = (Math.max(0, ms - DIVE_MS) / 1000) * DRIFT_DEG_PER_S;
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
              outer levels are unlit; the inner ones take building shadows. */}
          {level.lit ? (
            <meshLambertMaterial map={level.texture} />
          ) : (
            <meshBasicMaterial map={level.texture} />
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

/** Pale sky that meets the haze at the horizon. Drawn without fog. */
function Sky() {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          horizon: { value: new THREE.Color(HAZE) },
          zenith: { value: new THREE.Color(ZENITH) },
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
          varying vec3 vDirection;
          void main() {
            float up = clamp(vDirection.y, 0.0, 1.0);
            gl_FragColor = vec4(mix(horizon, zenith, pow(up, 0.5)), 1.0);
          }`,
      }),
    [],
  );
  return (
    <mesh material={material} renderOrder={-1}>
      <sphereGeometry args={[800, 24, 16]} />
    </mesh>
  );
}

export interface TerrainSceneProps {
  place: DescentPlace;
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
  return (
    <Canvas
      shadows
      camera={{ fov: FOV, near: 0.05, far: 1500, position: [0, 20, 1] }}
      dpr={[1, 1.5]}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      style={{ background: HAZE }}
    >
      <color attach="background" args={[HAZE]} />
      <fog attach="fog" args={[HAZE, 5, 70]} />
      <hemisphereLight args={["#dfe8f2", "#b8a98e", 0.5]} />
      <directionalLight
        castShadow
        color={SUN_COLOR}
        intensity={0.68}
        position={SUN_POSITION}
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.00005}
        shadow-camera-near={1}
        shadow-camera-far={60}
        shadow-camera-left={-3}
        shadow-camera-right={3}
        shadow-camera-top={3}
        shadow-camera-bottom={-3}
      />
      <Sky />
      <Ground {...props} />
    </Canvas>
  );
}
