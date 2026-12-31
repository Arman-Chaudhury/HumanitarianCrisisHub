"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

/* Sizes in px. The point is the cursor everywhere on the stage; it grows a
 * little over anything clickable and opens into a glass lens over the globe. */
const POINT = 6;
const POINT_CONTROL = 10;
const LENS = 50;
const LENS_PRESSED = 36;
const CONTROLS =
  "a,button,summary,label,input,select,textarea,[role=button],[role=option]";

interface StageCursorProps {
  /** The stage; the custom cursor draws only while the pointer is inside it. */
  stageRef: RefObject<HTMLElement>;
  /** Whether a point on the page lies on the globe itself. */
  hitGlobe: (clientX: number, clientY: number) => boolean;
}

/**
 * One cursor for the stage, drawn by us: a cream point that opens into a
 * glass lens over the Earth and closes again on leaving it. The native arrow
 * is hidden only while the point is drawing, so touch screens, coarse
 * pointers and anything outside the stage keep the system cursor.
 */
export default function StageCursor({ stageRef, hitGlobe }: StageCursorProps) {
  const lensRef = useRef<HTMLDivElement>(null);
  const hitRef = useRef(hitGlobe);
  hitRef.current = hitGlobe;
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const lens = lensRef.current;
    const stage = stageRef.current;
    if (!lens || !stage) return;
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

    let x = 0;
    let y = 0;
    let size = POINT;
    let pressed = false;
    let frame = 0;
    let last = 0;

    const position = () => {
      lens.style.transform = `translate3d(${x - LENS / 2}px, ${y - LENS / 2}px, 0) scale(${size / LENS})`;
    };
    const hide = () => {
      lens.hidden = true;
      size = POINT;
      stage.classList.remove("hide-cursor");
      lens.classList.add("point");
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const draw = (t: number) => {
      const under =
        fine.matches && !document.querySelector("dialog[open]")
          ? document.elementFromPoint(x, y)
          : null;
      // Outside the stage, or over something portalled above it, the system
      // cursor takes over.
      if (!under || !stage.contains(under)) {
        hide();
        return;
      }
      const onGlobe = under.tagName === "CANVAS" && hitRef.current(x, y);
      const onControl = !onGlobe && !!under.closest(CONTROLS);
      const target = onGlobe
        ? pressed
          ? LENS_PRESSED
          : LENS
        : onControl
          ? POINT_CONTROL
          : pressed
            ? POINT * 0.7
            : POINT;
      const dt = Math.min(32, t - last || 16);
      last = t;
      const k = reduced.matches ? 1 : 1 - Math.exp(-dt / 85);
      const before = size;
      size += (target - size) * k;
      if (Math.abs(target - size) < 0.05) size = target;
      const point = !onGlobe;
      if (lens.classList.contains("point") !== point) {
        lens.classList.toggle("point", point);
      }
      if (lens.hidden) {
        lens.hidden = false;
        stage.classList.add("hide-cursor");
        position();
      }
      if (size !== before) position();
      frame = requestAnimationFrame(draw);
    };

    const onMove = (event: PointerEvent) => {
      if (!fine.matches || event.pointerType !== "mouse") {
        hide();
        return;
      }
      x = event.clientX;
      y = event.clientY;
      position();
      if (!frame) {
        last = 0;
        frame = requestAnimationFrame(draw);
      }
    };
    const onDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse") pressed = true;
    };
    const onUp = () => {
      pressed = false;
    };
    const onCancel = () => {
      pressed = false;
      hide();
    };
    const onBlur = () => {
      pressed = false;
      hide();
    };
    const onVisibility = () => {
      if (document.hidden) hide();
    };

    document.addEventListener("pointermove", onMove, {
      passive: true,
      capture: true,
    });
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
    document.addEventListener("pointerleave", hide);
    document.addEventListener("keydown", hide, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", onVisibility);
    fine.addEventListener("change", hide);
    hide();
    return () => {
      hide();
      document.removeEventListener("pointermove", onMove, { capture: true });
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
      document.removeEventListener("pointerleave", hide);
      document.removeEventListener("keydown", hide, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", onVisibility);
      fine.removeEventListener("change", hide);
    };
  }, [stageRef, mounted]);

  // On the body, not inside the stage: the stage is transformed to span the
  // viewport, and a fixed element inside a transformed ancestor is placed
  // relative to that ancestor, which put the point below the real pointer.
  if (!mounted) return null;
  return createPortal(
    <div ref={lensRef} className="stage-cursor point" aria-hidden="true" hidden />,
    document.body,
  );
}
