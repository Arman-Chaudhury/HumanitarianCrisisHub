"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import type { Crisis } from "@/types/crisis";
import ExplorerGlobe from "./ExplorerGlobe";
import { hashForSlug, slugFromHash } from "./stageLink";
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

  // A link to one crisis (`#v=<slug>`) opens on it, and choosing one keeps
  // the address shareable, the same as on the globe stage.
  useEffect(() => {
    const slug = slugFromHash(window.location.hash);
    if (slug && crises.some((crisis) => crisis.slug === slug)) {
      setSelectedSlug(slug);
    }
  }, [crises]);

  const selectCrisis = useCallback((slug: string) => {
    setSelectedSlug(slug);
    window.history.replaceState(window.history.state, "", hashForSlug(slug));
  }, []);
  // The descent is a choice made from the panel, never a consequence of a
  // click on the globe: the recorded dive plays, or the photographs alone
  // when the viewer prefers reduced motion.
  const descend = useCallback(() => {
    if (selectedSlug && getDescentPlace(selectedSlug)) {
      setDescentSlug(selectedSlug);
    }
  }, [selectedSlug]);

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
          <CrisisPanel
            crisis={selected}
            onDescend={getDescentPlace(selected.slug) ? descend : undefined}
          />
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
