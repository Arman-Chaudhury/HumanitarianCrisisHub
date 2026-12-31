"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Crisis } from "@/types/crisis";
import { STATUS_COLORS, STATUS_LABELS } from "@/lib/statusColors";
import { headlineFigures } from "@/lib/liveStats";
import CrisisPhotos from "./CrisisPhotos";
import LatestUpdates from "./LatestUpdates";

function formatReviewDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

interface DossierProps {
  crisis: Crisis;
  /** The address to put on the clipboard when the viewer shares the view. */
  shareUrl: string;
  onClose: () => void;
  /** Opens the descent to a place in this crisis; absent when there is none. */
  onDescend?: () => void;
}

/**
 * The file on one crisis, floating over the globe: the brief, two figures,
 * the ways in, photographs and the latest reporting. Dark glass, so the
 * globe shows through behind it.
 */
export default function Dossier({
  crisis,
  shareUrl,
  onClose,
  onDescend,
}: DossierProps) {
  const [copied, setCopied] = useState(false);
  const figures = headlineFigures(crisis);

  useEffect(() => {
    setCopied(false);
  }, [crisis.slug]);

  const share = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: crisis.name, url: shareUrl });
        return;
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // The viewer dismissed the share sheet, or the clipboard is blocked.
    }
  };

  return (
    <aside
      aria-label={`${crisis.name} dossier`}
      className="animate-fade-up absolute bottom-5 right-5 top-5 z-30 flex w-[440px] max-w-[calc(100%-40px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0b0e13]/80 text-white shadow-[0_30px_80px_rgba(0,0,0,0.6)] backdrop-blur-2xl"
    >
      <div className="flex items-start justify-between gap-4 px-6 pt-6">
        <div aria-live="polite" aria-atomic="true" className="min-w-0">
          <p className="text-xs uppercase leading-relaxed tracking-[0.14em] text-white/55">
            {crisis.region}
          </p>
          <h2 className="mt-1.5 text-3xl font-semibold tracking-tight">
            {crisis.name}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close dossier"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 text-xl leading-none text-white/80 hover:bg-white/10 hover:text-white"
        >
          ×
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        <p className="mt-4 flex items-center gap-2 text-sm font-medium">
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full"
            style={{ background: STATUS_COLORS[crisis.status] }}
          />
          {STATUS_LABELS[crisis.status]}
          <span className="text-white/45">
            · Text reviewed{" "}
            <time dateTime={crisis.lastUpdated}>
              {formatReviewDate(crisis.lastUpdated)}
            </time>
          </span>
        </p>
        <p className="mt-4 text-[15px] leading-relaxed text-white/85">
          {crisis.summary}
        </p>

        <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-white/10 pt-5">
          {figures.map((figure) => (
            <div key={figure.label}>
              <dt className="text-xs uppercase tracking-wide text-white/50">
                {figure.label}
              </dt>
              <dd className="mt-1 text-3xl font-semibold tracking-tight">
                {figure.value}
              </dd>
              <dd className="mt-2 text-xs leading-relaxed text-white/50">
                {figure.source}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mb-6 mt-4 border-b border-white/10 pb-5 text-xs text-white/45">
          {figures.some((f) => f.live)
            ? "UN figures refresh nightly from the Humanitarian Data Exchange."
            : "Figures from the sources named, checked by hand."}
        </p>

        <Link
          href={`/crises/${crisis.slug}#help`}
          className="flex min-h-11 items-center justify-between gap-3 rounded-lg bg-accent px-4 py-3 text-sm font-semibold text-white hover:bg-accent-dark"
        >
          Support organizations <span aria-hidden="true">↗</span>
        </Link>
        {onDescend && (
          <button
            type="button"
            onClick={onDescend}
            className="mt-3 flex min-h-11 w-full items-center justify-between rounded-lg border border-white/15 px-4 py-3 text-left text-sm font-medium hover:bg-white/10"
          >
            See the place from above <span aria-hidden="true">↘</span>
          </button>
        )}

        <div className="mt-6">
          <CrisisPhotos crisis={crisis} compact tone="dark" />
        </div>
        <div className="mt-6 border-t border-white/10 pt-6">
          <LatestUpdates slug={crisis.slug} tone="dark" />
        </div>
      </div>

      <div className="grid grid-cols-2 border-t border-white/10 text-sm">
        <button
          type="button"
          onClick={share}
          className="min-h-12 px-4 py-3 font-medium text-white/85 hover:bg-white/10 hover:text-white"
        >
          {copied ? "Link copied" : "Share link"}
        </button>
        <Link
          href={`/crises/${crisis.slug}`}
          className="flex min-h-12 items-center justify-center gap-2 border-l border-white/10 px-4 py-3 font-medium text-white/85 hover:bg-white/10 hover:text-white"
        >
          Full briefing <span aria-hidden="true">→</span>
        </Link>
      </div>
    </aside>
  );
}
