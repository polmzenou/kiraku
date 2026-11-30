"use client";

import { useMemo } from "react";
import { Fuda } from "@/components/fuda/Fuda";
import type { FreeComposition } from "@/lib/showcase/content";
import { FreeCanvas, type FreeSlot } from "../FreeCanvas";

/**
 * Petite toile d'aperçu (changement de format, modèle) : la composition telle qu'elle sera, cartes figées et réduites,
 * sans effet ni sélection. Décorative : ce qu'elle montre est dit à côté.
 */
export function MiniCanvas({ content, label, className = "" }: { content: FreeComposition; label: string; className?: string }) {
  const slots: FreeSlot[] = useMemo(
    () => content.cards.map((card) => ({ node: <Fuda card={card} series={card.series} size="sm" sizes="96px" still tilt={false} describeImage={false} /> })),
    [content],
  );
  return (
    <div aria-hidden="true" className={`vc-mini ${className}`}>
      <FreeCanvas composition={content} slots={slots} label={label} />
    </div>
  );
}
