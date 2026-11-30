// Vitrine libre : la place d'une carte avec sa monture (rouleau, ema, boîte laquée…). Les marges de MOUNTS sont en
// fraction de la largeur de la carte, dans son repère (haut, droite, bas, gauche) : la boîte « montée » couvre la
// carte et sa monture, tournée avec elle. Modèles, rangements et placement automatique s'en servent pour que rien ne
// soit coupé par la toile et que les montures d'une grille ne se chevauchent pas.
import { CARD_RATIO, type FreeFormat } from "./formats";
import { rotate, type Box, type Vec } from "./geometry";
import { nodeBox, type FreeNode } from "./model";
import { MOUNTS, type MountId } from "./ornaments";

/** Marges autour d'une carte, en fraction de sa largeur. */
export type Margins = { readonly t: number; readonly r: number; readonly b: number; readonly l: number };

export const NO_MARGINS: Margins = { t: 0, r: 0, b: 0, l: 0 };

/** Marges d'une monture ; aucune sans monture. */
export function mountMargins(mount: MountId | null | undefined): Margins {
  return mount ? MOUNTS[mount] : NO_MARGINS;
}

/** Plus grandes marges, côté par côté (cases d'une grille où les montures diffèrent). */
export function maxMargins(list: readonly Margins[]): Margins {
  return list.reduce((m, x) => ({ t: Math.max(m.t, x.t), r: Math.max(m.r, x.r), b: Math.max(m.b, x.b), l: Math.max(m.l, x.l) }), NO_MARGINS);
}

/** Largeur et hauteur de la carte montée, pour une carte de largeur 1. */
export function mountedSize(m: Margins): { w: number; h: number } {
  return { w: 1 + m.l + m.r, h: CARD_RATIO + m.t + m.b };
}

/** Boîte de la carte et de sa monture : même rotation, centre décalé dans le repère de la carte. */
export function mountedBox(card: Box, m: Margins): Box {
  const off = rotate({ x: ((m.r - m.l) * card.w) / 2, y: ((m.b - m.t) * card.w) / 2 }, card.rot);
  return { cx: card.cx + off.x, cy: card.cy + off.y, w: card.w * (1 + m.l + m.r), h: card.h + card.w * (m.t + m.b), rot: card.rot };
}

/** Carte de largeur `w`, tournée de `rot`, dont la boîte montée est centrée en `center`. */
export function cardInMounted(center: Vec, w: number, m: Margins, rot = 0): Box {
  const off = rotate({ x: ((m.l - m.r) * w) / 2, y: ((m.t - m.b) * w) / 2 }, rot);
  return { cx: center.x + off.x, cy: center.y + off.y, w, h: w * CARD_RATIO, rot };
}

/** Boîte extérieure d'un nœud (unités isotropes) : la carte et sa monture, ou l'ornement tel quel. */
export function outerBox(node: FreeNode, format: FreeFormat): Box {
  const box = nodeBox(node, format);
  return node.kind === "card" ? mountedBox(box, mountMargins(node.mount)) : box;
}
