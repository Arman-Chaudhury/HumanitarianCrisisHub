"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Crisis } from "@/types/crisis";
import {
  GLOBE_RADIUS,
  ORBITAL_DISTANCE,
  ORBITAL_FOV,
  ZOOM_MAX,
  ZOOM_MIN,
  type LabelBounds,
  type ViewShift,
} from "@/components/cinematic/constants";
import { STATUS_COLORS, STATUS_LABELS } from "@/lib/statusColors";
import { APPROACH_MS, getDescentPlace } from "@/components/descent/places";
import type { CrisisStatus } from "@/types/crisis";
import Dossier from "./Dossier";
import StageCursor from "./StageCursor";
import StageSearch from "./StageSearch";
import { hashForSlug, slugFromHash, stageUrl } from "./stageLink";

const DescentOverlay = dynamic(
  () => import("@/components/descent/DescentOverlay"),
  { ssr: false, loading: () => null },
);

const Globe = dynamic(() => import("@/components/cinematic/CinematicGlobe"), {
  ssr: false,
  loading: () => null,
});

/* ── The stage ──────────────────────────────────────────────────────────────
 *
 * The globe fills the viewport under the site header, on black. Everything
 * else floats over it: the title and search at top left, the status key at
 * bottom left, zoom at bottom right, and the dossier on the right once a
 * crisis is chosen. Choosing a crisis writes `#v=<slug>` to the address, so
 * the view can be shared and the back button returns to the bare globe.
 */
const ZOOM_STEP = 0.82;
/** Width of the dossier plus its margins; the globe moves left by half of it. */
const DOSSIER_WIDTH = 480;
/** Camera distance the globe closes to while the descent overlay hazes over. */
const APPROACH_DISTANCE = 3.4;
/** Width of the title and search block at top left, which labels avoid. */
const LABEL_INSET_LEFT = 300;
const STATUSES: CrisisStatus[] = ["escalating", "active", "underreported"];

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

interface StageExplorerProps {
  crises: Crisis[];
  /** False during server rendering and hydration: the shell shows, no canvas. */
  active: boolean;
}

