"use client";

import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { boundsOfAll, type Box } from "@/lib/showcase/free/geometry";
import { handleLayout } from "@/lib/showcase/free/gestures";
import type { View } from "@/lib/showcase/free/viewport";
import type { OverlayHandle } from "./useCanvasGestures";

const CORNERS = ["nw", "ne", "se", "sw"] as const;

/** Place la boîte de sélection à l'écran (px de la zone) : une carte tournée, ou la boîte commune de plusieurs. */
function apply(el: HTMLDivElement | null, boxes: readonly Box[], view: View) {
  if (!el) return;
  if (boxes.length === 0) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const single = boxes.length === 1;
  const r = single ? null : boundsOfAll(boxes)!;
  const b = single ? boxes[0] : { cx: (r!.minX + r!.maxX) / 2, cy: (r!.minY + r!.maxY) / 2, w: r!.maxX - r!.minX, h: r!.maxY - r!.minY, rot: 0 };
  const w = b.w * view.scale;
  const h = b.h * view.scale;
  const cx = view.ox + b.cx * view.scale;
  const cy = view.oy + b.cy * view.scale;
  const layout = handleLayout(w, h);
  el.style.left = `${cx - w / 2}px`;
  el.style.top = `${cy - h / 2}px`;
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  el.style.transform = b.rot ? `rotate(${b.rot}deg)` : "";
  el.style.setProperty("--ho", `${layout.offset}px`);
  el.style.setProperty("--hr", `${layout.rotate}px`);
}

/**
 * Sélection sur la toile : contour commun de plusieurs cartes, ou poignées d'une seule (quatre coins pour la taille,
 * une au-dessus pour la rotation ; points de 10 px dans des zones de 44 px, sorties d'une petite carte). Dessinée hors
 * de la toile, qu'elle ne coupe pas. Placée à chaque rendu, et image par image pendant un geste par le moteur
 * (`show`), sans rendu React ; `reset` la ramène à l'état rendu. Les poignées ne servent qu'au doigt et à la souris :
 * le clavier a ses raccourcis. Un nœud verrouillé (`locked`) n'a pas de poignées, seulement un cadenas.
 */
export function SelectionOverlay({ boxes, view, locked = false, ref }: { boxes: readonly Box[]; view: View; locked?: boolean; ref?: Ref<OverlayHandle> }) {
  const el = useRef<HTMLDivElement>(null);
  const rendered = useRef({ boxes, view });
  useEffect(() => {
    rendered.current = { boxes, view };
  });
  useLayoutEffect(() => apply(el.current, boxes, view), [boxes, view]);
  useImperativeHandle(
    ref,
    () => ({
      show: (next, v) => apply(el.current, next, v),
      reset: () => apply(el.current, rendered.current.boxes, rendered.current.view),
    }),
    [],
  );
  const single = boxes.length === 1;
  return (
    <div className="vc-overlay" aria-hidden="true">
      <div ref={el} className="vc-sel" data-multi={boxes.length > 1 || undefined} data-locked={locked || undefined} hidden>
        {locked && (
          <span className="vc-lock-badge">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
            </svg>
          </span>
        )}
        {single && !locked && (
          <>
            <span className="vc-stem" />
            {CORNERS.map((c) => (
              <span key={c} className="vc-handle" data-handle={c} />
            ))}
            <span className="vc-handle" data-handle="rotate" />
          </>
        )}
      </div>
    </div>
  );
}
