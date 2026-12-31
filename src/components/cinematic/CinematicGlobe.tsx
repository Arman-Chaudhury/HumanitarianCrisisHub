"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { Crisis } from "@/types/crisis";
import EarthLayers from "./EarthLayers";
import Hotspot from "./Hotspot";
import CrisisOutline from "./CrisisOutline";
import { fitDistance, loadOutlines, type Outlines } from "./outlines";
import { getStatusColor } from "@/lib/statusColors";
import {
  ORBITAL_DISTANCE,
  ORBITAL_FOV,
  ZOOM_MAX,
  ZOOM_MIN,
  type LabelBounds,
  type ViewShift,
} from "./constants";

/* ── Camera waypoints ──────────────────────────────────────────────────────
 * Horizon: camera close and looking up, so the Earth fills the bottom of the
 * frame as a curved horizon. Orbital: camera pulled back and centred, the
 * whole sphere visible, markers readable, OrbitControls active.
 * CinematicExplorer drives the move between them from scroll position.
 */
// Looking further up pushes the horizon down the screen, leaving room for
// the headline on the page background above it.
const HORIZON_POS = new THREE.Vector3(0, -0.45, 3.3);
const HORIZON_LOOK = new THREE.Vector3(0, 2.7, 0);
const HORIZON_FOV = 52;

const ORBITAL_POS = new THREE.Vector3(0, 0, ORBITAL_DISTANCE);
const ORBITAL_LOOK = new THREE.Vector3(0, 0, 0);

/** Progress range over which the horizon → orbital camera move plays.
 *  Ends early so the globe is ready to interact as soon as the title clears. */
const TRANSITION_START = 0.12;
const TRANSITION_END = 0.3;

/** Camera-distance bounds for the interactive zoom buttons. */
export { ZOOM_MIN, ZOOM_MAX };
export const ZOOM_DEFAULT = ORBITAL_DISTANCE;

/** OrbitControls' polar limits. Focusing on a marker respects them too. */
const MIN_POLAR = Math.PI * 0.2;
const MAX_POLAR = Math.PI * 0.8;

/** Minimum facing-dot so only front-hemisphere spots get labels. */
const LABEL_MIN_FACING = 0.3;

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

interface CinematicGlobeProps {
  crises: Crisis[];
  /** Mutable scroll-progress 0..1 — read every frame to drive the camera. */
  progressRef: MutableRefObject<number>;
  selectedSlug: string | null;
  /** True only during Stage B; gates OrbitControls + hotspot clicks. */
  interactive: boolean;
  /** Target camera distance while interactive — driven by the zoom buttons. */
  zoomTargetRef: MutableRefObject<number>;
  onSelectCrisis: (slug: string) => void;
  /**
   * Called with the angular extent (degrees) of a clicked crisis so the host
   * can choose a camera distance for its frame. When omitted, the globe
   * writes fitDistance(extent) to zoomTargetRef itself.
   */
  onFocusExtent?: (extent: number) => void;
  /** Mobile profile: day-map only, lower DPR, camera starts orbital. */
  lite?: boolean;
  /** Fetch the 8192-pixel surface map as well; for a globe filling a large screen. */
  uhd?: boolean;
  /** Mount OrbitControls while interactive (off on touch so pages still scroll). */
  allowDrag?: boolean;
  /** Render hotspot name labels. */
  showLabels?: boolean;
  /** Stop the render loop entirely (used once the user has scrolled past the globe). */
  paused?: boolean;
  /** Automatically rotate only for the lightweight touch explorer. */
  autoRotate?: boolean;
  /** Moves the globe off-centre without resizing the canvas. */
  viewShiftRef?: MutableRefObject<ViewShift>;
  /** Restricts hotspot labels to part of the canvas. */
  labelBoundsRef?: MutableRefObject<LabelBounds | null>;
  /** Start the camera in orbit, at full quality, with no horizon opening. */
  startOrbital?: boolean;
  /**
   * A crisis the host wants centred and framed, chosen somewhere other than
   * on the globe (a search, a link). Bump focusNonce to ask again for the
   * same crisis.
   */
  focusSlug?: string | null;
  focusNonce?: number;
}

