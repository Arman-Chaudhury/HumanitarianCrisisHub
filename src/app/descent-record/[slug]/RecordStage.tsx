"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DescentPlace } from "@/components/descent/places";

const TerrainScene = dynamic(
  () => import("@/components/descent/TerrainScene"),
  { ssr: false },
);

declare global {
  interface Window {
    __descentReady?: boolean;
    __descentSeek?: (ms: number) => void;
  }
}

/** Exposes the scene clock to the recording script. */
export default function RecordStage({ place }: { place: DescentPlace }) {
  const timeRef = useRef(0);
  const [ready, setReady] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // ?t=<ms> parks the scene clock, for a still of one moment in the dive.
    const t = Number(new URLSearchParams(window.location.search).get("t"));
    if (Number.isFinite(t) && t > 0) timeRef.current = t;
    setMounted(true);
  }, []);

  useEffect(() => {
    window.__descentSeek = (ms: number) => {
      timeRef.current = ms;
    };
    window.__descentReady = ready;
  }, [ready]);

  if (!mounted) return null;
  // On the body, above the site header, so the film shows only the ground.
  return createPortal(
    <div className="fixed inset-0 z-[100]">
      <TerrainScene
        place={place}
        timeRef={timeRef}
        onReady={() => setReady(true)}
      />
    </div>,
    document.body,
  );
}
