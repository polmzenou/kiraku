"use client";

import { useEffect, useRef, type DragEvent, type MouseEvent, type PointerEvent, type RefObject } from "react";
import type { NodeGeometry } from "@/lib/showcase/free/editor";
import { canvasIso, type FreeFormat } from "@/lib/showcase/free/formats";
import { pinchTransform, type Box, type Corner, type Rect, type Vec } from "@/lib/showcase/free/geometry";
import {
  boundsFor,
  boxesByKey,
  geometryOf,
  isDrag,
  lassoKeys,
  LONG_PRESS_MS,
  moveSelection,
  otherRects,
  otherWidths,
  pinchNodes,
  rectOf,
  resizeNode,
  rotateNode,
  type Handle,
  type SnapOptions,
} from "@/lib/showcase/free/gestures";
import { nodeKey, widthBounds, type Composition } from "@/lib/showcase/free/model";
import { pbToPercent } from "@/lib/showcase/free/render";
import type { Guide } from "@/lib/showcase/free/snap";
import { canvasTransform, panBy, pinchView, screenToCanvas, wheelZoomFactor, zoomAt, type View, type Viewport } from "@/lib/showcase/free/viewport";

/** Ce que le moteur lit au début et pendant un geste : l'état du compositeur au dernier rendu. */
export type GestureContext = {
  composition: Composition;
  selection: readonly string[];
  view: View;
  viewport: Viewport;
  /** Marge de la vue ajustée (px). */
  margin: number;
  magnet: boolean;
  grid: boolean;
  /** Enregistrement en cours, aperçu : la toile ne répond plus. */
  disabled: boolean;
  /** Nœuds verrouillés : ils ne bougent pas et le lasso les ignore ; les attraper déplace la vue (ou trace un lasso). */
  locked: ReadonlySet<string>;
};

/** Dessins impératifs pendant un geste (aucun rendu React) : sélection, guides, lasso. */
export type OverlayHandle = { show: (boxes: readonly Box[], view: View) => void; reset: () => void };
export type GuidesHandle = { draw: (guides: readonly Guide[], view: View) => void };

export type GestureCallbacks = {
  select: (keys: readonly string[], mode: "replace" | "add" | "toggle") => void;
  deselect: () => void;
  /** Fin d'un geste sur des nœuds : leur géométrie finale (pb). */
  commit: (nodes: NodeGeometry[], kind: "move" | "resize" | "rotate" | "pinch") => void;
  setView: (view: View) => void;
};

type Target = { type: "node"; key: string; locked: boolean } | { type: "handle"; handle: Handle } | { type: "empty" };
type Mods = { shift: boolean; alt: boolean; mod: boolean };

type NodeWork = { keys: string[]; start: Box[]; els: (HTMLElement | null)[]; next: Box[] };

type Gesture =
  | { kind: "pending"; id: number; start: Vec; target: Target; pointerType: string; mods: Mods; longPressed: boolean; timer: number }
  | ({ kind: "move"; id: number; origin: Vec; others: Rect[] } & NodeWork)
  | ({ kind: "resize"; id: number; corner: Corner; bounds: { minW: number; maxW: number }; widths: number[] } & NodeWork)
  | ({ kind: "rotate"; id: number; from: Vec } & NodeWork)
  | ({ kind: "pinch-nodes"; ids: [number, number]; startIso: [Vec, Vec]; bounds: { minW: number; maxW: number }[] } & NodeWork)
  | { kind: "pinch-view"; ids: [number, number]; startScreen: [Vec, Vec]; view: View; next: View }
  | { kind: "pan"; id: number; last: Vec; view: View; next: View }
  | { kind: "lasso"; id: number; start: Vec; additive: boolean; end: Vec };

const CORNERS: readonly string[] = ["nw", "ne", "se", "sw"];

/** Écritures directes dans le DOM pendant un geste (hors de React, une par image). */
function setTransform(el: HTMLElement | null | undefined, transform: string) {
  if (el) el.style.transform = transform;
}
function setHidden(el: HTMLElement | null | undefined, hidden: boolean) {
  if (el) el.hidden = hidden;
}
function setBox(el: HTMLElement | null | undefined, left: number, top: number, width: number, height: number) {
  if (!el) return;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
}

/** Transformation CSS de la toile pour une vue (même calcul que le rendu). */
function canvasCss(view: View, viewport: Viewport, format: FreeFormat, margin: number): string {
  const tr = canvasTransform(view, viewport, format, margin);
  return `translate3d(${tr.x}px, ${tr.y}px, 0) scale(${tr.k})`;
}