/**
 * ViewShiftRig slides the rendered image sideways by offsetting the camera's
 * projection. The canvas keeps its size, so nothing is reallocated while the
 * globe travels from the centre of the screen into the explorer frame.
 */
function ViewShiftRig({
  viewShiftRef,
}: {
  viewShiftRef: MutableRefObject<ViewShift>;
}) {
  const { camera, size } = useThree();

  useFrame(() => {
    const perspective = camera as THREE.PerspectiveCamera;
    const { x, y } = viewShiftRef.current;
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) {
      if (perspective.view?.enabled) perspective.clearViewOffset();
      return;
    }
    perspective.setViewOffset(
      size.width,
      size.height,
      x,
      y,
      size.width,
      size.height,
    );
  });

  return null;
}

/**
 * ZoomRig — dollies the camera toward the button-driven target distance while
 * OrbitControls owns rotation. Wheel stays reserved for page scroll, so zoom
 * comes only from the on-screen buttons. OrbitControls re-derives its
 * spherical state from camera.position each update, so an external dolly
 * composes cleanly with user rotation.
 */
function ZoomRig({
  zoomTargetRef,
  interactive,
}: {
  zoomTargetRef: MutableRefObject<number>;
  interactive: boolean;
}) {
  const { camera } = useThree();
  useFrame((_state, delta) => {
    if (!interactive) return;
    const dist = camera.position.length();
    const next = THREE.MathUtils.damp(dist, zoomTargetRef.current, 4, delta);
    camera.position.multiplyScalar(next / dist);
  });
  return null;
}

/**
 * CameraRig — the heart of the horizon → orbital flow. Lerps camera position,
 * lookAt, and FOV every frame from a ref-driven scroll progress. Stays out of
 * the way during Stage B so OrbitControls owns the camera; resumes lerping
 * the moment the user scrolls back out, picking up from wherever the user
 * left it.
 */
function CameraRig({
  progressRef,
  interactive,
}: {
  progressRef: MutableRefObject<number>;
  interactive: boolean;
}) {
  const { camera } = useThree();
  const targetPos = useRef(new THREE.Vector3());
  const targetLook = useRef(new THREE.Vector3());
  const currentLook = useRef(new THREE.Vector3().copy(HORIZON_LOOK));

  useFrame((_state, delta) => {
    if (interactive) return; // OrbitControls owns the camera in Stage B

    const p = progressRef.current;

    if (p <= TRANSITION_START) {
      targetPos.current.copy(HORIZON_POS);
      targetLook.current.copy(HORIZON_LOOK);
    } else if (p >= TRANSITION_END) {
      targetPos.current.copy(ORBITAL_POS);
      targetLook.current.copy(ORBITAL_LOOK);
    } else {
      const t = easeInOutCubic(
        (p - TRANSITION_START) / (TRANSITION_END - TRANSITION_START),
      );
      targetPos.current.lerpVectors(HORIZON_POS, ORBITAL_POS, t);
      targetLook.current.lerpVectors(HORIZON_LOOK, ORBITAL_LOOK, t);
    }

    // Ease toward the scrub-driven target instead of snapping to it. This
    // matters most when scrolling out of Stage B: OrbitControls may have left
    // the camera anywhere, and a direct copy() produced a visible jump. The
    // damping constant is framerate-independent.
    const k = 1 - Math.pow(0.0001, delta);
    camera.position.lerp(targetPos.current, k);
    currentLook.current.lerp(targetLook.current, k);
    camera.lookAt(currentLook.current);

    const cam = camera as THREE.PerspectiveCamera;
    let targetFov = ORBITAL_FOV;
    if (p <= TRANSITION_START) targetFov = HORIZON_FOV;
    else if (p < TRANSITION_END) {
      const t = easeInOutCubic(
        (p - TRANSITION_START) / (TRANSITION_END - TRANSITION_START),
      );
      targetFov = HORIZON_FOV + (ORBITAL_FOV - HORIZON_FOV) * t;
    }
    cam.fov += (targetFov - cam.fov) * k;
    cam.updateProjectionMatrix();
  });

  return null;
}

