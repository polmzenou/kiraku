// Vitrine libre : rangements automatiques (grille, collage, éventail, pyramide, spirale) pour n cartes, dans un
// format donné. Déterministes (le collage tire ses écarts d'une graine). Chaque rangement rend une place par
// carte, dans l'ordre d'importance (0 = la carte mise en avant), et un plan relatif (`layer`, plus grand = devant).
// Les places sont en pb, entières, dans la toile, et les largeurs restent dans les bornes du format. Les montures
// comptent : chaque carte est rangée avec la sienne (mounted.ts), si bien qu'aucune n'est coupée par la toile et que
// les montures d'une grille ou d'une pyramide ne se chevauchent pas.
import { mixSeed, seededFloat } from "@/lib/rng";
import { canvasIso, CARD_RATIO, maxCardWidth, minCardWidth, type FreeFormat } from "./formats";
import { boundsOfAll, clamp, normalizeAngle, rectSize, rotate, type Box } from "./geometry";
import { placementOf, type Placement } from "./model";
import { cardInMounted, maxMargins, mountedBox, mountedSize, mountMargins, NO_MARGINS, type Margins } from "./mounted";
import type { MountId } from "./ornaments";

export const ARRANGEMENTS = ["grid", "collage", "fan", "pyramid", "spiral"] as const;
export type ArrangementId = (typeof ARRANGEMENTS)[number];

export type Slot = Placement & { layer: number };

/** Monture de chaque carte (la même pour toutes, ou une par carte dans l'ordre d'importance). */
export type MountChoice = MountId | readonly MountId[];

/** Marge autour d'un rangement, en pb de la largeur de la toile. */
export const ARRANGE_MARGIN = 400;
/** Écart entre deux cartes voisines, en fraction de leur largeur (vertical : 1,4 fois plus, comme les grilles). */
const GAP = 0.06;

/** Marges des montures de n cartes. */
export function marginsOf(n: number, mounts?: MountChoice): Margins[] {
  return Array.from({ length: n }, (_, i) => mountMargins(typeof mounts === "string" ? mounts : mounts?.[i]));
}

/**
 * Boîtes (unités quelconques, isotropes) mises à l'échelle pour tenir dans la toile avec sa marge, centrées : la
 * plus grande carte ne dépasse pas la largeur maximale du format, les plus petites sont ramenées à sa largeur
 * minimale. Les boîtes sont des cartes (hauteur = 1,4 largeur) ; `margins` : leurs montures, qui tiennent aussi
 * dans la toile.
 */
export function fitToCanvas(
  boxes: readonly Box[],
  format: FreeFormat,
  layers?: readonly number[],
  margin = ARRANGE_MARGIN,
  margins?: readonly Margins[],
): Slot[] {
  if (boxes.length === 0) return [];
  const { w: W, h: H } = canvasIso(format);
  const outer = boxes.map((b, i) => mountedBox(b, margins?.[i] ?? NO_MARGINS));
  const size = rectSize(boundsOfAll(outer)!);
  const widest = Math.max(...boxes.map((b) => b.w));
  const s = Math.min((W - 2 * margin) / size.w, (H - 2 * margin) / size.h, maxCardWidth(format) / widest);
  const minW = minCardWidth(format);
  const maxW = maxCardWidth(format);
  return boxes.map((b, i) => {
    const box = { ...b, cx: W / 2 + (b.cx - size.cx) * s, cy: H / 2 + (b.cy - size.cy) * s, w: b.w * s, h: b.h * s };
    const p = placementOf(box, format);
    return {
      x: Math.round(clamp(p.x, 0, 10_000)),
      y: Math.round(clamp(p.y, 0, 10_000)),
      w: Math.round(clamp(p.w, minW, maxW)),
      rot: normalizeAngle(Math.round(p.rot)),
      layer: layers?.[i] ?? 0,
    };
  });
}

const card = (cx: number, cy: number, w: number, rot = 0): Box => ({ cx, cy, w, h: w * CARD_RATIO, rot });

/** Colonnes d'une grille de n cartes (montures `margins` comprises) qui donnent les plus grandes cartes dans la toile. */
export function bestGridColumns(n: number, format: FreeFormat, margin = ARRANGE_MARGIN, margins: Margins = NO_MARGINS): number {
  const { w: W, h: H } = canvasIso(format);
  const cell = mountedSize(margins);
  let best = 1;
  let bestW = -Infinity;
  for (let cols = 1; cols <= Math.max(1, n); cols++) {
    const rows = Math.ceil(n / cols);
    const w = Math.min((W - 2 * margin) / (cols * cell.w + (cols - 1) * GAP), (H - 2 * margin) / (rows * cell.h + (rows - 1) * CARD_RATIO * GAP));
    if (w > bestW + 1e-6) {
      bestW = w;
      best = cols;
    }
  }
  return best;
}

