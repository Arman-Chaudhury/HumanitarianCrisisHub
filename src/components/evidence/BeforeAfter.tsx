"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  evidenceImagePath,
  formatEvidenceDate,
  type Evidence,
  type EvidenceRecord,
} from "./evidence";

interface BeforeAfterProps {
  evidence: Evidence;
  record: EvidenceRecord;
  /** Fill the parent instead of keeping the image's square shape. */
  fill?: boolean;
  /** Sweep the divider across once on mount, then leave it to the viewer. */
  autoplay?: boolean;
  /** Milliseconds the sweep takes. */
  sweepMs?: number;
  /** Called once the sweep has finished. */
  onSweepEnd?: () => void;
  className?: string;
}

/**
 * Two dated satellite images of the same ground with a divider the viewer
 * drags between them. Every frame is a real scene from one day; the dates
 * are printed on it because the date is the point.
 */
export default function BeforeAfter({
  evidence,
  record,
  fill = false,
  autoplay = false,
  sweepMs = 5200,
  onSweepEnd,
  className = "",
}: BeforeAfterProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(autoplay ? 0 : 50);
  const [dragging, setDragging] = useState(false);
  const touchedRef = useRef(false);

  /* ── One sweep from left to right, cancelled by any interaction. ── */
  useEffect(() => {
    if (!autoplay) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      if (touchedRef.current) return;
      const t = Math.min(1, (now - start) / sweepMs);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      setPosition(eased * 100);
      if (t < 1) frame = requestAnimationFrame(tick);
      else onSweepEnd?.();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [autoplay, sweepMs, onSweepEnd]);

  const moveTo = useCallback((clientX: number) => {
    const frame = frameRef.current;
    if (!frame) return;
    const { left, width } = frame.getBoundingClientRect();
    setPosition(Math.min(100, Math.max(0, ((clientX - left) / width) * 100)));
  }, []);

  const onPointerDown = (event: React.PointerEvent) => {
    touchedRef.current = true;
    setDragging(true);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    moveTo(event.clientX);
  };
  const onPointerMove = (event: React.PointerEvent) => {
    if (dragging) moveTo(event.clientX);
  };
  const onPointerUp = () => setDragging(false);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 10 : 2;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      touchedRef.current = true;
      event.preventDefault();
      setPosition((current) =>
        Math.min(
          100,
          Math.max(0, current + (event.key === "ArrowLeft" ? -step : step)),
        ),
      );
    }
  };

  const beforeDate = formatEvidenceDate(record.before.date);
  const afterDate = formatEvidenceDate(record.after.date);
  const imageClass = fill
    ? "absolute inset-0 h-full w-full object-cover"
    : "absolute inset-0 h-full w-full object-cover";

  return (
    <div
      ref={frameRef}
      className={`relative select-none overflow-hidden bg-gray-900 ${fill ? "h-full w-full" : "aspect-square w-full"} ${dragging ? "cursor-grabbing" : "cursor-ew-resize"} ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={evidenceImagePath(evidence.slug, "before")}
        alt={`${evidence.place} from Sentinel-2 on ${beforeDate}. ${evidence.before}`}
        draggable={false}
        className={imageClass}
      />
      <div
        className="absolute inset-0"
        style={{ clipPath: `inset(0 0 0 ${position}%)` }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={evidenceImagePath(evidence.slug, "after")}
          alt={`${evidence.place} from Sentinel-2 on ${afterDate}. ${evidence.after}`}
          draggable={false}
          className={imageClass}
        />
      </div>

      {/* Date labels: each sits over the image it describes. Full-screen, they
          drop below the overlay's controls. */}
      <p
        className={`pointer-events-none absolute left-3 bg-white/90 px-2.5 py-1.5 text-xs font-medium text-gray-900 sm:text-sm ${fill ? "top-20" : "top-3"}`}
      >
        <span className="text-gray-500">Before</span> {beforeDate}
      </p>
      <p
        className={`pointer-events-none absolute right-3 bg-white/90 px-2.5 py-1.5 text-xs font-medium text-gray-900 sm:text-sm ${fill ? "top-20" : "top-3"}`}
      >
        <span className="text-gray-500">After</span> {afterDate}
      </p>

      {/* Divider and handle. */}
      <div
        className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.35)]"
        style={{ left: `calc(${position}% - 1px)` }}
      />
      <button
        type="button"
        role="slider"
        aria-label={`Compare ${beforeDate} with ${afterDate}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(position)}
        onKeyDown={onKeyDown}
        className="absolute top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-900 shadow-md outline-none focus-visible:ring-2 focus-visible:ring-accent"
        style={{ left: `${position}%` }}
      >
        <span aria-hidden="true" className="text-sm tracking-tight">
          ◀ ▶
        </span>
      </button>

      {/* Scale and credit. */}
      <p className="pointer-events-none absolute bottom-2 left-3 bg-white/85 px-2 py-1 text-[11px] text-gray-800">
        {evidence.sizeKm} km across · {record.nativeResolutionM} m per pixel
      </p>
      <p className="pointer-events-none absolute bottom-2 right-3 max-w-[55%] bg-white/85 px-2 py-1 text-right text-[11px] text-gray-800">
        {record.credit}
      </p>
    </div>
  );
}
