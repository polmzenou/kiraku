// Vitrine libre, compositeur : calculs des gestes, sans DOM. Le moteur (components/showcase/composer/useCanvasGestures)
// lit les pointeurs, convertit l'écran en unités isotropes (viewport.ts) et demande ici où vont les nœuds : déplacement
// aimanté (snap.ts) et retenu dans la toile, coin tiré (rapport gardé, coin opposé immobile), rotation par la poignée,
// pincement à deux doigts, lasso. Plus les seuils des gestes, la disposition des poignées et les raccourcis clavier.
import { BASIS, canvasIso, formatRatio, type FreeFormat } from "./formats";
import {
  angleFromCenter,
  applyPinch,
  boundsOf,
  normalizeAngle,
  pinchTransform,
  resizeFromCorner,
  snapAngle,
  unionRects,
  type Box,
  type Corner,
  type Rect,
  type Vec,
} from "./geometry";
import { nodeBox, nodeKey, widthBounds, type Composition, type FreeNode } from "./model";
import type { NodeGeometry } from "./editor";
import { outerBox } from "./mounted";
import { snapMove, snapWidth, type Guide } from "./snap";

/** Au-delà de ce déplacement (px d'écran), un appui devient un glissé (comme le ruban de l'accueil). */
export const DRAG_SLOP = 6;
/** Appui long (téléphone) : ajoute la carte à la sélection. */
export const LONG_PRESS_MS = 500;
/** Zone tactile d'une poignée (px), et taille de son point visible. */
export const HANDLE_ZONE = 44;
export const HANDLE_DOT = 10;
/** Distance (px) entre le haut de la carte et la poignée de rotation. */
export const ROTATE_GAP = 26;
/** Pas des flèches du clavier (pb) : 0,5 %, 5 % avec Maj. */
export const NUDGE_STEP = 50;
export const NUDGE_STEP_LARGE = 500;
/** Facteur de taille des touches + et −. */
export const SCALE_STEP = 1.05;
/** Rotation des touches [ et ] (Maj : un degré). */
export const ROTATE_STEP = 15;
export const ROTATE_STEP_FINE = 1;

export type Handle = Corner | "rotate";

/** Un appui est-il devenu un glissé ? */
export function isDrag(dx: number, dy: number, slop = DRAG_SLOP): boolean {
  return Math.hypot(dx, dy) > slop;
}

/**
 * Poignées d'une boîte qui fait `w` × `h` px à l'écran : décalage (px) des zones de coin vers l'extérieur, le long de
 * chaque axe, pour qu'une petite carte garde au moins la moitié de sa surface à attraper (pour la déplacer) ; et
 * distance de la poignée de rotation au-dessus de son bord haut.
 */
export function handleLayout(w: number, h: number): { offset: number; rotate: number } {
  const half = HANDLE_ZONE / 2;
  const offset = Math.min(half, Math.max(0, half - Math.min(w, h) / 4));
  return { offset, rotate: ROTATE_GAP + offset };
}

/** Géométrie (pb) d'un nœud depuis sa boîte isotrope : centre ramené dans la toile, valeurs entières. */
export function geometryOf(key: string, box: Box, format: FreeFormat): NodeGeometry {
  const ratio = formatRatio(format);
  return {
    key,
    x: Math.round(Math.min(BASIS, Math.max(0, box.cx))),
    y: Math.round(Math.min(BASIS, Math.max(0, box.cy * ratio))),
    w: Math.round(box.w),
    rot: normalizeAngle(Math.round(box.rot)),
  };
}

/** Nœuds de la composition par clé, avec leur boîte isotrope. */
export function boxesByKey(comp: Composition): Map<string, { node: FreeNode; box: Box }> {
  return new Map(comp.nodes.map((node, i) => [nodeKey(node, i), { node, box: nodeBox(node, comp.format) }]));
}

export type SnapOptions = {
  /** Aimantation aux autres nœuds, aux axes de la toile et aux écarts égaux. */
  magnet: boolean;
  /** Grille de 5 % (seulement avec l'aimantation). */
  grid: boolean;
  /** Pixels d'écran par unité isotrope (zoom de la vue). */
  pxPerUnit: number;
};

/**
 * Déplacement d'une sélection (boîtes de départ `moving`) de `delta` (unités isotropes) : aimanté aux autres nœuds
 * (`others`, leurs boîtes englobantes) et à la toile, puis retenu pour que chaque centre reste dans la toile.
 * `axisLock` (Maj) : seulement le long de l'axe dominant.
 */
