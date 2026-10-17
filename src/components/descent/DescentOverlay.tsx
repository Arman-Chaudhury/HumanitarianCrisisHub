"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Crisis } from "@/types/crisis";
import StatusLabel from "@/components/explorer/StatusLabel";
import { BUILDINGS_CREDIT } from "./buildings";
import {
  APPROACH_MS,
  ARRIVAL_HOLD_MS,
  DIVE_MS,
  IMAGERY_CREDIT,
  PHOTO_MS,
  TERRAIN_CREDIT,
  descentVideoPath,
  type DescentPlace,
} from "./places";

const TerrainScene = dynamic(() => import("./TerrainScene"), {
  ssr: false,
  loading: () => null,
});

/** How long to wait for tiles before giving up and showing the photographs. */
const LOAD_TIMEOUT_MS = 15000;
/** Point in the dive at which the place caption appears. */
const CAPTION_AT = 0.78;

type Phase = "approach" | "loading" | "dive" | "arrival" | "people";

export type DescentMode =
  /** Live WebGL descent; the globe is zooming in behind the overlay. */
  | "live"
  /** Pre-rendered video of the same descent. */
  | "video"
  /** No motion: straight to the photographs. */
  | "still";

interface DescentOverlayProps {
  crisis: Crisis;
  place: DescentPlace;
  mode: DescentMode;
  /** Escape or the close button: return to the page as it was. */
  onClose: () => void;
}

/**
 * Full-screen sequence that takes the viewer from the globe down to the real
 * place, then to the people affected, then to the briefing. Every image is a
 * real photograph or real satellite imagery, and every one is credited.
 */