/**
 * Moteur de gestes du compositeur, en événements pointeur sur la zone de la toile (`touch-action: none`). Un doigt ou
 * la souris : déplacer ce qu'on attrape (la sélection), tirer un coin (rapport gardé, Alt depuis le centre), tourner
 * par la poignée ; à la souris dans le vide, un lasso ; au doigt dans le vide, déplacer la vue. Appui long au doigt :
 * ajoute la carte à la sélection (Maj ou Ctrl + clic à la souris). Deux doigts : agrandir et tourner la sélection si
 * le premier doigt l'a attrapée, sinon zoomer la vue. Capture et annulation comme BoosterScene, seuil de 6 px et clic
 * supprimé après un glissé comme useMarquee, une écriture par image (rAF) et `will-change` le temps du geste comme
 * SwipeNav. Pendant le geste, seule la `transform` des nœuds touchés change ; au relâchement, leurs variables finales
 * sont écrites avant de retirer la transformation temporaire (pas de saut d'une image), puis le geste est validé.
 */
export function useCanvasGestures({
  surface,
  canvas,
  overlay,
  guides,
  lasso,
  context,
  callbacks,
}: {
  surface: RefObject<HTMLDivElement | null>;
  canvas: RefObject<HTMLDivElement | null>;
  overlay: RefObject<OverlayHandle | null>;
  guides: RefObject<GuidesHandle | null>;
  lasso: RefObject<HTMLDivElement | null>;
  context: GestureContext;
  callbacks: GestureCallbacks;
}) {
  const ctx = useRef(context);
  const cb = useRef(callbacks);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Vec>());
  const latest = useRef<{ p: Vec; mods: Mods }>({ p: { x: 0, y: 0 }, mods: { shift: false, alt: false, mod: false } });
  const frame = useRef(0);
  const suppressClick = useRef(false);

  useEffect(() => {
    ctx.current = context;
    cb.current = callbacks;
  });

  // Rectangle de la zone, relevé au premier appui d'un geste (pas de mesure à chaque mouvement)
  const area = useRef<DOMRect | null>(null);
  const measure = () => {
    area.current = surface.current?.getBoundingClientRect() ?? null;
  };
  const local = (e: { clientX: number; clientY: number }): Vec => {
    const r = area.current;
    return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : { x: e.clientX, y: e.clientY };
  };
  const modsOf = (e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): Mods => ({ shift: e.shiftKey, alt: e.altKey, mod: e.ctrlKey || e.metaKey });
  const fitOf = () => {
    const c = ctx.current;
    return canvasTransform(c.view, c.viewport, c.composition.format, c.margin).width / canvasIso(c.composition.format).w;
  };
  const snapOf = (mods: Mods): SnapOptions => ({ magnet: ctx.current.magnet && !mods.alt, grid: ctx.current.grid, pxPerUnit: ctx.current.view.scale });

  // Carte : son emplacement (.vt-fnode) ; ornement : lui-même (.vt-forn), placé de la même façon
  const nodeEl = (key: string): HTMLElement | null =>
    canvas.current?.querySelector<HTMLElement>(`[data-node-key="${CSS.escape(key)}"]`)?.closest<HTMLElement>(".vt-fnode, .vt-forn") ?? null;

  /**
   * Place un nœud à sa boîte du moment, par sa seule transformation (unités de la toile ajustée). Le miroir d'un
   * ornement est porté par ses enfants (free-ornaments.css) : cette transformation ne le touche pas.
   */
  const place = (el: HTMLElement | null, start: Box, next: Box) => {
    if (!el) return;
    const fit = fitOf();
    const dx = (next.cx - start.cx) * fit;
    const dy = (next.cy - start.cy) * fit;
    el.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${next.rot}deg) scale(${next.w / start.w})`;
  };

  const work = (keys: readonly string[]): NodeWork => {
    const all = boxesByKey(ctx.current.composition);
    const kept = keys.filter((k) => all.has(k) && !ctx.current.locked.has(k));
    const start = kept.map((k) => all.get(k)!.box);
    const els = kept.map(nodeEl);
    for (const el of els) if (el) el.style.willChange = "transform";
    return { keys: kept, start, els, next: start };
  };

  /** Retire les transformations temporaires (annulation) ou écrit d'abord les variables finales (validation). */
  const release = (w: NodeWork, final: NodeGeometry[] | null) => {
    w.els.forEach((el, i) => {
      if (!el) return;
      const g = final?.[i];
      if (g) {
        el.style.setProperty("--x", pbToPercent(g.x));
        el.style.setProperty("--y", pbToPercent(g.y));
        el.style.setProperty("--w", pbToPercent(g.w));
        el.style.setProperty("--rot", `${g.rot}deg`);
      }
      el.style.removeProperty("transform");
      el.style.removeProperty("will-change");
    });
  };

  const clearDrawings = () => {
    guides.current?.draw([], ctx.current.view);
    overlay.current?.reset();
    setHidden(lasso.current, true);
    surface.current?.removeAttribute("data-moving");
    canvas.current?.removeAttribute("data-moving");
    setTransform(canvas.current, canvasCss(ctx.current.view, ctx.current.viewport, ctx.current.composition.format, ctx.current.margin));
  };

  // --- Une image par rAF : calcule et écrit ---
  const draw = () => {
    frame.current = 0;
    const g = gesture.current;
    if (!g) return;
    const c = ctx.current;
    const { p, mods } = latest.current;
    const format = c.composition.format;
    switch (g.kind) {
      case "move": {
        const delta = { x: (p.x - g.origin.x) / c.view.scale, y: (p.y - g.origin.y) / c.view.scale };
        const r = moveSelection(g.start, g.others, delta, format, snapOf(mods), mods.shift);
        g.next = g.start.map((b) => ({ ...b, cx: b.cx + r.dx, cy: b.cy + r.dy }));
        g.els.forEach((el, i) => place(el, g.start[i], g.next[i]));
        overlay.current?.show(g.next, c.view);
        guides.current?.draw(r.guides, c.view);
        return;
      }
      case "resize": {
        const r = resizeNode(g.start[0], g.corner, screenToCanvas(c.view, p), g.bounds, {
          fromCenter: mods.alt,
          otherWidths: g.widths,
          snap: { ...snapOf({ ...mods, alt: false }) },
          format,
        });
        g.next = [r.box];
        place(g.els[0], g.start[0], r.box);
        overlay.current?.show(g.next, c.view);
        return;
      }
      case "rotate": {
        const box = g.start[0];
        const rot = rotateNode(box.rot, { x: box.cx, y: box.cy }, g.from, screenToCanvas(c.view, p), { magnet: c.magnet && !mods.alt, step15: mods.shift });
        g.next = [{ ...box, rot }];
        place(g.els[0], box, g.next[0]);
        overlay.current?.show(g.next, c.view);
        return;
      }
      case "pinch-nodes": {
        const a = pointers.current.get(g.ids[0]);
        const b = pointers.current.get(g.ids[1]);
        if (!a || !b) return;
        g.next = pinchNodes(g.start, g.bounds, g.startIso, [screenToCanvas(c.view, a), screenToCanvas(c.view, b)], format);
        g.els.forEach((el, i) => place(el, g.start[i], g.next[i]));
        overlay.current?.show(g.next, c.view);
        return;
      }
      case "pinch-view": {
        const a = pointers.current.get(g.ids[0]);
        const b = pointers.current.get(g.ids[1]);
        if (!a || !b) return;
        g.next = pinchView(g.view, pinchTransform(g.startScreen, [a, b]), c.viewport, format, c.margin);
        setTransform(canvas.current, canvasCss(g.next, c.viewport, format, c.margin));
        return;
      }
      case "pan": {
        g.next = panBy(g.next, p.x - g.last.x, p.y - g.last.y, c.viewport, format, c.margin);
        g.last = p;
        setTransform(canvas.current, canvasCss(g.next, c.viewport, format, c.margin));
        return;
      }
      case "lasso": {
        g.end = p;
        setHidden(lasso.current, false);
        setBox(lasso.current, Math.min(g.start.x, p.x), Math.min(g.start.y, p.y), Math.abs(p.x - g.start.x), Math.abs(p.y - g.start.y));
        return;
      }
    }
  };

  const schedule = () => {
    if (!frame.current) frame.current = requestAnimationFrame(draw);
  };

  /** Annule le geste en cours : tout revient à l'état d'avant (rien n'est validé). */
  const cancel = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.kind === "pending") window.clearTimeout(g.timer);
    if ("els" in g) release(g, null);
    clearDrawings();
  };

  /** Valide le geste en cours avec la dernière position. */
  const finish = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    const g = gesture.current;
    if (!g || g.kind === "pending") return;
    draw();
    gesture.current = null;
    const c = ctx.current;
    const format = c.composition.format;
    if (g.kind === "move" || g.kind === "resize" || g.kind === "rotate" || g.kind === "pinch-nodes") {
      const final = g.keys.map((k, i) => geometryOf(k, g.next[i], format));
      release(g, final);
      guides.current?.draw([], c.view);
      cb.current.commit(final, g.kind === "pinch-nodes" ? "pinch" : g.kind);
      return;
    }
    if (g.kind === "pan" || g.kind === "pinch-view") {
      surface.current?.removeAttribute("data-moving");
      canvas.current?.removeAttribute("data-moving");
      cb.current.setView(g.next);
      return;
    }
    // Lasso : les nœuds qu'il touche, cartes et ornements, sauf les verrouillés
    setHidden(lasso.current, true);
    const rect = rectOf(screenToCanvas(c.view, g.start), screenToCanvas(c.view, g.end));
    const keys = lassoKeys(c.composition, rect, (n) => !c.locked.has(nodeKey(n)));
    if (keys.length > 0) cb.current.select(keys, g.additive ? "add" : "replace");
    else if (!g.additive) cb.current.deselect();
  };

  /** Un appui qui devient un glissé : le vrai geste commence. */
  const begin = (g: Extract<Gesture, { kind: "pending" }>) => {
    window.clearTimeout(g.timer);
    suppressClick.current = true;
    const c = ctx.current;
    const t = g.target;
    if (t.type === "node" && !t.locked) {
      let keys = [...c.selection];
      if (!keys.includes(t.key)) {
        keys = g.mods.shift || g.mods.mod ? [...keys, t.key] : [t.key];
        cb.current.select(keys, "replace");
      }
      const w = work(keys);
      gesture.current = { kind: "move", id: g.id, origin: g.start, others: otherRects(c.composition, new Set(w.keys)), ...w };
      return;
    }
    if (t.type === "handle") {
      const [key] = c.selection;
      const w = work(key && c.selection.length === 1 ? [key] : []);
      if (w.keys.length === 0) {
        gesture.current = null;
        return;
      }
      if (t.handle === "rotate") {
        gesture.current = { kind: "rotate", id: g.id, from: screenToCanvas(c.view, g.start), ...w };
        return;
      }
      const { node } = boxesByKey(c.composition).get(w.keys[0])!;
      gesture.current = {
        kind: "resize",
        id: g.id,
        corner: t.handle,
        bounds: widthBounds(node, c.composition.format),
        widths: otherWidths(c.composition, new Set(w.keys), node.kind),
        ...w,
      };
      return;
    }
    // Dans le vide (ou sur un nœud verrouillé) : lasso à la souris, déplacement de la vue au doigt
    if (g.pointerType === "mouse") {
      gesture.current = { kind: "lasso", id: g.id, start: g.start, additive: g.mods.shift || g.mods.mod, end: g.start };
      return;
    }
    surface.current?.setAttribute("data-moving", "");
    canvas.current?.setAttribute("data-moving", "");
    gesture.current = { kind: "pan", id: g.id, last: g.start, view: c.view, next: c.view };
  };

  /** Un appui sans glissé. */
  const tap = (g: Extract<Gesture, { kind: "pending" }>) => {
    window.clearTimeout(g.timer);
    if (g.longPressed) return;
    const c = ctx.current;
    const t = g.target;
    if (t.type === "node") {
      if (g.mods.shift || g.mods.mod) cb.current.select([t.key], "toggle");
      else if (c.selection.length > 1 || !c.selection.includes(t.key)) cb.current.select([t.key], "replace");
      return;
    }
    if (t.type === "empty" && !g.mods.shift && !g.mods.mod) cb.current.deselect();
  };

  const targetOf = (el: EventTarget | null): Target => {
    const node = el instanceof Element ? el : null;
    const handle = node?.closest<HTMLElement>("[data-handle]")?.dataset.handle;
    if (handle && (handle === "rotate" || CORNERS.includes(handle))) return { type: "handle", handle: handle as Handle };
    const key = node?.closest<HTMLElement>("[data-node-key]")?.dataset.nodeKey;
    return key ? { type: "node", key, locked: ctx.current.locked.has(key) } : { type: "empty" };
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (ctx.current.disabled) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Boutons posés sur la zone (zoom, toile vide) : ils gardent leur clic
    if (e.target instanceof Element && e.target.closest("[data-no-gesture]")) {
      suppressClick.current = false;
      return;
    }
    measure();
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    latest.current = { p, mods: modsOf(e) };
    e.currentTarget.setPointerCapture(e.pointerId);
    const g = gesture.current;

    // Deuxième doigt : pincement de la sélection (attrapée par le premier doigt) ou zoom de la vue
    if (pointers.current.size === 2 && e.pointerType !== "mouse") {
      const firstOnSelection = g && (g.kind === "pending" ? g.target.type !== "empty" : g.kind === "move" || g.kind === "resize" || g.kind === "rotate");
      const [a, b] = [...pointers.current.entries()];
      cancel();
      suppressClick.current = true;
      const c = ctx.current;
      const grabbed = firstOnSelection ? [...c.selection, ...(g?.kind === "pending" && g.target.type === "node" && !c.selection.includes(g.target.key) ? [g.target.key] : [])] : [];
      const selection = grabbed.filter((k) => !c.locked.has(k));
      if (selection.length > 0) {
        const w = work(selection);
        const nodes = w.keys.map((k) => boxesByKey(c.composition).get(k)!.node);
        gesture.current = {
          kind: "pinch-nodes",
          ids: [a[0], b[0]],
          startIso: [screenToCanvas(c.view, a[1]), screenToCanvas(c.view, b[1])],
          bounds: boundsFor(nodes, c.composition.format),
          ...w,
        };
      } else {
        surface.current?.setAttribute("data-moving", "");
        canvas.current?.setAttribute("data-moving", "");
        gesture.current = { kind: "pinch-view", ids: [a[0], b[0]], startScreen: [a[1], b[1]], view: c.view, next: c.view };
      }
      return;
    }
    if (g || pointers.current.size > 1) return;

    suppressClick.current = false;
    const target = targetOf(e.target);
    const mods = modsOf(e);
    const c = ctx.current;
    // À la souris, attraper un nœud non sélectionné le sélectionne aussitôt (on le glisse d'un seul geste) ; au doigt,
    // la sélection attend le glissé ou l'appui (l'appui long l'ajoute à la sélection en cours) ; un nœud verrouillé ne
    // se sélectionne qu'à l'appui (le glisser déplace la vue)
    if (e.pointerType === "mouse" && target.type === "node" && !target.locked && !mods.shift && !mods.mod && !c.selection.includes(target.key))
      cb.current.select([target.key], "replace");
    const pending: Extract<Gesture, { kind: "pending" }> = { kind: "pending", id: e.pointerId, start: p, target, pointerType: e.pointerType, mods, longPressed: false, timer: 0 };
    // Appui long au doigt sur une carte : elle rejoint (ou quitte) la sélection
    if (e.pointerType === "touch" && target.type === "node") {
      pending.timer = window.setTimeout(() => {
        if (gesture.current !== pending) return;
        pending.longPressed = true;
        suppressClick.current = true;
        cb.current.select([target.key], "toggle");
        navigator.vibrate?.(8);
      }, LONG_PRESS_MS);
    }
    gesture.current = pending;
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    if ("id" in g && g.id !== e.pointerId) return;
    latest.current = { p, mods: modsOf(e) };
    if (g.kind === "pending") {
      if (!isDrag(p.x - g.start.x, p.y - g.start.y)) return;
      begin(g);
    }
    schedule();
  };

  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.delete(e.pointerId);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    const involved = "ids" in g ? g.ids.includes(e.pointerId) : g.id === e.pointerId;
    if (!involved) return;
    if (e.type !== "pointerup") {
      cancel();
      return;
    }
    latest.current = { p, mods: modsOf(e) };
    if (g.kind === "pending") {
      gesture.current = null;
      tap(g);
      return;
    }
    finish();
  };

  // Molette : Ctrl (ou le pincement d'un pavé tactile) zoome sous le pointeur, sinon déplace la vue. Écouteur actif
  // pour empêcher le défilement et le zoom de la page.
  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = ctx.current;
      if (c.disabled || gesture.current) return;
      measure();
      const at = local(e);
      const format = c.composition.format;
      const next =
        e.ctrlKey || e.metaKey ? zoomAt(c.view, wheelZoomFactor(e.deltaY, e.deltaMode), at, c.viewport, format, c.margin) : panBy(c.view, -e.deltaX, -e.deltaY, c.viewport, format, c.margin);
      cb.current.setView(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lit l'état par ses références
  }, [surface]);

  // Démontage en plein geste : rien ne reste accroché
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      const g = gesture.current;
      if (g?.kind === "pending") window.clearTimeout(g.timer);
    },
    [],
  );

  return {
    /** Un geste est-il en cours (les raccourcis clavier attendent la fin) ? */
    busy: () => gesture.current !== null && gesture.current.kind !== "pending",
    cancel,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onLostPointerCapture: onPointerEnd,
      // Un glissé ne doit pas valoir un clic sur ce qu'il recouvre ; ni lancer le glisser-déposer natif des images
      onClickCapture: (e: MouseEvent<HTMLDivElement>) => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      },
      onDragStart: (e: DragEvent<HTMLDivElement>) => e.preventDefault(),
    },
  };
}
