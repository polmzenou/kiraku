"use client";

import { useTranslations } from "next-intl";
import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { Fuda } from "@/components/fuda/Fuda";
import { useReducedFx } from "@/components/motion/MotionPreference";
import type { FreeComposition, FreeShowcaseCard, FreeShowcaseOrnament } from "@/lib/showcase/content";
import type { NodeGeometry } from "@/lib/showcase/free/editor";
import { BASIS, freeCardSizing } from "@/lib/showcase/free/formats";
import type { Box } from "@/lib/showcase/free/geometry";
import { boxesByKey } from "@/lib/showcase/free/gestures";
import type { Composition } from "@/lib/showcase/free/model";
import { canvasTransform, fitView, stepZoom, visibleCenter, zoomOf, type View, type Viewport } from "@/lib/showcase/free/viewport";
import { SHOWCASE_THEMES, type ShowcaseThemeId } from "@/lib/showcase/theme-registry";
import { FreeCanvas, type FreeSlot } from "../FreeCanvas";
import type { OrnamentEdit } from "../FreeOrnament";
import { Guides } from "./Guides";
import { SelectionOverlay } from "./SelectionOverlay";
import { useCanvasGestures, type GuidesHandle, type OverlayHandle } from "./useCanvasGestures";

/**
 * Point de dépôt d'une carte ou d'un ornement venu d'un bac : centre en pb de la toile, ou null hors de la zone de la
 * toile ; centre de ce qui est visible (ornement touché dans la palette) ; focus sur la toile.
 */
export type CanvasHandle = {
  dropPoint: (clientX: number, clientY: number) => { x: number; y: number } | null;
  visibleCenter: () => { x: number; y: number };
  focusStage: () => void;
};

/** Clé d'une carte de la toile (nodeKey de l'éditeur). */
export const cardKey = (cardId: string) => `card:${cardId}`;

/**
 * Face d'une carte de la toile : gardée d'un rendu à l'autre (pas de nouveau rendu de la fuda) tant que la carte, sa
 * taille et la finesse de son image ne changent pas.
 */
const CardFace = memo(
  function CardFace({ card, size, px }: { card: FreeShowcaseCard; size: "sm" | "md" | "lg"; px: number }) {
    return <Fuda card={card} series={card.series} size={size} sizes={`${px}px`} still tilt={false} />;
  },
  (a, b) => a.card.cardId === b.card.cardId && a.card.imageUrl === b.card.imageUrl && a.size === b.size && a.px === b.px,
);

/** Cartes et ornements de la toile : rendus une fois, puis seulement quand la composition ou la sélection change. */
const CanvasLayer = memo(function CanvasLayer({
  content,
  slots,
  label,
  decor,
  ornamentEdit,
}: {
  content: FreeComposition;
  slots: readonly FreeSlot[];
  label: string;
  decor: boolean;
  ornamentEdit: (o: FreeShowcaseOrnament) => OrnamentEdit;
}) {
  return <FreeCanvas composition={content} slots={slots} label={label} decor={decor} ornamentEdit={ornamentEdit} />;
});

/**
 * Toile du compositeur : la composition à son format, sur son décor en image fixe, cartes figées (sans effet de
 * rareté ni inclinaison), ornements saisissables, vue zoomable (Ctrl + molette, deux doigts dans le vide, boutons),
 * sélection et poignées par-dessus, guides d'aimantation, lasso. Les gestes (useCanvasGestures) ne passent par React
 * qu'au relâchement. Clavier : Tab et Maj + Tab vont d'un nœud à l'autre (cartes par importance, puis ornements ;
 * focus itinérant, le nœud prend la sélection) ; les autres raccourcis sont lus par le compositeur.
 */