export default function DescentOverlay({
  crisis,
  place,
  mode,
  onClose,
}: DescentOverlayProps) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef(0);
  const diveStartRef = useRef<number | null>(null);
  const readyRef = useRef(mode !== "live");
  const [phase, setPhase] = useState<Phase>(
    mode === "live" ? "approach" : mode === "video" ? "loading" : "people",
  );
  const [haze, setHaze] = useState(mode === "live" ? 0 : 1);
  const [progress, setProgress] = useState(0);
  const [captionVisible, setCaptionVisible] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [videoFailed, setVideoFailed] = useState(false);

  const photos = crisis.photos ?? [];
  const briefingHref = `/crises/${crisis.slug}`;

  const goToBriefing = useCallback(() => {
    router.push(briefingHref);
  }, [router, briefingHref]);

  /* ── Lock the page and take focus while the overlay is up. ── */
  useEffect(() => {
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    router.prefetch(briefingHref);
    return () => {
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [router, briefingHref]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  /* ── Live: the globe approaches, haze builds, then the dive begins once the
   * tiles are in. ── */
  const beginDive = useCallback(() => {
    diveStartRef.current = performance.now();
    setPhase("dive");
    setHaze(0);
  }, []);

  useEffect(() => {
    if (mode !== "live" || phase !== "approach") return;
    const hazeTimer = window.setTimeout(() => setHaze(1), 50);
    const timer = window.setTimeout(() => {
      if (readyRef.current) beginDive();
      else setPhase("loading");
    }, APPROACH_MS);
    return () => {
      window.clearTimeout(hazeTimer);
      window.clearTimeout(timer);
    };
  }, [mode, phase, beginDive]);

  useEffect(() => {
    if (phase !== "loading") return;
    const timer = window.setTimeout(() => setPhase("people"), LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const onReady = useCallback(() => {
    readyRef.current = true;
    setPhase((current) => {
      if (current === "loading") {
        diveStartRef.current = performance.now();
        setHaze(0);
        return "dive";
      }
      return current;
    });
  }, []);

  /* ── Drive the scene clock during the dive and the arrival hold. ── */
  useEffect(() => {
    if (mode !== "live" || (phase !== "dive" && phase !== "arrival")) return;
    let frame = 0;
    const tick = () => {
      const start = diveStartRef.current ?? performance.now();
      timeRef.current = performance.now() - start;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [mode, phase]);

  /* ── Dive → arrival → people on a fixed clock. ── */
  useEffect(() => {
    if (phase !== "dive") return;
    const caption = window.setTimeout(
      () => setCaptionVisible(true),
      DIVE_MS * CAPTION_AT,
    );
    const arrive = window.setTimeout(() => setPhase("arrival"), DIVE_MS);
    return () => {
      window.clearTimeout(caption);
      window.clearTimeout(arrive);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== "arrival") return;
    const timer = window.setTimeout(() => setPhase("people"), ARRIVAL_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  /* ── Photographs advance on their own, then the briefing opens. ── */
  useEffect(() => {
    if (phase !== "people" || mode === "still") return;
    if (photos.length === 0) {
      goToBriefing();
      return;
    }
    const timer = window.setTimeout(() => {
      if (photoIndex < photos.length - 1) setPhotoIndex(photoIndex + 1);
      else goToBriefing();
    }, PHOTO_MS);
    return () => window.clearTimeout(timer);
  }, [phase, mode, photoIndex, photos.length, goToBriefing]);

  const showScene =
    mode === "live" && phase !== "people" && phase !== "approach";
  const sceneMounted = mode === "live" && phase !== "people";
  const showVideo = mode === "video" && phase !== "people" && !videoFailed;
  const stat = crisis.stats[photoIndex];
  const credit = crisis.photoCredits?.[photoIndex];
  const phaseLabel =
    phase === "people"
      ? `Photograph ${photoIndex + 1} of ${photos.length}: ${crisis.name}`
      : phase === "loading"
        ? `Loading imagery of ${place.place}`
        : `Descending to ${place.place}, ${crisis.name}`;

  // Rendered on the body so the page's sticky header and stacking contexts
  // cannot sit above it.
  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${crisis.name}: descend into ${place.place}`}
      tabIndex={-1}
      className="fixed inset-0 z-[100] overflow-hidden bg-transparent text-gray-900 outline-none"
    >
      <p className="sr-only" aria-live="polite">
        {phaseLabel}
      </p>

      {/* The ground, streamed live. Mounted early so tiles load during the approach. */}
      {sceneMounted && (
        <div
          className="absolute inset-0"
          style={{ opacity: showScene ? 1 : 0 }}
        >
          <TerrainScene
            place={place}
            timeRef={timeRef}
            onReady={onReady}
            onProgress={(loaded, total) =>
              setProgress(Math.round((loaded / total) * 100))
            }
          />
        </div>
      )}

      {/* The same descent, recorded, for phones and browsers without WebGL. */}
      {showVideo && (
        <video
          className="absolute inset-0 h-full w-full object-cover"
          src={descentVideoPath(crisis.slug)}
          muted
          playsInline
          autoPlay
          preload="auto"
          onPlaying={() => {
            setPhase("dive");
            setHaze(0);
          }}
          onEnded={() => setPhase("arrival")}
          onError={() => {
            setVideoFailed(true);
            setPhase("people");
          }}
        />
      )}

      {/* Photographs, stacked for a crossfade. */}
      {phase === "people" && (
        <div className="absolute inset-0 bg-gray-900">
          {photos.map((src, index) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={src}
              src={src}
              alt={
                index === photoIndex
                  ? `${crisis.name}: documentary photograph ${index + 1}${credit ? `, credited to ${credit.artist}` : ""}`
                  : ""
              }
              className="absolute inset-0 h-full w-full object-cover transition-opacity duration-[1200ms] ease-in-out"
              style={{ opacity: index === photoIndex ? 1 : 0 }}
            />
          ))}
        </div>
      )}

      {/* Haze: covers the handoff from the globe and lifts as the dive begins. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-white"
        style={{
          opacity: haze,
          transition: `opacity ${phase === "approach" ? APPROACH_MS : 2200}ms ${phase === "approach" ? "ease-in" : "ease-out"}`,
        }}
      />

      {/* Loading notice while the tiles arrive. */}
      {phase === "loading" && (
        <div className="absolute inset-0 flex items-center justify-center">
          <p role="status" className="text-sm text-gray-600">
            Descending to {place.place}
            {mode === "live" ? ` · ${progress}%` : ""}
          </p>
        </div>
      )}

      {/* Arrival caption. */}
      {(phase === "dive" || phase === "arrival") && (
        <div
          className="absolute bottom-24 left-4 right-4 max-w-md border border-gray-200 bg-white/95 p-5 transition-opacity duration-1000 sm:bottom-10 sm:left-10 sm:right-auto sm:p-6"
          style={{ opacity: captionVisible || mode === "video" ? 1 : 0 }}
        >
          <StatusLabel status={crisis.status} />
          <h2 className="mt-3 text-4xl font-semibold tracking-tight">
            {place.place}
          </h2>
          <p className="mt-1 text-base text-gray-600">{crisis.name}</p>
          <p className="mt-4 text-base leading-relaxed text-gray-700">
            {place.caption}
          </p>
        </div>
      )}

      {/* Stat beside each photograph. */}
      {phase === "people" && stat && (
        <div
          key={photoIndex}
          className="absolute bottom-24 left-4 max-w-md border border-gray-200 bg-white/95 p-5 sm:bottom-10 sm:left-10 sm:p-6"
        >
          <p className="text-sm text-gray-600">{stat.label}</p>
          <p className="mt-1 text-5xl font-semibold tracking-tight">
            {stat.value}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-gray-600">
            {stat.source}
          </p>
          {(mode === "still" || photoIndex === photos.length - 1) && (
            <a
              href={briefingHref}
              onClick={(event) => {
                event.preventDefault();
                goToBriefing();
              }}
              className="mt-5 flex min-h-11 items-center justify-between gap-3 bg-accent px-4 py-3 text-sm font-semibold text-white hover:bg-accent-dark"
            >
              Read the briefing <span aria-hidden="true">→</span>
            </a>
          )}
        </div>
      )}

      {/* Credits. */}
      <p className="pointer-events-none absolute bottom-3 right-4 max-w-[60%] bg-white/85 px-2 py-1 text-right text-[11px] leading-relaxed text-gray-800">
        {phase === "people" && credit ? (
          <>
            Photograph: {credit.artist} · {credit.license}
          </>
        ) : phase === "dive" || phase === "arrival" ? (
          <>
            {IMAGERY_CREDIT}
            <br />
            {TERRAIN_CREDIT} · {BUILDINGS_CREDIT}
          </>
        ) : null}
      </p>

      {/* Controls. */}
      <div className="absolute right-4 top-4 flex gap-2">
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 border border-gray-300 bg-white px-4 text-sm font-medium hover:bg-gray-50"
        >
          Close
        </button>
        <button
          type="button"
          onClick={goToBriefing}
          className="min-h-11 border border-gray-900 bg-white px-4 text-sm font-medium hover:bg-gray-50"
        >
          Skip to briefing
        </button>
      </div>
    </div>,
    document.body,
  );
}