export function moveSelection(
  moving: readonly Box[],
  others: readonly Rect[],
  delta: Vec,
  format: FreeFormat,
  snap: SnapOptions,
  axisLock = false,
): { dx: number; dy: number; guides: Guide[] } {
  if (moving.length === 0) return { dx: 0, dy: 0, guides: [] };
  let { x: dx, y: dy } = delta;
  // Axe bloqué (Maj) : seul l'axe dominant bouge, et seul lui s'aimante
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const useX = !axisLock || horizontal;
  const useY = !axisLock || !horizontal;
  if (!useX) dx = 0;
  if (!useY) dy = 0;
  const canvas = canvasIso(format);
  let guides: Guide[] = [];
  if (snap.magnet) {
    const start = unionRects(moving.map(boundsOf));
    const raw = { minX: start.minX + dx, maxX: start.maxX + dx, minY: start.minY + dy, maxY: start.maxY + dy };
    const s = snapMove({ moving: raw, others, canvas, pxPerUnit: snap.pxPerUnit, grid: snap.grid });
    if (useX) dx += s.dx;
    if (useY) dy += s.dy;
    guides = s.guides.filter((g) => (g.axis === "x" ? useX : useY));
  }
  // Les centres restent dans la toile
  const minCx = Math.min(...moving.map((b) => b.cx));
  const maxCx = Math.max(...moving.map((b) => b.cx));
  const minCy = Math.min(...moving.map((b) => b.cy));
  const maxCy = Math.max(...moving.map((b) => b.cy));
  const cdx = Math.min(canvas.w - maxCx, Math.max(-minCx, dx));
  const cdy = Math.min(canvas.h - maxCy, Math.max(-minCy, dy));
  return { dx: cdx, dy: cdy, guides: cdx === dx && cdy === dy ? guides : [] };
}

/**
 * Coin tiré jusqu'au point `pointer` (unités isotropes) : rapport gardé, coin opposé immobile (ou centre, avec Alt),
 * largeur bornée et aimantée à celle d'un autre nœud ; centre gardé dans la toile.
 */
export function resizeNode(
  box: Box,
  corner: Corner,
  pointer: Vec,
  bounds: { minW: number; maxW: number },
  opts: { fromCenter?: boolean; otherWidths?: readonly number[]; snap?: SnapOptions; format: FreeFormat },
): { box: Box; matched: number | null } {
  let next = resizeFromCorner(box, corner, pointer, { ...bounds, fromCenter: opts.fromCenter });
  let matched: number | null = null;
  if (opts.snap?.magnet && opts.otherWidths && opts.otherWidths.length > 0) {
    const s = snapWidth(next.w, opts.otherWidths.filter((w) => w >= bounds.minW && w <= bounds.maxW), opts.snap.pxPerUnit);
    if (s.matched !== null) {
      matched = s.matched;
      next = resizeFromCorner(box, corner, pointer, { minW: s.matched, maxW: s.matched, fromCenter: opts.fromCenter });
    }
  }
  const canvas = canvasIso(opts.format);
  return { box: { ...next, cx: Math.min(canvas.w, Math.max(0, next.cx)), cy: Math.min(canvas.h, Math.max(0, next.cy)) }, matched };
}

/**
 * Rotation par la poignée : l'angle tourné par le pointeur autour du centre depuis le début du geste, ajouté à la
 * rotation de départ. Aimanté à 0, ±15, ±45, ±90, 180 ; Maj : par pas de 15°. Entier, dans ]-180, 180].
 */
export function rotateNode(startRot: number, center: Vec, from: Vec, to: Vec, opts: { magnet: boolean; step15?: boolean }): number {
  const raw = startRot + normalizeAngle(angleFromCenter(center, to) - angleFromCenter(center, from));
  if (opts.step15) return normalizeAngle(Math.round(raw / 15) * 15);
  return opts.magnet ? snapAngle(raw) : normalizeAngle(Math.round(raw));
}

/**
 * Pincement à deux doigts sur la sélection : chaque boîte agrandie et tournée autour du milieu des doigts, qui la
 * suit (points en unités isotropes). Largeurs bornées par nœud ; centres gardés dans la toile.
 */
export function pinchNodes(
  boxes: readonly Box[],
  bounds: readonly { minW: number; maxW: number }[],
  start: readonly [Vec, Vec],
  now: readonly [Vec, Vec],
  format: FreeFormat,
): Box[] {
  const pinch = pinchTransform(start, now);
  const canvas = canvasIso(format);
  return boxes.map((b, i) => {
    const next = applyPinch(b, pinch, bounds[i]);
    return { ...next, cx: Math.min(canvas.w, Math.max(0, next.cx)), cy: Math.min(canvas.h, Math.max(0, next.cy)) };
  });
}

