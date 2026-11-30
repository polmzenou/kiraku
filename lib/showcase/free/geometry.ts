// Vitrine libre : géométrie pure en unités isotropes (même unité sur les deux axes, y vers le bas, rotations en
// degrés dans le sens horaire comme `rotate()` en CSS). Les conversions depuis et vers les points de base de la
// toile sont dans toIso / fromIso ; tout le reste vaut aussi bien en pixels d'écran.
import { BASIS, formatRatio, type FreeFormat } from "./formats";

export type Vec = { x: number; y: number };

/** Boîte pivotée : centre, largeur, hauteur, rotation (degrés) autour du centre. */
export type Box = { cx: number; cy: number; w: number; h: number; rot: number };

/** Boîte alignée sur les axes. */
export type Rect = { minX: number; minY: number; maxX: number; maxY: number };

export type Corner = "nw" | "ne" | "se" | "sw";

const RAD = Math.PI / 180;

/** Point de la toile (pb) en unités isotropes. */
export function toIso(format: FreeFormat, p: Vec): Vec {
  return { x: p.x, y: p.y / formatRatio(format) };
}

/** Point en unités isotropes vers les pb de la toile. */
export function fromIso(format: FreeFormat, p: Vec): Vec {
  return { x: p.x, y: p.y * formatRatio(format) };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Centre ramené dans la toile (0 à 10 000 sur chaque axe). */
export function clampCenter(p: Vec): Vec {
  return { x: clamp(p.x, 0, BASIS), y: clamp(p.y, 0, BASIS) };
}

/** Angle ramené dans ]-180, 180]. */
export function normalizeAngle(deg: number): number {
  const a = ((((deg + 180) % 360) + 360) % 360) - 180;
  return a === -180 ? 180 : a || 0;
}

/** Rotation d'un vecteur (sens horaire, y vers le bas). */
export function rotate(v: Vec, deg: number): Vec {
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/** Coins de la boîte : haut-gauche, haut-droit, bas-droit, bas-gauche (dans son repère avant rotation). */
export function corners(box: Box): [Vec, Vec, Vec, Vec] {
  const hw = box.w / 2;
  const hh = box.h / 2;
  const at = (x: number, y: number) => {
    const r = rotate({ x, y }, box.rot);
    return { x: box.cx + r.x, y: box.cy + r.y };
  };
  return [at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)];
}

export function cornerOf(box: Box, corner: Corner): Vec {
  return corners(box)[CORNER_INDEX[corner]];
}

const CORNER_INDEX: Record<Corner, number> = { nw: 0, ne: 1, se: 2, sw: 3 };
const CORNER_SIGN: Record<Corner, Vec> = { nw: { x: -1, y: -1 }, ne: { x: 1, y: -1 }, se: { x: 1, y: 1 }, sw: { x: -1, y: 1 } };

/** Boîte englobante alignée sur les axes. */
export function boundsOf(box: Box): Rect {
  const pts = corners(box);
  return {
    minX: Math.min(...pts.map((p) => p.x)),
    minY: Math.min(...pts.map((p) => p.y)),
    maxX: Math.max(...pts.map((p) => p.x)),
    maxY: Math.max(...pts.map((p) => p.y)),
  };
}

/** Boîte englobante de plusieurs boîtes ; null sans boîte. */
export function boundsOfAll(boxes: readonly Box[]): Rect | null {
  if (boxes.length === 0) return null;
  return unionRects(boxes.map(boundsOf));
}

export function unionRects(rects: readonly Rect[]): Rect {
  return {
    minX: Math.min(...rects.map((r) => r.minX)),
    minY: Math.min(...rects.map((r) => r.minY)),
    maxX: Math.max(...rects.map((r) => r.maxX)),
    maxY: Math.max(...rects.map((r) => r.maxY)),
  };
}

export function rectSize(r: Rect): { w: number; h: number; cx: number; cy: number } {
  return { w: r.maxX - r.minX, h: r.maxY - r.minY, cx: (r.minX + r.maxX) / 2, cy: (r.minY + r.maxY) / 2 };
}

/** Le point est-il dans la boîte pivotée (bords compris) ? */
export function pointInBox(p: Vec, box: Box): boolean {
  const local = rotate({ x: p.x - box.cx, y: p.y - box.cy }, -box.rot);
  const eps = 1e-9;
  return Math.abs(local.x) <= box.w / 2 + eps && Math.abs(local.y) <= box.h / 2 + eps;
}

function project(points: readonly Vec[], axis: Vec): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    const d = p.x * axis.x + p.y * axis.y;
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return [min, max];
}

