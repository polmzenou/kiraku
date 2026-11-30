// Vitrine libre : les 16 dispositions figées converties en géométrie libre (modèles de départ, passage d'une
// vitrine figée à la disposition libre, image de partage des vitrines figées). Les grilles reprennent leurs zones
// avec le calcul de gridFit (colonnes égales, écart vertical 1,4 fois l'horizontal, carte centrée dans sa rangée
// comme `align-items: center`) : zones mobiles en portrait et en carré, zones du bureau en paysage. L'Éventail
// tourne ses cartes autour de leur pied comme le CSS ; la Frise devient une grille rangée. Au-delà de la capacité
// d'une disposition, les cartes en trop sont placées par placement.ts, au-dessus. Les montures comptent : chaque
// zone contient la carte et sa monture (mounted.ts), rien n'est coupé par la toile ni ne déborde sur la zone voisine.
import { SHOWCASE_LAYOUTS, type FanLayout, type GridLayout, type LayoutGrid, type ShowcaseLayoutId } from "../layouts";
import { arrangeGrid, fitToCanvas, type Slot } from "./arrange";
import { canvasIso, CARD_RATIO, FORMAT_DEFS, formatRatio, maxCardWidth, type FreeFormat } from "./formats";
import { rotate, type Box } from "./geometry";
import { settle, type Composition, type FreeCardNode } from "./model";
import { cardInMounted, mountedSize, mountMargins, type Margins } from "./mounted";
import { DEFAULT_MOUNT, type MountId } from "./ornaments";
import { placeNewCards } from "./placement";

/** Place d'une carte d'un modèle : pb, plan relatif (plus grand = devant) et vedette de la disposition. */
export type TemplateSlot = Slot & { hero: boolean };

/** Monture d'une carte d'un modèle selon qu'elle est vedette ou non (habillage d'un décor figé : themeMount). */
export type MountOf = (hero: boolean) => MountId;

/** Marge des modèles autour de la toile, en pb de la largeur. */
export const TEMPLATE_MARGIN = 300;
/** Écart horizontal d'une grille, en fraction de sa largeur (0,6 rem sur ~20 rem au téléphone, 1 rem sur 34 rem). */
const GRID_GAP = 0.03;

type Area = { r0: number; r1: number; c0: number; c1: number };

function areasOf(grid: LayoutGrid): Map<string, Area> {
  const out = new Map<string, Area>();
  grid.areas.forEach((row, r) =>
    row.split(" ").forEach((name, c) => {
      if (name === ".") return;
      const a = out.get(name);
      out.set(name, a ? { r0: Math.min(a.r0, r), r1: Math.max(a.r1, r), c0: Math.min(a.c0, c), c1: Math.max(a.c1, c) } : { r0: r, r1: r, c0: c, c1: c });
    }),
  );
  return out;
}

/**
 * Cartes d'une grille (boîtes isotropes), dans l'ordre des positions, la grille la plus grande qui tient dans la toile,
 * centrée. Chaque zone contient la carte et sa monture (`margins` de la case i) : la carte prend la largeur de la zone
 * moins les marges de côté ; la hauteur d'une rangée est celle de sa plus haute carte montée d'une seule rangée ; une
 * carte sur plusieurs rangées rétrécit si sa monture ne tient pas dans leur hauteur. Sans monture, c'est le calcul de
 * gridFit (vitrine figée).
 */
function gridBoxes(def: GridLayout, format: FreeFormat, margins: (index: number) => Margins): Box[] {
  const grid = FORMAT_DEFS[format].orientation === "landscape" ? def.desktop : def.mobile;
  const { w: W, h: H } = canvasIso(format);
  const areas = areasOf(grid);
  const slotOf = (name: string) => Number(name.slice(1)) - 1;
  // Mesures d'une grille de largeur 1 : toutes sont proportionnelles à sa largeur
  const g = GRID_GAP;
  const col = (1 - (grid.cols - 1) * g) / grid.cols;
  const width = (a: Area) => (a.c1 - a.c0 + 1) * col + (a.c1 - a.c0) * g;
  const fitWidth = (a: Area, m: Margins) => width(a) / mountedSize(m).w;
  const rowHeights = grid.areas.map((_, r) =>
    Math.max(
      ...[...areas.entries()]
        .filter(([, a]) => a.r0 === r && a.r1 === r)
        .map(([name, a]) => {
          const m = margins(slotOf(name));
          return fitWidth(a, m) * mountedSize(m).h;
        }),
    ),
  );
  const rowTop: number[] = [];
  rowHeights.reduce((top, h, r) => {
    rowTop[r] = top;
    return top + h + CARD_RATIO * g;
  }, 0);
  const height = rowTop[rowTop.length - 1] + rowHeights[rowHeights.length - 1];
  const gw = Math.min(W - 2 * TEMPLATE_MARGIN, (H - 2 * TEMPLATE_MARGIN) / height);
  const ox = (W - gw) / 2;
  const oy = (H - height * gw) / 2;
  return Array.from({ length: def.capacity }, (_, i) => {
    const a = areas.get(`s${i + 1}`)!;
    const m = margins(i);
    const top = rowTop[a.r0];
    const bottom = rowTop[a.r1] + rowHeights[a.r1];
    // Rétrécie seulement si sa hauteur manque vraiment (pas pour un écart d'arrondi : même largeur que ses voisines)
    const fit = fitWidth(a, m);
    const byHeight = (bottom - top) / mountedSize(m).h;
    const w = byHeight < fit - 1e-9 ? byHeight : fit;
    const center = { x: ox + (a.c0 * (col + g) + width(a) / 2) * gw, y: oy + ((top + bottom) / 2) * gw };
    return cardInMounted(center, w * gw, m);
  });
}