/**
 * FocusRig — when the selection changes, swings the camera around the globe
 * until the selected marker faces the viewer, then stops so the marker stays
 * centred. Keeps the current distance so it composes with ZoomRig, and clamps
 * to the OrbitControls polar range so far-north markers settle as close as
 * the controls allow. Dragging clears focusSlugRef, cancelling the move.
 */
function FocusRig({
  interactive,
  nodesRef,
  focusSlugRef,
}: {
  interactive: boolean;
  nodesRef: MutableRefObject<Map<string, THREE.Object3D>>;
  focusSlugRef: MutableRefObject<string | null>;
}) {
  const { camera } = useThree();
  const target = useRef(new THREE.Vector3());
  const spherical = useRef(new THREE.Spherical());

  useFrame((_state, delta) => {
    const slug = focusSlugRef.current;
    if (!interactive || !slug) return;
    const node = nodesRef.current.get(slug);
    if (!node) return;

    const distance = camera.position.length();
    node.getWorldPosition(target.current);
    spherical.current.setFromVector3(target.current);
    spherical.current.phi = THREE.MathUtils.clamp(
      spherical.current.phi,
      MIN_POLAR,
      MAX_POLAR,
    );
    spherical.current.radius = distance;
    target.current.setFromSpherical(spherical.current);

    const k = 1 - Math.pow(0.002, delta);
    camera.position.lerp(target.current, k).setLength(distance);
    camera.lookAt(0, 0, 0);

    if (camera.position.angleTo(target.current) < 0.002) {
      focusSlugRef.current = null;
    }
  });

  return null;
}

/**
 * LabelPlanner — decides each frame which hotspot labels are visible using
 * screen-space collision: candidates (front-facing, zoomed in) are sorted by
 * how directly they face the camera, then greedily placed; any label whose
 * estimated rect overlaps an already-placed one is dropped. Already-visible
 * labels get a priority bonus so the set doesn't flicker as the globe drifts.
 */
function LabelPlanner({
  crises,
  selectedSlug,
  interactive,
  nodesRef,
  labelSetRef,
  labelBoundsRef,
}: {
  crises: Crisis[];
  selectedSlug: string | null;
  interactive: boolean;
  nodesRef: MutableRefObject<Map<string, THREE.Object3D>>;
  labelSetRef: MutableRefObject<Set<string>>;
  labelBoundsRef?: MutableRefObject<LabelBounds | null>;
}) {
  const { camera, size } = useThree();
  const world = useRef(new THREE.Vector3());
  const camDir = useRef(new THREE.Vector3());
  // The selected crisis is placed first, so its label is never the one culled.
  const ordered = useMemo(
    () =>
      [...crises].sort((a, b) =>
        a.slug === selectedSlug ? -1 : b.slug === selectedSlug ? 1 : 0,
      ),
    [crises, selectedSlug],
  );

  useFrame(() => {
    const next = new Set<string>();

    // Cull the back hemisphere and reserve screen rectangles for readable labels.
    const occupied: Array<{ x: number; y: number; width: number }> = [];
    if (interactive) {
      camDir.current.copy(camera.position).normalize();
      for (const crisis of ordered) {
        const node = nodesRef.current.get(crisis.slug);
        if (!node) continue;
        node.getWorldPosition(world.current);
        const facing = world.current.clone().normalize().dot(camDir.current);
        if (facing < LABEL_MIN_FACING) continue;
        world.current.project(camera);
        const x = ((world.current.x + 1) * size.width) / 2;
        const y = ((1 - world.current.y) * size.height) / 2;
        const width = Math.min(220, crisis.name.length * 7 + 20);
        const bounds = labelBoundsRef?.current ?? {
          left: 0,
          right: size.width,
          top: 0,
          bottom: size.height,
        };
        if (
          x < bounds.left + width / 2 ||
          x > bounds.right - width / 2 ||
          y < bounds.top + 30 ||
          y > bounds.bottom - 30
        )
          continue;
        const overlaps = occupied.some(
          (box) =>
            Math.abs(box.y - y) < 34 &&
            Math.abs(box.x - x) < (box.width + width) / 2 + 8,
        );
        if (!overlaps) {
          occupied.push({ x, y, width });
          next.add(crisis.slug);
        }
      }
    }

    const cur = labelSetRef.current;
    let changed = next.size !== cur.size;
    if (!changed) {
      next.forEach((s) => {
        if (!cur.has(s)) changed = true;
      });
    }
    if (changed) labelSetRef.current = next;
  });

  return null;
}

