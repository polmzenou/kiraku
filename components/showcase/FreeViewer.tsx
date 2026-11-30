"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Fuda } from "@/components/fuda/Fuda";
import { useReducedFx } from "@/components/motion/MotionPreference";
import type { FreeComposition } from "@/lib/showcase/content";
import { freeCardSizing } from "@/lib/showcase/free/formats";
import { pinchTransform, type Vec } from "@/lib/showcase/free/geometry";
import { isLiveCard } from "@/lib/showcase/free/render";
import {
  canvasTransform,
  fitView,
  isDoubleTap,
  KEY_PAN_PX,
  panBy,
  pinchView,
  stepZoom,
  toggleZoom,
  wheelZoomFactor,
  zoomAt,
  zoomOf,
  type View,
  type Viewport,
} from "@/lib/showcase/free/viewport";
import { SHOWCASE_THEMES, type ShowcaseThemeId } from "@/lib/showcase/theme-registry";
import { CloseIcon } from "../ui/IconButton";
import { FreeCanvas, type FreeSlot } from "./FreeCanvas";

/** Marge autour de la toile ajustée (px). */
const MARGIN = 16;
/** Entrée d'historique de la visionneuse : le bouton retour d'Android la referme au lieu de quitter la page. */
const HISTORY_KEY = "kirakuFreeViewer";
/** Au-delà de ce déplacement (px), un appui devient un glissé (ni appui, ni double appui). */
const TAP_SLOP = 8;
/** Bouton rond de 44 px, clair sur le fond sombre de la visionneuse (Yoru comme Washi). */
const roundButton =
  "relative inline-flex size-11 shrink-0 items-center justify-center rounded-full text-washi-paper transition-[transform,background-color] duration-150 hover:bg-white/10 active:scale-[.94] motion-reduce:transition-none";

type Gesture =
  | { kind: "pan"; last: Vec; moved: number }
  | { kind: "pinch"; ids: [number, number]; start: [Vec, Vec]; view: View };

/**
 * « Voir en grand » d'une vitrine libre : la composition en plein écran, dans un <dialog> natif (focus piégé, Échap),
 * sur son décor en image fixe. Zoom aux doigts, déplacement, double appui (zoom sous le doigt, puis retour à la vue
 * entière), Ctrl + molette ou pincement du pavé tactile, touches + − 0 et flèches. Le bouton retour d'Android la
 * referme (entrée d'historique). Cartes figées sauf les deux plus grandes, sans effet de rareté ni lien. Calculs de
 * la vue : lib/showcase/free/viewport.ts. Mouvement réduit : aucun zoom animé.
 */