/** Cartes de l'Éventail : `left`/`top` en % de la boîte, largeur en % de sa largeur, rotation autour du pied. */
function fanBoxes(def: FanLayout): Box[] {
  const bw = 10_000;
  const bh = (bw * def.boxHeight) / 100;
  const w = (bw * def.cardWidth) / 100;
  const h = w * CARD_RATIO;
  return def.slots.map((s) => {
    const pivot = { x: (bw * s.left) / 100 + w / 2, y: (bh * s.top) / 100 + h };
    const c = rotate({ x: 0, y: -h / 2 }, s.rotate);
    return { cx: pivot.x + c.x, cy: pivot.y + c.y, w, h, rot: s.rotate };
  });
}

/** Places des cartes de la disposition (toutes ses cases), dans l'ordre des positions. */
function layoutSlots(layoutId: ShowcaseLayoutId, format: FreeFormat, n: number, mountOf?: MountOf): TemplateSlot[] {
  const def = SHOWCASE_LAYOUTS[layoutId];
  const heroes = new Set(def.heroes);
  const margins = (i: number) => mountMargins(mountOf?.(heroes.has(i)));
  if (def.kind === "frieze") return arrangeGrid(Math.min(n, def.capacity), format, mountOf?.(false)).map((s) => ({ ...s, hero: false }));
  if (def.kind === "fan") {
    const boxes = fanBoxes(def);
    const layers = def.slots.map((s) => s.z);
    return fitToCanvas(boxes, format, layers, TEMPLATE_MARGIN, boxes.map((_, i) => margins(i))).map((s, i) => ({ ...s, hero: heroes.has(i) }));
  }
  const maxW = maxCardWidth(format);
  return gridBoxes(def, format, margins).map((b, i) => ({
    x: Math.round(b.cx),
    y: Math.round(b.cy * formatRatio(format)),
    w: Math.round(Math.min(maxW, b.w)),
    rot: 0,
    layer: 0,
    hero: heroes.has(i),
  }));
}

/**
 * Modèle de départ : la disposition `layoutId` convertie dans ce format, pour `n` cartes, dans l'ordre des positions
 * (0 = position 1, la vedette). Au-delà de sa capacité, les cartes en trop sont placées au-dessus, jamais plus
 * grandes que celles du modèle. `mountOf` : monture de chaque carte (vedette ou non), dont les marges tiennent dans
 * la toile et dans la zone de la carte ; sans elle, les cartes seules. Pour convertir une vitrine figée aux cases
 * vides, demander toute sa capacité et prendre la place de chaque position occupée (layoutToComposition).
 */
export function layoutToFree(layoutId: ShowcaseLayoutId, format: FreeFormat, n: number, seed = 0, mountOf?: MountOf): TemplateSlot[] {
  if (n <= 0) return [];
  const capacity = SHOWCASE_LAYOUTS[layoutId].capacity;
  const slots = layoutSlots(layoutId, format, n, mountOf).slice(0, n);
  if (n <= capacity) return slots;
  const existing: FreeCardNode[] = slots.map((s, i) => ({
    kind: "card",
    cardId: `slot-${i}`,
    x: s.x,
    y: s.y,
    w: s.w,
    rot: s.rot,
    mount: mountOf?.(s.hero) ?? "shadow",
  }));
  const smallest = Math.min(...slots.map((s) => s.w));
  const top = Math.max(...slots.map((s) => s.layer));
  const extra = placeNewCards(existing, n - capacity, format, seed, { maxW: smallest - 1, mount: mountOf?.(false) });
  return [...slots, ...extra.map((p) => ({ ...p, layer: top + 1, hero: false }))];
}

/**
 * Composition libre d'une vitrine figée : chaque carte à la place de sa position (`slots[i]` = carte de la position
 * i + 1, null = case vide) ; ordre des plans selon le modèle (à plan égal, l'ordre des positions). Les cartes au-delà
 * de la capacité sont placées au-dessus. Sans `mountOf`, aucune monture (ombre) : c'est le cas d'une vitrine libre ;
 * l'image de partage d'une vitrine figée passe l'habillage de son décor (themeMount).
 */
export function layoutToComposition(
  layoutId: ShowcaseLayoutId,
  format: FreeFormat,
  slots: readonly (string | null)[],
  opts: { seed?: number; mountOf?: MountOf } = {},
): Composition {
  // Frise : les cartes à la suite, en grille rangée à leur nombre (pas à ses 20 cases)
  const frieze = SHOWCASE_LAYOUTS[layoutId].kind === "frieze";
  const cards = frieze ? [...new Set(slots.filter((s): s is string => s !== null))] : slots;
  const seed = opts.seed ?? 0;
  const mountOf: MountOf = opts.mountOf ?? (() => DEFAULT_MOUNT);
  const places = layoutToFree(layoutId, format, frieze ? cards.length : Math.max(cards.length, SHOWCASE_LAYOUTS[layoutId].capacity), seed, mountOf);
  const seen = new Set<string>();
  const placed = cards.flatMap((cardId, i) => {
    if (!cardId || seen.has(cardId)) return [];
    seen.add(cardId);
    const s = places[i];
    const node: FreeCardNode = { kind: "card", cardId, x: s.x, y: s.y, w: s.w, rot: s.rot, mount: mountOf(s.hero) };
    return [{ node: settle(node, format), layer: s.layer, index: i }];
  });
  placed.sort((a, b) => a.layer - b.layer || a.index - b.index);
  return { format, nodes: placed.map((p) => p.node) };
}