/**
 * Deux boîtes pivotées se recouvrent-elles ? Théorème des axes séparateurs : il suffit d'un axe (normale d'un
 * côté de l'une ou de l'autre) sur lequel leurs projections ne se touchent pas. Se toucher bord à bord (à `eps`
 * près) ne compte pas comme recouvrement.
 */
export function boxesCollide(a: Box, b: Box, eps = 1e-6): boolean {
  const pa = corners(a);
  const pb = corners(b);
  for (const box of [a, b]) {
    for (const deg of [box.rot, box.rot + 90]) {
      const axis = { x: Math.cos(deg * RAD), y: Math.sin(deg * RAD) };
      const [minA, maxA] = project(pa, axis);
      const [minB, maxB] = project(pb, axis);
      if (maxA <= minB + eps || maxB <= minA + eps) return false;
    }
  }
  return true;
}

/** Aire d'un polygone convexe (formule du lacet). */
function polygonArea(pts: readonly Vec[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Polygone `subject` découpé par le polygone convexe `clip` (Sutherland-Hodgman). */
function clipPolygon(subject: readonly Vec[], clip: readonly Vec[]): Vec[] {
  // Sens du découpeur : l'intérieur est du même côté que son centre pour chaque arête
  let out = [...subject];
  const n = clip.length;
  const center = { x: clip.reduce((s, p) => s + p.x, 0) / n, y: clip.reduce((s, p) => s + p.y, 0) / n };
  for (let i = 0; i < n && out.length > 0; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % n];
    const side = (p: Vec) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const inside = Math.sign(side(center)) || 1;
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const cur = input[j];
      const prev = input[(j + input.length - 1) % input.length];
      const curIn = side(cur) * inside >= 0;
      const prevIn = side(prev) * inside >= 0;
      if (curIn !== prevIn) {
        const sp = side(prev);
        const sc = side(cur);
        const t = sp / (sp - sc);
        out.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
      }
      if (curIn) out.push(cur);
    }
  }
  return out;
}

/** Aire du recouvrement de deux boîtes pivotées (0 si elles ne se touchent pas). */
export function overlapArea(a: Box, b: Box): number {
  const ra = boundsOf(a);
  const rb = boundsOf(b);
  if (ra.maxX <= rb.minX || rb.maxX <= ra.minX || ra.maxY <= rb.minY || rb.maxY <= ra.minY) return 0;
  const poly = clipPolygon(corners(a), corners(b));
  return poly.length < 3 ? 0 : polygonArea(poly);
}

// --- Angles ---

/** Angles d'aimantation de la rotation. */
export const SNAP_ANGLES = [0, 15, -15, 45, -45, 90, -90, 180] as const;

/** Angle entier, aimanté à 0, ±15, ±45, ±90 ou 180 s'il en est à `tolerance` degrés au plus. */
export function snapAngle(deg: number, tolerance = 3): number {
  const a = normalizeAngle(deg);
  let best: number | null = null;
  for (const target of SNAP_ANGLES) {
    const d = Math.abs(normalizeAngle(a - target));
    if (d <= tolerance && (best === null || d < Math.abs(normalizeAngle(a - best)))) best = target;
  }
  return normalizeAngle(Math.round(best ?? a));
}

/** Angle (degrés) du vecteur centre → point, 0 vers le haut (poignée de rotation au-dessus de la carte). */
export function angleFromCenter(center: Vec, p: Vec): number {
  return normalizeAngle(Math.atan2(p.x - center.x, -(p.y - center.y)) / RAD);
}

// --- Redimensionnement ---