export function FreeViewer({
  composition,
  theme,
  name,
  label,
  onClose,
}: {
  composition: FreeComposition;
  theme: ShowcaseThemeId;
  name: string;
  label: string;
  onClose: () => void;
}) {
  const t = useTranslations("showcase.viewer");
  const reduced = useReducedFx();
  const dialog = useRef<HTMLDialogElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [animate, setAnimate] = useState(false);
  const [moving, setMoving] = useState(false);
  const popped = useRef(false);
  const pointers = useRef(new Map<number, Vec>());
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const { format } = composition;
  const media = SHOWCASE_THEMES[theme].media;

  // Ouverture : fenêtre modale et entrée d'historique (une seule, même si l'effet est rejoué)
  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    if (!(window.history.state as Record<string, unknown> | null)?.[HISTORY_KEY]) window.history.pushState({ [HISTORY_KEY]: true }, "");
    const onPop = () => {
      popped.current = true;
      dialog.current?.close();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Taille de la zone d'affichage : la vue repart ajustée à chaque changement (rotation de l'écran)
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const next = { width: entry.contentRect.width, height: entry.contentRect.height };
      if (next.width < 1 || next.height < 1) return;
      setViewport(next);
      setView(fitView(next, format, MARGIN));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [format]);

  // Molette : Ctrl (ou le pincement d'un pavé tactile) zoome sous le pointeur, sinon déplace. Écouteur actif pour
  // empêcher le défilement et le zoom de la page.
  useEffect(() => {
    const el = area.current;
    if (!el || !viewport) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      setAnimate(false);
      setView((v) => {
        if (!v) return v;
        if (e.ctrlKey || e.metaKey) return zoomAt(v, wheelZoomFactor(e.deltaY, e.deltaMode), { x: e.clientX - rect.left, y: e.clientY - rect.top }, viewport, format, MARGIN);
        return panBy(v, -e.deltaX, -e.deltaY, viewport, format, MARGIN);
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [viewport, format]);

  const closeNow = () => dialog.current?.close();

  const handleClose = () => {
    // Fermée autrement que par le bouton retour : on retire l'entrée d'historique qu'elle avait ajoutée
    if (!popped.current && (window.history.state as Record<string, unknown> | null)?.[HISTORY_KEY]) window.history.back();
    onClose();
  };

  /** Change la vue d'un coup (bouton, touche, double appui) : animée, sauf en mouvement réduit. */
  const jump = (next: (v: View, vp: Viewport) => View) => {
    if (!view || !viewport) return;
    setAnimate(!reduced);
    setView(next(view, viewport));
  };

  const local = (e: PointerEvent<HTMLDivElement>): Vec => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    setAnimate(false);
    if (pointers.current.size === 2 && view) {
      const [a, b] = [...pointers.current.entries()];
      gesture.current = { kind: "pinch", ids: [a[0], b[0]], start: [a[1], b[1]], view };
      lastTap.current = null;
    } else if (pointers.current.size === 1) {
      gesture.current = { kind: "pan", last: p, moved: 0 };
    }
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId) || !viewport) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch") {
      const a = pointers.current.get(g.ids[0]);
      const b = pointers.current.get(g.ids[1]);
      if (!a || !b) return;
      setMoving(true);
      setView(pinchView(g.view, pinchTransform(g.start, [a, b]), viewport, format, MARGIN));
      return;
    }
    const dx = p.x - g.last.x;
    const dy = p.y - g.last.y;
    g.last = p;
    g.moved += Math.abs(dx) + Math.abs(dy);
    if (g.moved <= TAP_SLOP) return;
    setMoving(true);
    setView((v) => (v ? panBy(v, dx, dy, viewport, format, MARGIN) : v));
  };

  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (e.type === "pointerup" && g?.kind === "pan" && g.moved <= TAP_SLOP) {
      const tap = { t: e.timeStamp, x: p.x, y: p.y };
      if (isDoubleTap(lastTap.current, tap)) {
        lastTap.current = null;
        jump((v, vp) => toggleZoom(v, p, vp, format, MARGIN));
      } else {
        lastTap.current = tap;
      }
    }
    const [rest] = [...pointers.current.values()];
    // Un doigt reste après un pincement : il reprend le déplacement, sans compter comme un appui
    gesture.current = rest ? { kind: "pan", last: rest, moved: TAP_SLOP + 1 } : null;
    if (!rest) setMoving(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    const center = (fn: (v: View, vp: Viewport) => View) => {
      e.preventDefault();
      jump(fn);
    };
    switch (e.key) {
      case "+":
      case "=":
        return center((v, vp) => stepZoom(v, 1, vp, format, MARGIN));
      case "-":
      case "_":
        return center((v, vp) => stepZoom(v, -1, vp, format, MARGIN));
      case "0":
        return center((_, vp) => fitView(vp, format, MARGIN));
      case "ArrowLeft":
        return center((v, vp) => panBy(v, KEY_PAN_PX, 0, vp, format, MARGIN));
      case "ArrowRight":
        return center((v, vp) => panBy(v, -KEY_PAN_PX, 0, vp, format, MARGIN));
      case "ArrowUp":
        return center((v, vp) => panBy(v, 0, KEY_PAN_PX, vp, format, MARGIN));
      case "ArrowDown":
        return center((v, vp) => panBy(v, 0, -KEY_PAN_PX, vp, format, MARGIN));
    }
  };

  const tr = view && viewport ? canvasTransform(view, viewport, format, MARGIN) : null;
  const zoom = view && viewport ? zoomOf(view, viewport, format, MARGIN) : 1;
  // Images à la taille de la toile ajustée, deux fois plus fines pour le zoom
  const slots: FreeSlot[] = composition.cards.map((card) => {
    const { size } = freeCardSizing(card.w, format);
    const px = tr ? (card.w / 10_000) * tr.width : 160;
    const live = isLiveCard(card.position);
    return {
      rarity: card.rarity,
      node: <Fuda card={card} series={card.series} size={size} sizes={`${Math.max(64, Math.round(px * 2))}px`} still={!live} tilt={false} describeImage />,
    };
  });
  const decor = media ? (format === "16x9" ? media.desktop.still : media.mobile.still) : null;

  return (
    <dialog
      ref={dialog}
      aria-label={t("title", { name })}
      onClose={handleClose}
      onKeyDown={onKeyDown}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden overscroll-contain bg-transparent p-0 text-washi-paper opacity-0 transition-[opacity,display,overlay] transition-discrete duration-200 backdrop:bg-black/90 open:opacity-100 starting:open:opacity-0 motion-reduce:transition-none"
    >
      <div className="flex h-full flex-col">
        <div className="flex min-h-14 items-center justify-between gap-3 px-3 pt-[env(safe-area-inset-top)]">
          <p className="min-w-0 truncate pl-1 font-title text-base font-bold">{name}</p>
          <button type="button" aria-label={t("close")} onClick={closeNow} className={roundButton}>
            <CloseIcon />
          </button>
        </div>

        <div
          ref={area}
          className="vt-viewer-stage relative min-h-0 flex-1 overflow-hidden"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
        >
          {tr && (
            <div
              className="vt-viewer-canvas"
              data-animate={animate || undefined}
              data-moving={moving || undefined}
              data-decor={decor ? "" : undefined}
              style={{ width: tr.width, height: tr.height, transform: `translate3d(${tr.x}px, ${tr.y}px, 0) scale(${tr.k})` }}
            >
              {decor && (
                // eslint-disable-next-line @next/next/no-img-element -- fichier public déjà dimensionné, sans optimisation
                <img src={decor} alt="" decoding="async" draggable={false} className="vt-viewer-decor" />
              )}
              <FreeCanvas composition={composition} slots={slots} label={label} decor={decor !== null} />
            </div>
          )}
        </div>

        <div className="flex flex-col items-center gap-1 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div role="group" aria-label={t("controls")} className="flex items-center gap-2">
            <button type="button" aria-label={t("zoomOut")} onClick={() => jump((v, vp) => stepZoom(v, -1, vp, format, MARGIN))} className={roundButton}>
              <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M5 12h14" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => jump((_, vp) => fitView(vp, format, MARGIN))}
              aria-label={t("fit", { zoom })}
              className="min-h-11 min-w-20 rounded-full px-3 text-sm font-bold tabular-nums text-washi-paper hover:bg-white/10"
            >
              {t("zoom", { zoom })}
            </button>
            <button type="button" aria-label={t("zoomIn")} onClick={() => jump((v, vp) => stepZoom(v, 1, vp, format, MARGIN))} className={roundButton}>
              <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M5 12h14M12 5v14" />
              </svg>
            </button>
          </div>
          <p className="text-center text-xs text-washi-paper/65">
            <span className="pointer-fine:hidden">{t("hintTouch")}</span>
            <span className="hidden pointer-fine:inline">{t("hintMouse")}</span>
          </p>
        </div>
      </div>
    </dialog>
  );
}