/** Rectangle (unités isotropes) de deux coins quelconques. */
export function rectOf(a: Vec, b: Vec): Rect {
  return { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
}

/** Lasso : clés des nœuds que le rectangle touche (carte et monture comprises), dans l'ordre des plans. */
export function lassoKeys(comp: Composition, rect: Rect, filter: (node: FreeNode) => boolean = () => true): string[] {
  return comp.nodes.flatMap((node, i) => {
    if (!filter(node)) return [];
    const r = boundsOf(outerBox(node, comp.format));
    const touches = r.maxX >= rect.minX && r.minX <= rect.maxX && r.maxY >= rect.minY && r.minY <= rect.maxY;
    return touches ? [nodeKey(node, i)] : [];
  });
}

/** Largeurs des autres nœuds du même genre (aimant de taille), sans doublon. */
export function otherWidths(comp: Composition, exclude: ReadonlySet<string>, kind: FreeNode["kind"]): number[] {
  return [...new Set(comp.nodes.flatMap((n, i) => (n.kind === kind && !exclude.has(nodeKey(n, i)) ? [n.w] : [])))];
}

/** Boîtes englobantes des nœuds non sélectionnés (aimant du déplacement). */
export function otherRects(comp: Composition, exclude: ReadonlySet<string>): Rect[] {
  return comp.nodes.flatMap((n, i) => (exclude.has(nodeKey(n, i)) ? [] : [boundsOf(nodeBox(n, comp.format))]));
}

/** Bornes de largeur de chaque nœud. */
export function boundsFor(nodes: readonly FreeNode[], format: FreeFormat): { minW: number; maxW: number }[] {
  return nodes.map((n) => widthBounds(n, format));
}

// --- Clavier ---

export type KeyLike = { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean };

export type KeyCommand =
  | { type: "nudge"; dx: number; dy: number }
  | { type: "scale"; factor: number }
  | { type: "rotate"; delta: number }
  | { type: "reorder"; to: "forward" | "backward" | "front" | "back" }
  | { type: "remove" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "save" }
  | { type: "selectAll" }
  | { type: "escape" };

/**
 * Raccourcis du compositeur : flèches 0,5 % (Maj : 5 %), + et − la taille, [ et ] la rotation de 15° (Maj : 1°),
 * Page précédente / suivante un plan (Maj : tout devant, tout derrière), Suppr ou Retour arrière retire, Ctrl/Cmd + Z
 * annule, Ctrl/Cmd + Maj + Z ou Ctrl + Y rétablit, Ctrl/Cmd + S enregistre, Ctrl/Cmd + A sélectionne tout, Échap.
 */
export function keyCommand(e: KeyLike): KeyCommand | null {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key;
  if (mod) {
    const k = key.toLowerCase();
    if (k === "z") return e.shiftKey ? { type: "redo" } : { type: "undo" };
    if (k === "y" && !e.shiftKey) return { type: "redo" };
    if (k === "s") return { type: "save" };
    if (k === "a") return { type: "selectAll" };
    return null;
  }
  if (e.altKey) return null;
  const step = e.shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP;
  switch (key) {
    case "ArrowLeft":
      return { type: "nudge", dx: -step, dy: 0 };
    case "ArrowRight":
      return { type: "nudge", dx: step, dy: 0 };
    case "ArrowUp":
      return { type: "nudge", dx: 0, dy: -step };
    case "ArrowDown":
      return { type: "nudge", dx: 0, dy: step };
    case "+":
    case "=":
      return { type: "scale", factor: SCALE_STEP };
    case "-":
    case "_":
      return { type: "scale", factor: 1 / SCALE_STEP };
    case "[":
    case "{":
      return { type: "rotate", delta: -(e.shiftKey ? ROTATE_STEP_FINE : ROTATE_STEP) };
    case "]":
    case "}":
      return { type: "rotate", delta: e.shiftKey ? ROTATE_STEP_FINE : ROTATE_STEP };
    case "PageUp":
      return { type: "reorder", to: e.shiftKey ? "front" : "forward" };
    case "PageDown":
      return { type: "reorder", to: e.shiftKey ? "back" : "backward" };
    case "Delete":
    case "Backspace":
      return { type: "remove" };
    case "Escape":
      return { type: "escape" };
  }
  return null;
}