/**
 * Rangées de cases de même taille (la carte montée la plus grande), chaque rangée centrée : centre de la case de
 * chaque carte, dans l'ordre. `rows` : nombre de cartes de chaque rangée.
 */
function cellCenters(rows: readonly number[], w: number, cell: { w: number; h: number }, centered: "full" | "zero"): { x: number; y: number }[] {
  const g = w * GAP;
  const widest = Math.max(...rows);
  const fullW = widest * cell.w + (widest - 1) * g;
  const out: { x: number; y: number }[] = [];
  rows.forEach((inRow, r) => {
    const rowW = inRow * cell.w + (inRow - 1) * g;
    const left = centered === "full" ? (fullW - rowW) / 2 : -rowW / 2;
    for (let c = 0; c < inRow; c++) out.push({ x: left + c * (cell.w + g) + cell.w / 2, y: r * (cell.h + CARD_RATIO * g) + cell.h / 2 });
  });
  return out;
}

/** Grille rangée : cartes de même taille en lignes, la dernière centrée, dans l'ordre de lecture. */
export function arrangeGrid(n: number, format: FreeFormat, mounts?: MountChoice): Slot[] {
  if (n <= 0) return [];
  const ms = marginsOf(n, mounts);
  const outer = maxMargins(ms);
  const cols = bestGridColumns(n, format, ARRANGE_MARGIN, outer);
  const w = 1000;
  const size = mountedSize(outer);
  const rows = Array.from({ length: Math.ceil(n / cols) }, (_, r) => Math.min(cols, n - r * cols));
  const cell = { w: w * size.w, h: w * size.h };
  const boxes = cellCenters(rows, w, cell, "full").map((c, i) => cardInMounted(c, w, ms[i]));
  return fitToCanvas(boxes, format, undefined, ARRANGE_MARGIN, ms);
}

/** Rangées d'une pyramide de n cartes qui commence à `top` cartes : top, top + 1… (la dernière peut être incomplète). */
function pyramidRows(n: number, top: number): number[] {
  const rows: number[] = [];
  for (let left = n, size = top; left > 0; size++) {
    rows.push(Math.min(size, left));
    left -= size;
  }
  return rows;
}

/**
 * Pyramide : 1 carte, puis 2, 3… centrées, la dernière rangée centrée elle aussi. Quand les rangées seraient trop
 * nombreuses pour la toile (paysage), la pyramide commence plus large (2, 3…, puis 3, 4…) : ses cartes restent plus
 * grandes que la largeur minimale et ne se recouvrent jamais.
 */
export function arrangePyramid(n: number, format: FreeFormat, mounts?: MountChoice): Slot[] {
  if (n <= 0) return [];
  const { w: W, h: H } = canvasIso(format);
  const ms = marginsOf(n, mounts);
  const size = mountedSize(maxMargins(ms));
  // La pointe la plus fine dont les cartes restent nettement au-dessus de la largeur minimale, sinon la plus grande
  const comfortable = minCardWidth(format) * 1.15;
  let rowsOf: number[] | null = null;
  let best: { w: number; rows: number[] } | null = null;
  for (let top = 1; top <= n && !rowsOf; top++) {
    const rows = pyramidRows(n, top);
    const widest = Math.max(...rows);
    const fit = Math.min(
      (W - 2 * ARRANGE_MARGIN) / (widest * size.w + (widest - 1) * GAP),
      (H - 2 * ARRANGE_MARGIN) / (rows.length * size.h + (rows.length - 1) * CARD_RATIO * GAP),
    );
    if (fit >= comfortable) rowsOf = rows;
    else if (!best || fit > best.w + 1e-6) best = { w: fit, rows };
  }
  rowsOf ??= best!.rows;
  const w = 1000;
  const cell = { w: w * size.w, h: w * size.h };
  const boxes = cellCenters(rowsOf, w, cell, "zero").map((c, i) => cardInMounted(c, w, ms[i]));
  return fitToCanvas(boxes, format, undefined, ARRANGE_MARGIN, ms);
}

