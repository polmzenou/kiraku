// Vitrine libre : place des cartes ajoutées sans geste du joueur (ajout depuis la collection, cartes en trop d'un
// modèle). Déterministe : mêmes entrées et même graine, mêmes places. Chaque carte va sur la case d'une grille de
// candidats qui recouvre le moins les autres (les ornements comptent pour moitié), dans l'ordre de lecture à
// recouvrement égal ; si toutes se recouvrent, la carte rétrécit (×0,85) jusqu'à la largeur minimale, puis se pose
// en pile légère, inclinée de ±4°, là où elle gêne le moins. Les montures comptent (mounted.ts) : la carte et la
// sienne tiennent dans la toile, et l'on évite les montures des autres cartes, pas seulement les cartes.
import { seededFloat, mixSeed } from "@/lib/rng";
import { canvasIso, defaultCardWidth, minCardWidth, type FreeFormat } from "./formats";
import { overlapArea, type Box } from "./geometry";
import { placementOf, settle, type Composition, type FreeCardNode, type FreeNode, type Placement } from "./model";
import { cardInMounted, mountedBox, mountedSize, mountMargins, outerBox, type Margins } from "./mounted";
import type { MountId } from "./ornaments";

/** Marge de la grille de candidats, en pb de la largeur. */
const MARGIN = 300;
const SHRINK = 0.85;
const PILE_TILT = 4;
/** Recouvrement négligeable (fraction de l'aire de la carte montée). */
const FREE_ENOUGH = 1e-4;

type Weighted = { box: Box; weight: number };

/** Monture des cartes placées : la même pour toutes, ou selon leur rang parmi les ajoutées. */
export type MountFor = MountId | ((index: number) => MountId);

/**
 * Centres candidats (unités isotropes) de la boîte montée d'une carte de largeur `w`, dans l'ordre de lecture : une
 * grille régulière de cases montées, puis la même décalée d'une demi-case, chaque case entière dans la toile.
 */
function candidates(w: number, format: FreeFormat, m: Margins): { x: number; y: number }[] {
  const { w: W, h: H } = canvasIso(format);
  const size = mountedSize(m);
  const cw = w * size.w;
  const ch = w * size.h;
  const gap = Math.max(120, w * 0.06);
  const lattice = (stepX: number, stepY: number, offset: number) => {
    const out: { x: number; y: number }[] = [];
    const cols = Math.max(1, Math.floor((W - 2 * MARGIN + gap) / stepX));
    const rows = Math.max(1, Math.floor((H - 2 * MARGIN + gap * 1.4) / stepY));
    const x0 = (W - (cols * stepX - gap)) / 2 + cw / 2;
    const y0 = (H - (rows * stepY - gap * 1.4)) / 2 + ch / 2;
    for (let r = 0; r < rows + offset; r++) {
      for (let c = 0; c < cols + offset; c++) {
        const x = x0 + (c - offset / 2) * stepX;
        const y = y0 + (r - offset / 2) * stepY;
        if (x - cw / 2 >= -1e-6 && x + cw / 2 <= W + 1e-6 && y - ch / 2 >= -1e-6 && y + ch / 2 <= H + 1e-6) out.push({ x, y });
      }
    }
    return out;
  };
  const stepX = cw + gap;
  const stepY = ch + gap * 1.4;
  const list = [...lattice(stepX, stepY, 0), ...lattice(stepX, stepY, 1)];
  return list.length > 0 ? list : [{ x: W / 2, y: H / 2 }];
}

/** Part de la boîte montée `box` recouverte par les autres (pondérées). */
function overlapOf(box: Box, others: readonly Weighted[]): number {
  const area = box.w * box.h;
  let total = 0;
  for (const o of others) total += o.weight * overlapArea(box, o.box);
  return total / area;
}

/** Meilleure place : la carte (boîte isotrope) et le recouvrement de sa boîte montée. */
function bestSpot(w: number, format: FreeFormat, m: Margins, others: readonly Weighted[]): { card: Box; overlap: number } {
  let best: { card: Box; overlap: number } | null = null;
  for (const c of candidates(w, format, m)) {
    const card = cardInMounted(c, w, m);
    const overlap = overlapOf(mountedBox(card, m), others);
    if (!best || overlap < best.overlap - 1e-9) best = { card, overlap };
    if (best.overlap <= 0) break;
  }
  return best!;
}

