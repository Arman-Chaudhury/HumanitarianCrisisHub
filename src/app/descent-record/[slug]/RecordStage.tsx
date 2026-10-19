"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DescentPlace } from "@/components/descent/places";
import type { Crisis } from "@/types/crisis";
import type { DescentMode } from "@/components/descent/DescentOverlay";
import type { EvidenceGround } from "@/components/descent/TerrainScene";
import {
  evidenceImagePath,
  evidenceRecordPath,
  getEvidence,
  type EvidenceRecord,
} from "@/components/evidence/evidence";

const TerrainScene = dynamic(
  () => import("@/components/descent/TerrainScene"),
  { ssr: false },
);
const DescentOverlay = dynamic(
  () => import("@/components/descent/DescentOverlay"),
  { ssr: false },
);

declare global {
  interface Window {
    __descentReady?: boolean;
    __descentSeek?: (ms: number) => void;
  }
}

/** Exposes the scene clock to the recording script. */
export default function RecordStage({
  place,
  crisis,
}: {
  place: DescentPlace;
  crisis: Crisis;
}) {
  const timeRef = useRef(0);
  const [ready, setReady] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [overlay, setOverlay] = useState<DescentMode | null>(null);
  // The same dated ground the overlay flies over, so the film matches it.
  const [evidenceGround, setEvidenceGround] = useState<
    EvidenceGround | undefined
  >();
  const [groundSettled, setGroundSettled] = useState(
    !getEvidence(place.slug),
  );
  useEffect(() => {
    const evidence = getEvidence(place.slug);
    if (!evidence) return;
    fetch(evidenceRecordPath(evidence.slug))
      .then((response) => (response.ok ? response.json() : null))
      .then((record: EvidenceRecord | null) => {
        if (record) {
          setEvidenceGround({
            url: evidenceImagePath(evidence.slug, "before"),
            bbox: record.bbox,
            credit: record.credit,
            context: record.context
              ? {
                  url: evidenceImagePath(evidence.slug, "context"),
                  bbox: record.context.bbox,
                }
              : undefined,
          });
        }
      })
      .catch(() => {})
      .finally(() => setGroundSettled(true));
  }, [place.slug]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // ?t=<ms> parks the scene clock, for a still of one moment in the dive.
    const t = Number(params.get("t"));
    if (Number.isFinite(t) && t > 0) timeRef.current = t;
    // ?overlay=still|video|live shows the whole overlay instead of the ground.
    const mode = params.get("overlay");
    if (mode === "still" || mode === "video" || mode === "live") {
      setOverlay(mode);
    }
    setMounted(true);
  }, []);

  useEffect(() => {
    window.__descentSeek = (ms: number) => {
      timeRef.current = ms;
    };
    window.__descentReady = ready;
  }, [ready]);

  if (!mounted || !groundSettled) return null;
  if (overlay) {
    return (
      <DescentOverlay
        crisis={crisis}
        place={place}
        mode={overlay}
        onClose={() => setOverlay(null)}
      />
    );
  }
  // On the body, above the site header, so the film shows only the ground.
  return createPortal(
    <div className="fixed inset-0 z-[100]">
      <TerrainScene
        place={place}
        evidenceGround={evidenceGround}
        timeRef={timeRef}
        onReady={() => setReady(true)}
      />
    </div>,
    document.body,
  );
}