/**
 * Éventail : les cartes tournent autour d'un même pivot sous leur pied, la carte mise en avant au centre et devant,
 * les suivantes de part et d'autre, de plus en plus loin et en retrait.
 */
export function arrangeFan(n: number, format: FreeFormat, mounts?: MountChoice): Slot[] {
  if (n <= 0) return [];
  const w = 1000;
  const h = w * CARD_RATIO;
  const step = n <= 1 ? 0 : Math.min(14, 120 / (n - 1));
  const radius = h * 2.2;
  // Places de gauche à droite, puis rangées du centre vers les bords (à égalité : la gauche d'abord)
  const angles = Array.from({ length: n }, (_, j) => (j - (n - 1) / 2) * step);
  const byCenter = angles.map((a, j) => ({ a, j })).sort((p, q) => Math.abs(p.a) - Math.abs(q.a) || p.j - q.j);
  const boxes: Box[] = [];
  const layers: number[] = [];
  byCenter.forEach(({ a }, i) => {
    const deg = Math.round(a);
    const c = rotate({ x: 0, y: -(radius + h / 2) }, deg);
    boxes.push(card(c.x, radius + h + c.y, w, deg));
    layers.push(n - i);
  });
  return fitToCanvas(boxes, format, layers, ARRANGE_MARGIN, marginsOf(n, mounts));
}

/** Collage : la grille dérangée, écarts et inclinaisons tirés de la graine, la carte mise en avant plus grande. */
export function arrangeCollage(n: number, format: FreeFormat, seed = 1, mounts?: MountChoice): Slot[] {
  if (n <= 0) return [];
  const rand = seededFloat(mixSeed(seed >>> 0, n));
  const ms = marginsOf(n, mounts);
  const size = mountedSize(maxMargins(ms));
  const cols = bestGridColumns(n, format, ARRANGE_MARGIN, maxMargins(ms));
  const w = 1000;
  const g = w * GAP;
  const cell = { w: w * size.w, h: w * size.h };
  const boxes: Box[] = [];
  const layers: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const jx = (rand() * 2 - 1) * 0.16 * w;
    const jy = (rand() * 2 - 1) * 0.12 * w * CARD_RATIO;
    const tilt = Math.round((rand() * 2 - 1) * 8);
    const scale = i === 0 ? 1.25 : 0.9 + rand() * 0.2;
    const center = { x: c * (cell.w + g) + cell.w / 2 + jx, y: r * (cell.h + CARD_RATIO * g) + cell.h / 2 + jy };
    boxes.push(cardInMounted(center, w * scale, ms[i], tilt));
    layers.push(i === 0 ? n + 1 : Math.floor(rand() * n));
  }
  return fitToCanvas(boxes, format, layers, ARRANGE_MARGIN, ms);
}

/** Spirale : la carte mise en avant au centre, les suivantes sur une spirale d'angle d'or, de plus en plus petites. */
export function arrangeSpiral(n: number, format: FreeFormat, mounts?: MountChoice): Slot[] {
  if (n <= 0) return [];
  const w0 = 1000;
  const golden = 137.50776;
  const boxes: Box[] = [];
  const layers: number[] = [];
  for (let i = 0; i < n; i++) {
    const w = w0 * (1 - (0.4 * i) / Math.max(1, n - 1));
    const r = i === 0 ? 0 : w0 * 0.78 * Math.sqrt(i);
    const angle = i * golden;
    const p = rotate({ x: 0, y: -r }, angle);
    const tilt = i === 0 ? 0 : Math.round(Math.sin((angle * Math.PI) / 180) * 9);
    boxes.push(card(p.x, p.y, w, tilt));
    layers.push(n - i);
  }
  return fitToCanvas(boxes, format, layers, ARRANGE_MARGIN, marginsOf(n, mounts));
}

/** Rangement par son identifiant ; `mounts` : monture de chaque carte (sa place tient compte de ses marges). */
export function arrange(id: ArrangementId, n: number, format: FreeFormat, seed = 1, mounts?: MountChoice): Slot[] {
  switch (id) {
    case "grid":
      return arrangeGrid(n, format, mounts);
    case "collage":
      return arrangeCollage(n, format, seed, mounts);
    case "fan":
      return arrangeFan(n, format, mounts);
    case "pyramid":
      return arrangePyramid(n, format, mounts);
    case "spiral":
      return arrangeSpiral(n, format, mounts);
  }
}
