"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import type { FreeThumb as FreeThumbData } from "@/lib/showcase/content";
import { arrange, ARRANGEMENTS } from "@/lib/showcase/free/arrange";
import type { FreeFormat } from "@/lib/showcase/free/formats";
import { STARTER_SEED, type Starter } from "@/lib/showcase/free/starters";
import { LAYOUT_IDS } from "@/lib/showcase/layouts";
import { FreeThumb } from "../FreeThumb";
import { LayoutThumb } from "../LayoutPicker";

/**
 * Modèles du compositeur : les 16 dispositions figées et les 5 rangements (grille, collage, éventail, pyramide,
 * spirale), chacun avec sa miniature (les rangements à ce format et à peu près à ce nombre de cartes). Toucher un
 * modèle le propose (le compositeur demande confirmation si des cartes sont déjà posées, puis l'applique en un seul
 * pas d'annulation).
 */
export function TemplatesSheet({ format, cards, onPick }: { format: FreeFormat; cards: number; onPick: (starter: Starter) => void }) {
  const t = useTranslations("showcase");
  const tc = useTranslations("showcase.composer.templates");
  const sample = Math.min(12, Math.max(cards, 5));
  const thumbs = useMemo(
    () =>
      Object.fromEntries(
        ARRANGEMENTS.map((id) => {
          const slots = arrange(id, sample, format, STARTER_SEED);
          const nodes = slots
            .map((s, i) => ({ s, i }))
            .sort((a, b) => a.s.layer - b.s.layer || a.i - b.i)
            .map(({ s }) => ({ kind: "card" as const, x: s.x, y: s.y, w: s.w, rot: s.rot }));
          return [id, { format, nodes } satisfies FreeThumbData];
        }),
      ) as Record<(typeof ARRANGEMENTS)[number], FreeThumbData>,
    [format, sample],
  );
  const tile = "flex min-h-11 w-full flex-col gap-1.5 rounded-card border border-border bg-surface p-2 text-left transition-colors hover:border-kin/60 disabled:opacity-50";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-2 pb-3">
      <p className="mb-3 text-xs text-text-muted">{cards === 0 ? tc("empty") : tc("hint")}</p>
      <section className="flex flex-col gap-2">
        <h3 className="font-title text-sm font-bold">{tc("arrangements")}</h3>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
          {ARRANGEMENTS.map((id) => (
            <li key={id}>
              <button type="button" className={tile} disabled={cards === 0} title={tc(`arrange.${id}.description`)} onClick={() => onPick({ type: "arrange", id })}>
                <span aria-hidden="true" className="flex aspect-[2/1] items-center justify-center overflow-hidden rounded-[6px] bg-bg">
                  <FreeThumb thumb={thumbs[id]} className="h-[88%]" />
                </span>
                <span className="truncate text-xs font-bold">{tc(`arrange.${id}.name`)}</span>
                <span className="sr-only">{tc(`arrange.${id}.description`)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="mt-4 flex flex-col gap-2">
        <h3 className="font-title text-sm font-bold">{tc("layouts")}</h3>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
          {LAYOUT_IDS.map((id) => (
            <li key={id}>
              <button type="button" className={tile} disabled={cards === 0} title={t(`layouts.${id}.description`)} onClick={() => onPick({ type: "layout", id })}>
                <LayoutThumb layout={id} />
                <span className="truncate text-xs font-bold">{t(`layouts.${id}.name`)}</span>
                <span className="sr-only">{t(`layouts.${id}.description`)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