export default function StageExplorer({ crises, active }: StageExplorerProps) {
  const stageRef = useRef<HTMLElement>(null);

  // Values read by the WebGL scene every frame. Refs, not state, so that
  // nothing here triggers a React render.
  const progressRef = useRef(1);
  const zoomTargetRef = useRef(ORBITAL_DISTANCE);
  const viewShiftRef = useRef<ViewShift>({ x: 0, y: 0 });
  const labelBoundsRef = useRef<LabelBounds | null>(null);
  const descentRef = useRef<{ start: number; from: number } | null>(null);
  const shiftTargetRef = useRef(0);
  const stageWidthRef = useRef(0);
  const stageHeightRef = useRef(0);

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [descentSlug, setDescentSlug] = useState<string | null>(null);
  const [headerHeight, setHeaderHeight] = useState(50);
  const [viewportWidth, setViewportWidth] = useState<number | null>(null);
  const [inView, setInView] = useState(true);

  const selected = selectedSlug
    ? crises.find((crisis) => crisis.slug === selectedSlug)
    : undefined;
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedSlug;

  /* ── Measure the stage: header height, viewport width, label room. ── */
  useEffect(() => {
    const measure = () => {
      const header = document.querySelector("body > header");
      setHeaderHeight(header instanceof HTMLElement ? header.offsetHeight : 0);
      setViewportWidth(document.documentElement.clientWidth);
      const stage = stageRef.current;
      if (stage) {
        stageWidthRef.current = stage.clientWidth;
        stageHeightRef.current = stage.clientHeight;
      }
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = new ResizeObserver(measure);
    if (stageRef.current) observer.observe(stageRef.current);
    return () => {
      window.removeEventListener("resize", measure);
      observer.disconnect();
    };
  }, []);

  /* ── Stop rendering once the stage has scrolled out of view. ── */
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new IntersectionObserver(([entry]) =>
      setInView(entry.isIntersecting),
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  /* ── Per-frame easing: the globe slides aside for the dossier, and closes
   * in behind the descent overlay. ── */
  useEffect(() => {
    if (!active || !inView) return;
    let frame = 0;
    let previous = performance.now();
    const tick = (now: number) => {
      const elapsed = Math.min(0.1, (now - previous) / 1000);
      previous = now;
      const k = 1 - Math.pow(0.002, elapsed);
      const shift = viewShiftRef.current;
      shift.x += (shiftTargetRef.current - shift.x) * k;
      const width = stageWidthRef.current;
      const height = stageHeightRef.current;
      // Labels keep clear of the title and search at top left, and of the
      // dossier on the right.
      labelBoundsRef.current =
        width && height
          ? {
              left: LABEL_INSET_LEFT,
              right: width - shift.x * 2,
              top: 0,
              bottom: height,
            }
          : null;
      const descent = descentRef.current;
      if (descent) {
        const t = clamp((now - descent.start) / APPROACH_MS, 0, 1);
        const eased = t * t * (3 - 2 * t);
        zoomTargetRef.current =
          descent.from + (APPROACH_DISTANCE - descent.from) * eased;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, inView]);

  useEffect(() => {
    shiftTargetRef.current = selectedSlug ? DOSSIER_WIDTH / 2 : 0;
  }, [selectedSlug]);

  /* ── The address. Opening a dossier adds a history entry, so Back returns
   * to the globe; a link that arrives with `#v=` opens straight onto it. ── */
  const open = useCallback(
    (slug: string, { push }: { push: boolean }) => {
      if (!crises.some((crisis) => crisis.slug === slug)) return;
      const hash = hashForSlug(slug);
      if (push && !selectedRef.current) {
        window.history.pushState({ stage: "dossier" }, "", hash);
      } else if (window.location.hash !== hash) {
        window.history.replaceState(window.history.state, "", hash);
      }
      setSelectedSlug(slug);
      setFocusNonce((n) => n + 1);
      setSearchOpen(false);
    },
    [crises],
  );

  const close = useCallback(() => {
    if (!selectedRef.current) return;
    if (window.history.state?.stage === "dossier") {
      window.history.back();
      return;
    }
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
    setSelectedSlug(null);
  }, []);

  useEffect(() => {
    const fromHash = () => {
      const slug = slugFromHash(window.location.hash);
      if (slug) open(slug, { push: false });
      else setSelectedSlug(null);
    };
    fromHash();
    window.addEventListener("popstate", fromHash);
    return () => window.removeEventListener("popstate", fromHash);
  }, [open]);

  /* ── Keyboard: Cmd+K searches, Escape backs out. ── */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((o) => !o);
      } else if (event.key === "Escape" && !descentSlug) {
        if (searchOpen) setSearchOpen(false);
        else close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, searchOpen, descentSlug]);

  const selectFromGlobe = useCallback(
    (slug: string) => open(slug, { push: true }),
    [open],
  );

  // Whether a point on the page lies on the Earth's disc: the globe's centre
  // is the stage's centre moved by the view shift, and its apparent radius
  // follows from the camera distance the zoom is heading for.
  const hitGlobe = useCallback((clientX: number, clientY: number) => {
    const stage = stageRef.current;
    if (!stage) return false;
    const box = stage.getBoundingClientRect();
    const cx = box.left + box.width / 2 - viewShiftRef.current.x;
    const cy = box.top + box.height / 2;
    const distance = zoomTargetRef.current;
    const angular = Math.asin(Math.min(1, GLOBE_RADIUS / distance));
    const halfFov = (ORBITAL_FOV * Math.PI) / 360;
    const radius = (box.height / 2) * (Math.tan(angular) / Math.tan(halfFov));
    return Math.hypot(clientX - cx, clientY - cy) <= radius;
  }, []);

  const zoom = (factor: number) => {
    zoomTargetRef.current = clamp(
      zoomTargetRef.current * factor,
      ZOOM_MIN,
      ZOOM_MAX,
    );
  };

  // The descent is a choice made in the dossier, never a consequence of a
  // click on the globe, which only selects and frames the marker.
  const descend = useCallback(() => {
    if (!selectedSlug || !getDescentPlace(selectedSlug)) return;
    descentRef.current = {
      start: performance.now(),
      from: zoomTargetRef.current,
    };
    setDescentSlug(selectedSlug);
  }, [selectedSlug]);

  const closeDescent = useCallback(() => {
    descentRef.current = null;
    setDescentSlug(null);
  }, []);

  const descentCrisis = descentSlug
    ? crises.find((crisis) => crisis.slug === descentSlug)
    : undefined;
  const descentPlace = descentSlug ? getDescentPlace(descentSlug) : undefined;

  return (
    <section
      ref={stageRef}
      aria-label="Crisis explorer"
      className="relative left-1/2 -mt-8 w-screen -translate-x-1/2 overflow-hidden bg-[#05070a] text-white"
      style={{
        width: viewportWidth ?? undefined,
        height: `calc(100vh - ${headerHeight}px)`,
      }}
    >
      {/* The globe. */}
      <div className="absolute inset-0">
        {active && (
          <Globe
            crises={crises}
            progressRef={progressRef}
            zoomTargetRef={zoomTargetRef}
            viewShiftRef={viewShiftRef}
            labelBoundsRef={labelBoundsRef}
            selectedSlug={selectedSlug}
            onSelectCrisis={selectFromGlobe}
            focusSlug={selectedSlug}
            focusNonce={focusNonce}
            interactive
            startOrbital
            uhd
            allowDrag
            autoRotate={!selectedSlug}
            paused={!inView}
            showLabels={!descentSlug}
          />
        )}
      </div>

      {/* Title and search, top left. */}
      <div className="pointer-events-none absolute left-5 top-5 z-20 max-w-[380px]">
        <h1 className="text-[22px] font-semibold leading-tight tracking-tight">
          {crises.length} humanitarian crises
        </h1>
        <p className="mt-1 text-sm text-white/60">
          What is happening, and how to help.
        </p>
        {!searchOpen && (
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="pointer-events-auto mt-4 flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 px-4 text-left text-sm text-white/70 backdrop-blur-xl hover:bg-white/10 hover:text-white"
          >
            <span>Search a crisis or region</span>
            <kbd className="rounded border border-white/15 px-1.5 py-0.5 text-[11px] text-white/50">
              ⌘K
            </kbd>
          </button>
        )}
      </div>
      {searchOpen && (
        <StageSearch
          crises={crises}
          onPick={(slug) => open(slug, { push: true })}
          onClose={() => setSearchOpen(false)}
        />
      )}

      {/* Status key, bottom left. */}
      <div className="pointer-events-none absolute bottom-5 left-5 z-20 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        {STATUSES.map((status) => (
          <span key={status} className="inline-flex items-center gap-2 text-white/80">
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full"
              style={{ background: STATUS_COLORS[status] }}
            />
            {STATUS_LABELS[status]}
          </span>
        ))}
        <Link
          href="/methodology"
          className="pointer-events-auto text-white/50 underline underline-offset-4 hover:text-white"
        >
          How we classify crises
        </Link>
      </div>

      {/* Hint and zoom, bottom right, clear of the dossier. */}
      <div
        className="absolute bottom-5 z-20 flex items-center gap-4 transition-[right] duration-500"
        style={{ right: selectedSlug ? DOSSIER_WIDTH : 20 }}
      >
        <p className="text-xs text-white/50">Drag to rotate · Select a marker</p>
        <div className="flex overflow-hidden rounded-xl border border-white/10 bg-white/5 backdrop-blur-xl">
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => zoom(ZOOM_STEP)}
            className="h-11 w-11 text-xl hover:bg-white/10"
          >
            +
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => zoom(1 / ZOOM_STEP)}
            className="h-11 w-11 border-l border-white/10 text-xl hover:bg-white/10"
          >
            −
          </button>
        </div>
      </div>

      {/* A nudge that the page continues under the stage. */}
      {!selectedSlug && (
        <p className="pointer-events-none absolute inset-x-0 bottom-5 z-10 text-center text-xs text-white/40">
          Scroll for recent briefings ↓
        </p>
      )}

      {selected && (
        <Dossier
          key={selected.slug}
          crisis={selected}
          shareUrl={stageUrl(selected.slug)}
          onClose={close}
          onDescend={getDescentPlace(selected.slug) ? descend : undefined}
        />
      )}

      {descentCrisis && descentPlace && (
        <DescentOverlay
          crisis={descentCrisis}
          place={descentPlace}
          mode="live"
          onClose={closeDescent}
        />
      )}

      {active && <StageCursor stageRef={stageRef} hitGlobe={hitGlobe} />}
    </section>
  );
}
