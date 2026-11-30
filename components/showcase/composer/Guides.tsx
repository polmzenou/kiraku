"use client";

import { useImperativeHandle, useRef, type Ref } from "react";
import type { GuidesHandle } from "./useCanvasGestures";

/** Traits de 1 px réservés aux guides : un geste n'en montre jamais plus. */
const POOL = 14;

/**
 * Guides d'aimantation (snap.ts) : lignes d'alignement et écarts égaux, tracés pendant un déplacement. Une réserve de
 * traits de 1 px étirés et placés par leur seule transformation, sans rendu React.
 */
export function Guides({ ref }: { ref?: Ref<GuidesHandle> }) {
  const root = useRef<HTMLDivElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      draw: (guides, view) => {
        const lines = root.current?.children;
        if (!lines) return;
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i] as HTMLElement;
          const g = guides[i];
          if (!g) {
            line.style.opacity = "0";
            continue;
          }
          const s = view.scale;
          let transform: string;
          if (g.kind === "line") {
            transform =
              g.axis === "x"
                ? `translate(${view.ox + g.pos * s - 0.5}px, ${view.oy + g.from * s}px) scale(1, ${(g.to - g.from) * s})`
                : `translate(${view.ox + g.from * s}px, ${view.oy + g.pos * s - 0.5}px) scale(${(g.to - g.from) * s}, 1)`;
          } else {
            transform =
              g.axis === "x"
                ? `translate(${view.ox + g.from * s}px, ${view.oy + g.at * s - 1}px) scale(${(g.to - g.from) * s}, 2)`
                : `translate(${view.ox + g.at * s - 1}px, ${view.oy + g.from * s}px) scale(2, ${(g.to - g.from) * s})`;
          }
          line.dataset.kind = g.kind;
          line.style.transform = transform;
          line.style.opacity = "1";
        }
      },
    }),
    [],
  );
  return (
    <div ref={root} className="vc-overlay" aria-hidden="true">
      {Array.from({ length: POOL }, (_, i) => (
        <span key={i} className="vc-guide" />
      ))}
    </div>
  );
}
