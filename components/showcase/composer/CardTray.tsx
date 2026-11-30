"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Fuda } from "@/components/fuda/Fuda";
import { SEARCH_MAX_LENGTH } from "@/lib/catalog/search";
import type { CollectionItem } from "@/lib/collection/view";
import { DRAG_SLOP, isDrag } from "@/lib/showcase/free/gestures";
import { RarityChips } from "../../collection/RarityChips";
import { useCollectionPicker } from "../../profile/useCollectionPicker";
import { Button } from "../../ui/Button";

/** Appui long (doigt) avant qu'une carte du bac se détache pour être glissée sur la toile. */
const TRAY_HOLD_MS = 320;

type Drag = { id: number; item: CollectionItem; x: number; y: number; active: boolean; timer: number; el: HTMLElement };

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
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const ghost = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Carte qui suit le doigt, dessinée dans la fenêtre du compositeur (hors du tiroir, qui s'efface pendant le glissé)
  const [ghostItem, setGhostItem] = useState<{ item: CollectionItem; x: number; y: number; root: Element } | null>(null);

  // Une carte détachée au doigt ne fait plus défiler le bac
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onTouchMove = (e: TouchEvent) => {
      if (drag.current?.active) e.preventDefault();
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, []);

  const moveGhost = (x: number, y: number) => {
    const el = ghost.current;
    if (el) el.style.transform = `translate3d(${x - 38}px, ${y - 53}px, 0)`;
  };

  const activate = (d: Drag, x: number, y: number) => {
    d.active = true;
    suppressClick.current = true;
    try {
      d.el.setPointerCapture(d.id);
    } catch {
      // Pointeur déjà relâché
    }
    setGhostItem({ item: d.item, x, y, root: d.el.closest("dialog") ?? document.body });
    onDragging(true);
    navigator.vibrate?.(8);
  };

  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    window.clearTimeout(d.timer);
    if (d.active) {
      setGhostItem(null);
      onDragging(false);
    }
  };

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, item: CollectionItem) => {
    suppressClick.current = false;
    if (full || placed.has(item.cardId) || (e.pointerType === "mouse" && e.button !== 0)) return;
    const d: Drag = { id: e.pointerId, item, x: e.clientX, y: e.clientY, active: false, timer: 0, el: e.currentTarget };
    if (e.pointerType !== "mouse") {
      d.timer = window.setTimeout(() => {
        if (drag.current !== d) return;
        activate(d, d.x, d.y);
      }, TRAY_HOLD_MS);
    }
    drag.current = d;
  };

  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (!d.active) {
      const moved = isDrag(e.clientX - d.x, e.clientY - d.y, DRAG_SLOP);
      if (!moved) return;
      // Au doigt, bouger avant l'appui long : on fait défiler le bac
      if (e.pointerType !== "mouse") {
        end();
        return;
      }
      activate(d, e.clientX, e.clientY);
    }
    moveGhost(e.clientX, e.clientY);
  };

  const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (d.active) onDrop(d.item, e.clientX, e.clientY);
    end();
  };

  const choose = (item: CollectionItem) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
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
                    onPointerDown={(e) => onPointerDown(e, item)}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={end}
                    onLostPointerCapture={(e) => {
                      if (drag.current?.id === e.pointerId && drag.current.active) end();
                    }}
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

      {ghostItem &&
        createPortal(
          <div ref={ghost} className="vc-ghost" aria-hidden="true" style={{ transform: `translate3d(${ghostItem.x - 38}px, ${ghostItem.y - 53}px, 0)` }}>
            <Fuda card={ghostItem.item} series={ghostItem.item.series} size="sm" still tilt={false} describeImage={false} />
          </div>,
          ghostItem.root,
        )}
    </div>
  );
}