export function ComposerCanvas({
  composition,
  content,
  selection,
  locked,
  theme,
  label,
  magnet,
  grid,
  disabled,
  cardLabel,
  ornamentLabel,
  onSelect,
  onDeselect,
  onCommit,
  empty,
  ref,
}: {
  composition: Composition;
  content: FreeComposition;
  selection: readonly string[];
  /** Nœuds verrouillés. */
  locked: readonly string[];
  theme: ShowcaseThemeId;
  label: string;
  magnet: boolean;
  grid: boolean;
  disabled: boolean;
  /** Libellé d'une carte pour les lecteurs d'écran (nom, place, sélection). */
  cardLabel: (card: FreeShowcaseCard) => string;
  /** Libellé d'un ornement pour les lecteurs d'écran. */
  ornamentLabel: (ornament: FreeShowcaseOrnament) => string;
  onSelect: (keys: readonly string[], mode: "replace" | "add" | "toggle") => void;
  onDeselect: () => void;
  onCommit: (nodes: NodeGeometry[], kind: "move" | "resize" | "rotate" | "pinch") => void;
  /** Toile vide : invitation à poser des cartes. */
  empty?: ReactNode;
  ref?: Ref<CanvasHandle>;
}) {
  const t = useTranslations("showcase.composer");
  const surface = useRef<HTMLDivElement>(null);
  const canvasEl = useRef<HTMLDivElement>(null);
  const overlay = useRef<OverlayHandle>(null);
  const guides = useRef<GuidesHandle>(null);
  const lasso = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [animate, setAnimate] = useState(false);
  const reduced = useReducedFx();
  const { format } = composition;
  const media = SHOWCASE_THEMES[theme].media;
  const decor = media ? (format === "16x9" ? media.desktop.still : media.mobile.still) : null;

  // Marge autour de la toile ajustée : de quoi attraper les poignées d'une carte au bord
  const margin = viewport && viewport.width >= 640 ? 40 : 28;

  const latestView = useRef({ view, viewport, format });
  useEffect(() => {
    latestView.current = { view, viewport, format };
  });

  // Taille de la zone : la vue repart ajustée à chaque changement (rotation de l'écran, format)
  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const next = { width: entry.contentRect.width, height: entry.contentRect.height };
      if (next.width < 1 || next.height < 1) return;
      setViewport(next);
      setView(fitView(next, format, next.width >= 640 ? 40 : 28));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [format]);

  const fallbackView: View = { scale: 1, ox: 0, oy: 0 };
  const currentView = view ?? fallbackView;
  const lockedSet = useMemo(() => new Set(locked), [locked]);
  const { handlers, cancel } = useCanvasGestures({
    surface,
    canvas: canvasEl,
    overlay,
    guides,
    lasso,
    context: { composition, selection, view: currentView, viewport: viewport ?? { width: 1, height: 1 }, margin, magnet, grid, disabled: disabled || !view, locked: lockedSet },
    callbacks: {
      select: onSelect,
      deselect: onDeselect,
      commit: onCommit,
      setView: (v) => {
        setAnimate(false);
        setView(v);
      },
    },
  });

  // Un enregistrement ou l'aperçu commence : un geste en cours est abandonné
  useEffect(() => {
    if (disabled) cancel();
  }, [disabled, cancel]);

  useImperativeHandle(
    ref,
    () => ({
      dropPoint: (clientX, clientY) => {
        const area = surface.current?.getBoundingClientRect();
        const box = canvasEl.current?.getBoundingClientRect();
        if (!area || !box || clientX < area.left || clientX > area.right || clientY < area.top || clientY > area.bottom) return null;
        const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
        return { x: Math.round(clamp01((clientX - box.left) / box.width) * BASIS), y: Math.round(clamp01((clientY - box.top) / box.height) * BASIS) };
      },
      visibleCenter: () => {
        const v = latestView.current;
        return v.view && v.viewport ? visibleCenter(v.view, v.viewport, v.format) : { x: BASIS / 2, y: BASIS / 2 };
      },
      focusStage: () => surface.current?.focus(),
    }),
    [],
  );

  const tr = view && viewport ? canvasTransform(view, viewport, format, margin) : null;
  const canvasWidth = tr?.width ?? 0;

  const selected = useMemo(() => new Set(selection), [selection]);
  // Ordre de Tab : les cartes par importance, puis les ornements par plan
  const order = useMemo(() => [...content.cards.map((c) => cardKey(c.cardId)), ...content.ornaments.map((o) => `ornament:${o.id}`)], [content]);
  const focusKey = selection.find((k) => order.includes(k)) ?? order[0] ?? null;
  const slots: FreeSlot[] = useMemo(
    () =>
      content.cards.map((card) => {
        const { size } = freeCardSizing(card.w, format);
        // Image à la taille de la toile ajustée, deux fois plus fine pour le zoom
        const px = Math.max(64, Math.round(((card.w / BASIS) * canvasWidth * 2) / 32) * 32);
        const key = cardKey(card.cardId);
        return {
          rarity: card.rarity,
          selected: selected.has(key),
          node: (
            <button
              type="button"
              className="vc-card"
              data-node-key={key}
              data-locked={lockedSet.has(key) || undefined}
              tabIndex={key === focusKey ? 0 : -1}
              aria-pressed={selected.has(key)}
              aria-label={cardLabel(card)}
              onFocus={(e) => {
                // Focus au clavier : la carte prend la sélection (au pointeur, le moteur de gestes s'en charge)
                if (e.currentTarget.matches(":focus-visible") && !selected.has(key)) onSelect([key], "replace");
              }}
            >
              <CardFace card={card} size={size} px={px} />
            </button>
          ),
        };
      }),
    [content.cards, format, canvasWidth, selected, focusKey, cardLabel, onSelect, lockedSet],
  );

  const ornamentEdit = useCallback(
    (o: FreeShowcaseOrnament): OrnamentEdit => {
      const key = `ornament:${o.id}`;
      return {
        nodeKey: key,
        label: ornamentLabel(o),
        selected: selected.has(key),
        locked: lockedSet.has(key),
        tabIndex: key === focusKey ? 0 : -1,
        onFocus: (e) => {
          if (e.currentTarget.matches(":focus-visible") && !selected.has(key)) onSelect([key], "replace");
        },
      };
    },
    [ornamentLabel, selected, lockedSet, focusKey, onSelect],
  );

  // Boîtes des nœuds sélectionnés
  const selectedBoxes = useMemo(() => {
    const all = boxesByKey(composition);
    return selection.flatMap((k): Box[] => (all.has(k) ? [all.get(k)!.box] : []));
  }, [composition, selection]);

  /** Tab et Maj + Tab : de nœud en nœud (cartes par importance, puis ornements), puis hors de la toile. */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey) return;
    const key = (e.target as HTMLElement).closest<HTMLElement>("[data-node-key]")?.dataset.nodeKey;
    if (!key) return;
    const next = order[order.indexOf(key) + (e.shiftKey ? -1 : 1)];
    if (!next) return;
    e.preventDefault();
    onSelect([next], "replace");
    surface.current?.querySelector<HTMLElement>(`[data-node-key="${CSS.escape(next)}"]`)?.focus();
  };

  const zoom = view && viewport ? zoomOf(view, viewport, format, margin) : 1;
  const jump = (next: View | null) => {
    if (!next) return;
    setAnimate(!reduced);
    setView(next);
  };

  return (
    <div
      ref={surface}
      role="application"
      aria-label={t("canvas")}
      aria-describedby="vc-canvas-help"
      tabIndex={-1}
      className="vc-stage"
      onKeyDown={onKeyDown}
      {...handlers}
    >
      <p id="vc-canvas-help" className="sr-only">
        {t("canvasHelp")}
      </p>
      {tr && (
        <div
          ref={canvasEl}
          className="vc-canvas"
          data-decor={decor ? "" : undefined}
          data-animate={animate || undefined}
          style={{ width: tr.width, height: tr.height, transform: `translate3d(${tr.x}px, ${tr.y}px, 0) scale(${tr.k})` } as CSSProperties}
          onTransitionEnd={() => setAnimate(false)}
        >
          {decor && (
            // eslint-disable-next-line @next/next/no-img-element -- fichier public déjà dimensionné, sans optimisation
            <img src={decor} alt="" decoding="async" draggable={false} className="vc-decor" />
          )}
          <CanvasLayer content={content} slots={slots} label={label} decor={decor !== null} ornamentEdit={ornamentEdit} />
          {grid && magnet && <span aria-hidden="true" className="vc-gridlines" />}
        </div>
      )}
      {view && <SelectionOverlay ref={overlay} boxes={selectedBoxes} view={view} locked={selection.length > 0 && selection.every((k) => lockedSet.has(k))} />}
      <Guides ref={guides} />
      <div ref={lasso} className="vc-lasso" hidden />
      {empty && content.cards.length === 0 && content.ornaments.length === 0 && (
        <div className="vc-empty" data-no-gesture>
          {empty}
        </div>
      )}
      {view && viewport && (
        <div className="vc-float right-2 bottom-2" role="group" aria-label={t("zoom.label")} data-no-gesture>
          <button type="button" className="vc-tool" data-size="icon" data-zoom-step aria-label={t("zoom.out")} onClick={() => jump(stepZoom(view, -1, viewport, format, margin))}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M5 12h14" />
            </svg>
          </button>
          <button
            type="button"
            className="vc-tool" data-size="value"
            aria-label={t("zoom.fit", { zoom })}
            onClick={() => jump(fitView(viewport, format, margin))}
          >
            {t("zoom.value", { zoom })}
          </button>
          <button type="button" className="vc-tool" data-size="icon" data-zoom-step aria-label={t("zoom.in")} onClick={() => jump(stepZoom(view, 1, viewport, format, margin))}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M5 12h14M12 5v14" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