export type ResizeOptions = {
  /** Agrandit autour du centre au lieu d'ancrer le coin opposé (Alt). */
  fromCenter?: boolean;
  minW: number;
  maxW: number;
};

/**
 * Nouvelle boîte quand on tire le coin `corner` jusqu'au point `pointer` : rapport largeur/hauteur gardé, coin
 * opposé immobile (ou centre immobile avec `fromCenter`). Juste pour une boîte pivotée : le pointeur est ramené
 * dans le repère de la boîte et projeté sur sa diagonale. Largeur bornée ; jamais de retournement.
 */
export function resizeFromCorner(box: Box, corner: Corner, pointer: Vec, opts: ResizeOptions): Box {
  const k = box.h / box.w;
  const sign = CORNER_SIGN[corner];
  const local = rotate({ x: pointer.x - box.cx, y: pointer.y - box.cy }, -box.rot);
  // Diagonale unitaire en largeur : le coin s'écarte de (sign.x, sign.y·k) par unité de largeur
  const dir = { x: sign.x, y: sign.y * k };
  const norm = dir.x * dir.x + dir.y * dir.y;
  if (opts.fromCenter) {
    const w = clamp((2 * (local.x * dir.x + local.y * dir.y)) / norm, opts.minW, opts.maxW);
    return { ...box, w, h: w * k };
  }
  const anchor = { x: (-sign.x * box.w) / 2, y: (-sign.y * box.h) / 2 };
  const d = { x: local.x - anchor.x, y: local.y - anchor.y };
  const w = clamp((d.x * dir.x + d.y * dir.y) / norm, opts.minW, opts.maxW);
  const centerLocal = { x: anchor.x + (sign.x * w) / 2, y: anchor.y + (sign.y * w * k) / 2 };
  const c = rotate(centerLocal, box.rot);
  return { cx: box.cx + c.x, cy: box.cy + c.y, w, h: w * k, rot: box.rot };
}

// --- Deux doigts ---

/** Geste à deux pointeurs depuis leur position de départ : échelle, rotation (degrés), translation du milieu. */
export type Pinch = { scale: number; rotation: number; origin: Vec; translation: Vec };

export function pinchTransform(start: readonly [Vec, Vec], now: readonly [Vec, Vec]): Pinch {
  const vs = { x: start[1].x - start[0].x, y: start[1].y - start[0].y };
  const vn = { x: now[1].x - now[0].x, y: now[1].y - now[0].y };
  const ls = Math.hypot(vs.x, vs.y);
  const ln = Math.hypot(vn.x, vn.y);
  const scale = ls > 1e-9 && ln > 1e-9 ? ln / ls : 1;
  const rotation = ls > 1e-9 && ln > 1e-9 ? normalizeAngle((Math.atan2(vn.y, vn.x) - Math.atan2(vs.y, vs.x)) / RAD) : 0;
  const origin = { x: (start[0].x + start[1].x) / 2, y: (start[0].y + start[1].y) / 2 };
  const mid = { x: (now[0].x + now[1].x) / 2, y: (now[0].y + now[1].y) / 2 };
  return { scale, rotation, origin, translation: { x: mid.x - origin.x, y: mid.y - origin.y } };
}

/**
 * Boîte transformée par le geste : agrandie et tournée autour du milieu des doigts, qui la suit. Largeur bornée ;
 * le centre suit l'échelle réellement appliquée, pour que la carte ne glisse pas quand elle bute sur une borne.
 */
export function applyPinch(box: Box, pinch: Pinch, bounds?: { minW: number; maxW: number }): Box {
  const w = bounds ? clamp(box.w * pinch.scale, bounds.minW, bounds.maxW) : box.w * pinch.scale;
  const s = w / box.w;
  const rel = rotate({ x: (box.cx - pinch.origin.x) * s, y: (box.cy - pinch.origin.y) * s }, pinch.rotation);
  return {
    cx: pinch.origin.x + pinch.translation.x + rel.x,
    cy: pinch.origin.y + pinch.translation.y + rel.y,
    w,
    h: box.h * s,
    rot: normalizeAngle(box.rot + pinch.rotation),
  };
}
