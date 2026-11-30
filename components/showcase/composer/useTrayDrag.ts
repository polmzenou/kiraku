"use client";

import { createElement, useEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { DRAG_SLOP, isDrag } from "@/lib/showcase/free/gestures";

/** Appui long (doigt) avant qu'un élément du bac se détache pour être glissé sur la toile. */
export const TRAY_HOLD_MS = 320;

type Drag<T> = { id: number; item: T; x: number; y: number; active: boolean; timer: number; el: HTMLElement };

/** Gestionnaires du glisser d'un élément d'un bac (à brancher dans les événements pointeur de son bouton). */
export type TrayDrag<T> = {
  /** Appui ; `enabled` faux : l'élément ne se glisse pas (déjà posé, bac plein, verrouillé). */
  down: (e: PointerEvent<HTMLElement>, item: T, enabled: boolean) => void;
  move: (e: PointerEvent<HTMLElement>) => void;
  up: (e: PointerEvent<HTMLElement>) => void;
  cancel: () => void;
  lost: (e: PointerEvent<HTMLElement>) => void;
  /** Le clic qui suit un glissé : à ignorer (vrai une seule fois). */
  consumeClick: () => boolean;
  /** Fantôme qui suit le pointeur pendant un glissé (portail dans la fenêtre du compositeur). */
  ghost: ReactNode;
};

const ghostTransform = (x: number, y: number) => `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;

/**
 * Glisser un élément d'un bac (cartes, ornements) jusqu'à la toile : à la souris d'emblée, au doigt après un appui
 * long (bouger avant fait défiler le bac). Un fantôme suit le pointeur, dessiné dans la fenêtre du compositeur (hors
 * du tiroir, qui s'efface pendant le glissé) ; au lâcher, `onDrop` dit si l'élément a été posé. Le clic qui suit un
 * glissé est ignoré (`consumeClick`). `scroller` : la zone qui défile, bloquée pendant un glissé au doigt.
 */
export function useTrayDrag<T>({
  scroller,
  onDrop,
  onDragging,
  ghost,
  ghostClass = "",
}: {
  scroller: RefObject<HTMLElement | null>;
  onDrop: (item: T, clientX: number, clientY: number) => boolean;
  onDragging: (dragging: boolean) => void;
  /** Ce que montre le fantôme. */
  ghost: (item: T) => ReactNode;
  ghostClass?: string;
}): TrayDrag<T> {
  const drag = useRef<Drag<T> | null>(null);
  const suppressClick = useRef(false);
  // Fenêtre où le fantôme est dessiné : il s'y retrouve par sa classe (pas de ref pendant le rendu)
  const root = useRef<Element | null>(null);
  const [ghostItem, setGhostItem] = useState<{ item: T; x: number; y: number; root: Element } | null>(null);

  // Un élément détaché au doigt ne fait plus défiler le bac
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onTouchMove = (e: TouchEvent) => {
      if (drag.current?.active) e.preventDefault();
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, [scroller]);

  const moveGhost = (x: number, y: number) => {
    const el = root.current?.querySelector<HTMLElement>(":scope > .vc-ghost");
    if (el) el.style.transform = ghostTransform(x, y);
  };

  const activate = (d: Drag<T>, x: number, y: number) => {
    d.active = true;
    suppressClick.current = true;
    try {
      d.el.setPointerCapture(d.id);
    } catch {
      // Pointeur déjà relâché
    }
    root.current = d.el.closest("dialog") ?? document.body;
    setGhostItem({ item: d.item, x, y, root: root.current });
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

  return {
    down: (e, item, enabled) => {
      suppressClick.current = false;
      if (!enabled || (e.pointerType === "mouse" && e.button !== 0)) return;
      const d: Drag<T> = { id: e.pointerId, item, x: e.clientX, y: e.clientY, active: false, timer: 0, el: e.currentTarget };
      if (e.pointerType !== "mouse") {
        d.timer = window.setTimeout(() => {
          if (drag.current !== d) return;
          activate(d, d.x, d.y);
        }, TRAY_HOLD_MS);
      }
      drag.current = d;
    },
    move: (e) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      if (!d.active) {
        if (!isDrag(e.clientX - d.x, e.clientY - d.y, DRAG_SLOP)) return;
        // Au doigt, bouger avant l'appui long : on fait défiler le bac
        if (e.pointerType !== "mouse") {
          end();
          return;
        }
        activate(d, e.clientX, e.clientY);
      }
      moveGhost(e.clientX, e.clientY);
    },
    up: (e) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      if (d.active) onDrop(d.item, e.clientX, e.clientY);
      end();
    },
    cancel: end,
    lost: (e) => {
      if (drag.current?.id === e.pointerId && drag.current.active) end();
    },
    consumeClick: () => {
      if (!suppressClick.current) return false;
      suppressClick.current = false;
      return true;
    },
    ghost: ghostItem
      ? createPortal(
          createElement(
            "div",
            { className: `vc-ghost ${ghostClass}`, "aria-hidden": true, style: { transform: ghostTransform(ghostItem.x, ghostItem.y) } },
            ghost(ghostItem.item),
          ),
          ghostItem.root,
        )
      : null,
  };
}
