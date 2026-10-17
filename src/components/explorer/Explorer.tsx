"use client";

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import type { Crisis } from "@/types/crisis";
import ExplorerGlobe from "./ExplorerGlobe";
import CrisisPanel from "./CrisisPanel";
import ExplorerLegend from "./ExplorerLegend";
import { getDescentPlace } from "@/components/descent/places";
import type { DescentMode } from "@/components/descent/DescentOverlay";

const DescentOverlay = dynamic(
  () => import("@/components/descent/DescentOverlay"),
  { ssr: false, loading: () => null },
);

/**
 * The explorer without the opening sequence: globe, selected-crisis panel and
 * legend in normal page flow. Used on phones, tablets, when motion is reduced,
 * and when WebGL is unavailable.
 */
export default function Explorer({ crises }: { crises: Crisis[] }) {
  const [selectedSlug, setSelectedSlug] = useState(
    crises.find((crisis) => crisis.slug === "sudan")?.slug ?? crises[0]?.slug,
  );
  const [descentSlug, setDescentSlug] = useState<string | null>(null);
  const selected = crises.find((crisis) => crisis.slug === selectedSlug);

  // A marker with a descent plays the recorded dive, or shows the
  // photographs alone when the viewer prefers reduced motion.
  const selectCrisis = useCallback((slug: string) => {
    setSelectedSlug(slug);
    if (getDescentPlace(slug)) setDescentSlug(slug);
  }, []);

  if (!selected) return null;
  const descentCrisis = descentSlug
    ? crises.find((crisis) => crisis.slug === descentSlug)
    : undefined;
  const descentPlace = descentSlug ? getDescentPlace(descentSlug) : undefined;
  const descentMode: DescentMode =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "still"
      : "video";

  return (
    <section aria-label="Explore a crisis" className="border border-gray-200">
      <div className="grid min-w-0 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <ExplorerGlobe
          crises={crises}
          selectedSlug={selected.slug}
          onSelectCrisis={selectCrisis}
        />
        <aside
          aria-label="Selected crisis"
          className="min-w-0 bg-white p-6 lg:max-h-[720px] lg:overflow-y-auto"
        >
          <CrisisPanel crisis={selected} />
        </aside>
      </div>
      <ExplorerLegend />
      {descentCrisis && descentPlace && (
        <DescentOverlay
          crisis={descentCrisis}
          place={descentPlace}
          mode={descentMode}
          onClose={() => setDescentSlug(null)}
        />
      )}
    </section>
  );
}