/** Shared Earth and markers. The explorer enables automatic rotation only on touch devices. */
interface RotatingSceneProps extends Omit<
  CinematicGlobeProps,
  | "zoomTargetRef"
  | "onFocusExtent"
  | "allowDrag"
  | "showLabels"
  | "viewShiftRef"
  | "labelBoundsRef"
> {
  nodesRef: MutableRefObject<Map<string, THREE.Object3D>>;
  labelSetRef: MutableRefObject<Set<string>>;
  /** Set once the viewer picks a marker; automatic rotation stops for good. */
  holdRef: MutableRefObject<boolean>;
  outlines: Outlines | null;
}

function RotatingScene({
  crises,
  progressRef,
  selectedSlug,
  interactive,
  nodesRef,
  labelSetRef,
  holdRef,
  outlines,
  onSelectCrisis,
  lite = false,
  uhd = false,
  autoRotate = true,
}: RotatingSceneProps) {
  const groupRef = useRef<THREE.Group | null>(null);

  useEffect(() => {
    if (groupRef.current) groupRef.current.rotation.y = -Math.PI / 2;
  }, []);

  useFrame((_state, delta) => {
    if (!groupRef.current) return;
    if (autoRotate && !holdRef.current) {
      groupRef.current.rotation.y += delta * 0.045;
    }
  });

  const selected = crises.find((c) => c.slug === selectedSlug);
  const outline = selected && outlines?.[selected.slug];

  return (
    <EarthLayers groupRef={groupRef} lite={lite} uhd={uhd}>
      {selected && outline && interactive && (
        <CrisisOutline
          key={selected.slug}
          outline={outline}
          color={getStatusColor(selected.status)}
        />
      )}
      {crises.map((c) => (
        <Hotspot
          key={c.slug}
          crisis={c}
          selected={selectedSlug === c.slug}
          interactive={interactive}
          progressRef={progressRef}
          nodesRef={nodesRef}
          labelSetRef={labelSetRef}
          onClick={onSelectCrisis}
        />
      ))}
    </EarthLayers>
  );
}

