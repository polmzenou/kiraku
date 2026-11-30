"use client";

import { useTranslations } from "next-intl";
import { useId, useRef } from "react";
import { Fuda } from "@/components/fuda/Fuda";
import { SEARCH_MAX_LENGTH } from "@/lib/catalog/search";
import type { CollectionItem } from "@/lib/collection/view";
import { RarityChips } from "../../collection/RarityChips";
import { useCollectionPicker } from "../../profile/useCollectionPicker";
import { Button } from "../../ui/Button";
import { useTrayDrag } from "./useTrayDrag";

/**
 * Bac de cartes du compositeur : sa collection (recherche, puces de rareté, « Voir plus »). Toucher une carte la pose
 * sur la toile (placée automatiquement, au-dessus des autres) ; la glisser jusqu'à la toile la pose à cet endroit (à
 * la souris d'emblée, au doigt après un appui long, pour laisser défiler le bac). Une carte déjà posée est marquée :
 * la toucher la sélectionne. Au-delà du plafond de cartes, plus rien ne se pose.
 */
export function CardTray({
  placed,
  count,
  max,
  onAdd,
  onDrop,
  onSelectPlaced,
  onDragging,
}: {
  placed: ReadonlySet<string>;
  count: number;
  max: number;
  onAdd: (item: CollectionItem) => void;
  /** Lâchée au point (clientX, clientY) : vrai si elle a été posée sur la toile. */
  onDrop: (item: CollectionItem, clientX: number, clientY: number) => boolean;
  onSelectPlaced: (cardId: string) => void;
  onDragging: (dragging: boolean) => void;
}) {
  const t = useTranslations("showcase");
  const tc = useTranslations("showcase.composer.tray");
  const picker = useCollectionPicker();
  const searchId = useId();
  const full = count >= max;
  const scroller = useRef<HTMLDivElement>(null);
  const tray = useTrayDrag<CollectionItem>({
    scroller,
    onDrop,
    onDragging,
    ghost: (item) => <Fuda card={item} series={item.series} size="sm" still tilt={false} describeImage={false} />,
  });

  const choose = (item: CollectionItem) => {
    if (tray.consumeClick()) return;
    if (placed.has(item.cardId)) onSelectPlaced(item.cardId);
    else if (!full) onAdd(item);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-3 pt-2">
        <p className="text-xs text-text-muted">{full ? tc("full", { max }) : tc("hint")}</p>
        <p className="shrink-0 text-xs font-bold tabular-nums" aria-live="polite">
          {tc("count", { count, max })}
        </p>
      </div>
      <div className="flex gap-2 px-3">
        <label htmlFor={searchId} className="sr-only">
          {t("searchLabel")}
        </label>
        <input
          id={searchId}
          type="search"
          value={picker.q}
          maxLength={SEARCH_MAX_LENGTH}
          placeholder={t("searchPlaceholder")}
          autoComplete="off"
          onChange={(e) => picker.search(e.currentTarget.value)}
          className="min-h-11 min-w-0 flex-1 rounded-control border border-border bg-surface px-3 text-text placeholder:text-text-muted"
        />
      </div>
      <RarityChips value={picker.rarities} onChange={picker.setRarities} className="flex shrink-0 gap-2 overflow-x-auto px-3 pb-1" />

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        {picker.items.length === 0 && !picker.loading && !picker.failed ? (
          <p className="py-6 text-center text-sm text-text-muted">{t("pickEmpty")}</p>
        ) : (
          <ul className="grid grid-cols-4 gap-2 lg:grid-cols-3">
            {picker.items.map((item) => {
              const isPlaced = placed.has(item.cardId);
              return (
                <li key={item.cardId}>
                  <button
                    type="button"
                    className="vc-tray-card text-left disabled:opacity-40"
                    data-placed={isPlaced || undefined}
                    disabled={full && !isPlaced}
                    aria-label={isPlaced ? tc("placed", { name: item.name }) : tc("add", { name: item.name })}
                    onPointerDown={(e) => tray.down(e, item, !full && !isPlaced)}
                    onPointerMove={(e) => tray.move(e)}
                    onPointerUp={(e) => tray.up(e)}
                    onPointerCancel={() => tray.cancel()}
                    onLostPointerCapture={(e) => tray.lost(e)}
                    onContextMenu={(e) => e.preventDefault()}
                    onClick={() => choose(item)}
                  >
                    <Fuda
                      card={item}
                      series={item.series}
                      size="sm"
                      still
                      tilt={false}
                      overlay={isPlaced && <span className="absolute bottom-6 left-1 rounded-sm bg-kin px-1 text-[10px] font-bold text-sumi">{tc("placedBadge")}</span>}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div aria-live="polite" className="flex justify-center pt-2">
          {picker.loading && <p className="text-sm text-text-muted">{t("loading")}</p>}
          {picker.failed && (
            <Button type="button" onClick={picker.retry}>
              {t("retry")}
            </Button>
          )}
          {!picker.loading && !picker.failed && picker.nextOffset !== null && picker.items.length > 0 && (
            <Button type="button" onClick={picker.more}>
              {t("more")}
            </Button>
          )}
        </div>
      </div>

      {tray.ghost}
    </div>
  );
}
