"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  evidenceImagePath,
  formatEvidenceDate,
  type Evidence,
  type EvidenceRecord,
} from "./evidence";

/** Working size of the change computation; coarser than the image, which also smooths speckle. */
const MASK_SIZE = 384;
/** Brightness change, on a 0 to 1 scale, below which a pixel counts as unchanged. */
const CHANGE_FLOOR = 0.08;
/** Change at which the tint reaches full strength. */
const CHANGE_CEILING = 0.22;

/**
 * Returns a data URL of a transparent image that tints, in one colour, the
 * ground inside the focus circle whose brightness changed between the two
 * scenes. Each scene is first scaled to the same mean brightness, so a hazier
 * or sunnier day does not read as change; then small differences are
 * discarded and the rest is blurred a little so single-pixel noise does not
 * show. Outside the focus the mask is clear: that ground changes with the
 * seasons, and it is not the subject.
 */
function computeChangeMask(
  before: HTMLImageElement,
  after: HTMLImageElement,
  record: EvidenceRecord,
  focus: Evidence["focus"],
): string | null {
  // The focus circle in mask pixels.
  const [west, south, east, north] = record.bbox;
  const size = MASK_SIZE;
  const fx = ((focus.lng - west) / (east - west)) * size;
  const fy = ((north - focus.lat) / (north - south)) * size;
  const radius = (focus.radiusKm / record.sizeKm) * size;
  const feather = radius * 0.15;
  const read = (image: HTMLImageElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, size);
    const luma = new Float32Array(size * size);
    let total = 0;
    for (let i = 0; i < luma.length; i++) {
      const value =
        (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) /
        255;
      luma[i] = value;
      total += value;
    }
    return { luma, mean: total / luma.length };
  };
  const a = read(before);
  const b = read(after);
  if (!a || !b) return null;

  // Signed difference, each image normalised to its own mean brightness.
  const diff = new Float32Array(size * size);
  for (let i = 0; i < diff.length; i++) {
    diff[i] = b.luma[i] / b.mean - a.luma[i] / a.mean;
  }
  // 3x3 box blur to drop speckle.
  const blurred = new Float32Array(size * size);
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) sum += diff[(y + dy) * size + x + dx];
      }
      blurred[y * size + x] = sum / 9;
    }
  }

  const out = document.createElement("canvas");
  out.width = size;
  out.height = size;
  const context = out.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(size, size);
  for (let i = 0; i < blurred.length; i++) {
    const magnitude = Math.abs(blurred[i]);
    if (magnitude < CHANGE_FLOOR) continue;
    const x = i % size;
    const y = (i - x) / size;
    const distance = Math.hypot(x - fx, y - fy);
    if (distance > radius) continue;
    const inside = Math.min(1, (radius - distance) / feather);
    const strength = Math.min(
      1,
      (magnitude - CHANGE_FLOOR) / (CHANGE_CEILING - CHANGE_FLOOR),
    );
    image.data[i * 4] = 225;
    image.data[i * 4 + 1] = 29;
    image.data[i * 4 + 2] = 72;
    image.data[i * 4 + 3] = Math.round((110 + 145 * strength) * inside);
  }
  context.putImageData(image, 0, 0);
  return out.toDataURL("image/png");
}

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
  const [highlight, setHighlight] = useState(true);
  const [changeMask, setChangeMask] = useState<string | null>(null);

  /* ── Where the ground changed, computed from the two scenes themselves:
   * pixels whose brightness moved by more than the noise, after each image
   * is normalised for the overall difference in light between the days. ── */
  useEffect(() => {
    let cancelled = false;
    const load = (src: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = src;
      });
    Promise.all([
      load(evidenceImagePath(evidence.slug, "before")),
      load(evidenceImagePath(evidence.slug, "after")),
    ])
      .then(([before, after]) => {
        if (cancelled) return;
        setChangeMask(computeChangeMask(before, after, record, evidence.focus));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [evidence.slug, evidence.focus, record]);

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
  // A modest contrast lift for display only; the files are the raw scenes.
  const imageClass =
    "absolute inset-0 h-full w-full object-cover [filter:contrast(1.18)_saturate(1.12)]";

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
        {highlight && changeMask && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={changeMask}
            alt="Ground that changed between the two dates, tinted red"
            draggable={false}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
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

      {/* Change toggle, scale and credit. */}
      <div className="absolute bottom-2 left-3 flex flex-wrap items-center gap-2">
        {changeMask && (
          <button
            type="button"
            aria-pressed={highlight}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => setHighlight((current) => !current)}
            className={`flex min-h-9 items-center gap-2 border px-2.5 text-[12px] font-medium ${highlight ? "border-gray-900 bg-white text-gray-900" : "border-gray-300 bg-white/85 text-gray-700"}`}
          >
            <span
              aria-hidden="true"
              className="inline-block h-3 w-3 rounded-sm"
              style={{ background: "rgba(225,29,72,0.75)" }}
            />
            Highlight change
          </button>
        )}
        <p className="pointer-events-none bg-white/85 px-2 py-1 text-[11px] text-gray-800">
          {evidence.sizeKm} km across · {record.nativeResolutionM} m per pixel
          {highlight && changeMask
            ? ` · red: ground in ${evidence.focus.label} whose brightness changed, computed from the two scenes`
            : ""}
        </p>
      </div>
      <p className="pointer-events-none absolute bottom-2 right-3 max-w-[55%] bg-white/85 px-2 py-1 text-right text-[11px] text-gray-800">
        {record.credit}
      </p>
    </div>
  );
}