export default function CinematicGlobe({
  crises,
  progressRef,
  selectedSlug,
  interactive,
  zoomTargetRef,
  onSelectCrisis,
  onFocusExtent,
  lite = false,
  uhd = false,
  allowDrag = true,
  showLabels = true,
  paused = false,
  autoRotate = true,
  viewShiftRef,
  labelBoundsRef,
  startOrbital = false,
  focusSlug = null,
  focusNonce = 0,
}: CinematicGlobeProps) {
  // Registry of hotspot scene nodes (for world-position lookups) and the
  // planner-approved set of visible labels — both mutable, read every frame.
  const nodesRef = useRef(new Map<string, THREE.Object3D>());
  const labelSetRef = useRef(new Set<string>());
  const focusSlugRef = useRef<string | null>(null);
  const holdRef = useRef(false);

  // Boundaries arrive after first paint; a failed fetch just means no outline.
  const [outlines, setOutlines] = useState<Outlines | null>(null);
  const outlinesRef = useRef<Outlines | null>(null);
  useEffect(() => {
    let mounted = true;
    loadOutlines()
      .then((data) => {
        if (!mounted) return;
        outlinesRef.current = data;
        setOutlines(data);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  // Scrolling out of the explorer cancels any focus move and lets the
  // opening's automatic rotation resume.
  useEffect(() => {
    if (interactive) return;
    focusSlugRef.current = null;
    holdRef.current = false;
  }, [interactive]);

  // Centre whichever marker is clicked, including the one already selected,
  // and close in until its outline fills about half the frame.
  const selectAndFocus = useCallback(
    (slug: string) => {
      focusSlugRef.current = slug;
      holdRef.current = true;
      const extent = outlinesRef.current?.[slug]?.extent ?? 8;
      if (onFocusExtent) onFocusExtent(extent);
      else zoomTargetRef.current = fitDistance(extent);
      onSelectCrisis(slug);
    },
    [onSelectCrisis, onFocusExtent, zoomTargetRef],
  );

  // A crisis chosen off the globe is framed the same way as a clicked marker.
  // FocusRig keeps asking each frame until the marker's node exists, so this
  // also works for a crisis named in the address before the scene is built.
  useEffect(() => {
    if (!focusSlug || !interactive) return;
    focusSlugRef.current = focusSlug;
    holdRef.current = true;
    const extent = outlinesRef.current?.[focusSlug]?.extent ?? 8;
    if (onFocusExtent) onFocusExtent(extent);
    else zoomTargetRef.current = fitDistance(extent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSlug, focusNonce, interactive]);

  return (
    <Canvas
      camera={
        lite || startOrbital
          ? {
              position: [ORBITAL_POS.x, ORBITAL_POS.y, ORBITAL_POS.z],
              fov: ORBITAL_FOV,
            }
          : {
              position: [HORIZON_POS.x, HORIZON_POS.y, HORIZON_POS.z],
              fov: HORIZON_FOV,
            }
      }
      style={{ background: "transparent", touchAction: "pan-y" }}
      // Cap device-pixel-ratio at 1.5: a full-viewport canvas at 2x on Retina
      // is 4x the pixels of 1x for no visible gain on a textured sphere.
      dpr={[1, 1.5]}
      frameloop={paused ? "never" : "always"}
      gl={{
        antialias: true,
        alpha: true,
        powerPreference: lite ? "low-power" : "high-performance",
        // Filmic tone mapping: bright sunlit ground and glint roll off like a
        // photograph instead of clipping. Markers and outlines opt out so
        // their status colours stay exact.
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.0,
      }}
    >
      {/* No scene lights: the Earth shader lights itself from its own sun
          direction, and every other material in the scene is unlit. */}

      <Suspense fallback={null}>
        <RotatingScene
          crises={crises}
          progressRef={progressRef}
          selectedSlug={selectedSlug}
          interactive={interactive}
          nodesRef={nodesRef}
          labelSetRef={labelSetRef}
          holdRef={holdRef}
          outlines={outlines}
          onSelectCrisis={selectAndFocus}
          lite={lite}
          uhd={uhd}
          autoRotate={autoRotate}
        />
      </Suspense>

      <LabelPlanner
        crises={crises}
        selectedSlug={selectedSlug}
        interactive={interactive && showLabels}
        nodesRef={nodesRef}
        labelSetRef={labelSetRef}
        labelBoundsRef={labelBoundsRef}
      />

      <CameraRig progressRef={progressRef} interactive={interactive} />
      <ZoomRig zoomTargetRef={zoomTargetRef} interactive={interactive} />
      <FocusRig
        interactive={interactive}
        nodesRef={nodesRef}
        focusSlugRef={focusSlugRef}
      />
      {viewShiftRef && <ViewShiftRig viewShiftRef={viewShiftRef} />}

      {interactive && allowDrag && (
        <OrbitControls
          enableZoom={false}
          enablePan={false}
          enableDamping
          dampingFactor={0.08}
          rotateSpeed={0.45}
          minPolarAngle={MIN_POLAR}
          maxPolarAngle={MAX_POLAR}
          onStart={() => {
            focusSlugRef.current = null;
          }}
        />
      )}
    </Canvas>
  );
}