/**
 * Places de `count` nouvelles cartes parmi les nœuds `existing` (placements en pb, entiers, dans l'ordre d'ajout ;
 * chaque carte placée compte pour les suivantes). `maxW` : largeur de départ au plus (cartes en trop d'un modèle,
 * jamais plus grandes que les siennes) ; `mount` : monture des nouvelles cartes (ombre par défaut), dont les marges
 * tiennent dans la toile.
 */
export function placeNewCards(
  existing: readonly FreeNode[],
  count: number,
  format: FreeFormat,
  seed = 0,
  opts: { maxW?: number; mount?: MountFor } = {},
): Placement[] {
  const others: Weighted[] = existing.map((n) => ({ box: outerBox(n, format), weight: n.kind === "card" ? 1 : 0.5 }));
  const rand = seededFloat(mixSeed(seed >>> 0, count));
  const minW = minCardWidth(format);
  const startW = Math.max(minW, Math.min(defaultCardWidth(format), opts.maxW ?? Infinity));
  const out: Placement[] = [];
  for (let k = 0; k < count; k++) {
    const m = mountMargins(typeof opts.mount === "function" ? opts.mount(k) : opts.mount);
    let w = startW;
    let spot = bestSpot(w, format, m, others);
    while (spot.overlap > FREE_ENOUGH && w * SHRINK >= minW) {
      w *= SHRINK;
      spot = bestSpot(w, format, m, others);
    }
    if (spot.overlap > FREE_ENOUGH) {
      // Pile légère : taille moyenne, là où elle gêne le moins, inclinée de ±4° (jamais tout à fait droite)
      const pileW = Math.max(minW, startW * SHRINK * SHRINK);
      const pile = bestSpot(pileW, format, m, others);
      const tilt = Math.round((rand() * 2 - 1) * PILE_TILT) || (rand() < 0.5 ? -2 : 2);
      spot = { card: { ...pile.card, rot: tilt }, overlap: pile.overlap };
    }
    others.push({ box: mountedBox(spot.card, m), weight: 1 });
    const p = placementOf(spot.card, format);
    out.push({ x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.w), rot: p.rot });
  }
  return out;
}

/** Décalage (pb) entre deux cartes déposées ensemble au même point. */
const DROP_STEP = 250;

/**
 * Cartes déposées au point `at` (pb, centre de la première), au-dessus des autres, à la largeur par défaut du format ;
 * les suivantes en léger escalier. Une carte déjà posée n'est pas doublée.
 */
export function appendCardsAt(comp: Composition, cardIds: readonly string[], mount: MountFor, at: { x: number; y: number }): Composition {
  const present = new Set(comp.nodes.flatMap((n) => (n.kind === "card" ? [n.cardId] : [])));
  const fresh = [...new Set(cardIds)].filter((id) => !present.has(id));
  const w = defaultCardWidth(comp.format);
  const added: FreeCardNode[] = fresh.map((cardId, i) =>
    settle(
      { kind: "card", cardId, x: at.x + i * DROP_STEP, y: at.y + i * DROP_STEP, w, rot: 0, mount: typeof mount === "function" ? mount(i) : mount },
      comp.format,
    ),
  );
  return { format: comp.format, nodes: [...comp.nodes, ...added] };
}

/**
 * Cartes ajoutées au-dessus des autres, placées par placeNewCards ; une carte déjà posée n'est pas doublée.
 * `mount` : monture de chaque nouvelle carte (la même pour toutes, ou selon son rang parmi les ajoutées).
 */
export function appendCards(comp: Composition, cardIds: readonly string[], mount: MountFor, seed = 0): Composition {
  const present = new Set(comp.nodes.flatMap((n) => (n.kind === "card" ? [n.cardId] : [])));
  const fresh = [...new Set(cardIds)].filter((id) => !present.has(id));
  const mountAt = (i: number) => (typeof mount === "function" ? mount(i) : mount);
  const places = placeNewCards(comp.nodes, fresh.length, comp.format, seed, { mount: mountAt });
  const added: FreeCardNode[] = fresh.map((cardId, i) => settle({ kind: "card", cardId, ...places[i], mount: mountAt(i) }, comp.format));
  return { format: comp.format, nodes: [...comp.nodes, ...added] };
}
