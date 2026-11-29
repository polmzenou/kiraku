// Vitrine libre : la composition (format de la toile et nœuds dans l'ordre des plans), ses boîtes en unités
// isotropes, son passage aux lignes de la base et retour, le changement de format et l'entrée de son empreinte.
// L'ordre du tableau `nodes` est l'ordre de dessin : le premier est au fond ; en base, z = index + 1, partagé entre
// cartes et ornements. `position` (ShowcaseItem) garde son sens d'importance : 1 = la plus grande carte.
import { MAX_SHOWCASE_CARDS } from "../layouts";
import { BASIS, canvasIso, CARD_RATIO, formatRatio, maxCardWidth, minCardWidth, type FreeFormat } from "./formats";
import { boundsOfAll, clamp, normalizeAngle, rectSize, type Box, type Rect } from "./geometry";
import { DEFAULT_MOUNT, isMountId, isOrnamentKind, ornamentStyle, ornamentWidthBounds, type MountId, type OrnamentKind } from "./ornaments";

export type { FreeFormat } from "./formats";

/** Cartes au plus dans une vitrine libre (plafond du réglage showcase.free.maxCards). */
export const FREE_MAX_CARDS = MAX_SHOWCASE_CARDS;
/** Ornements au plus (plafond du réglage showcase.free.maxOrnaments). */
export const FREE_MAX_ORNAMENTS = 48;

/** Carte posée : id de Card (le serveur choisit l'exemplaire), centre (x, y) et largeur en pb, rotation en degrés. */
export type FreeCardNode = { kind: "card"; cardId: string; x: number; y: number; w: number; rot: number; mount: MountId };

/**
 * Ornement posé. `id` : celui de la base (ShowcaseOrnament), absent pour un nouvel ornement ; l'éditeur donne aux
 * nouveaux un id local préfixé par NEW_ORNAMENT_PREFIX, retiré avant l'envoi (compositionInput). `text` : étiquette
 * saisie (TEXT) ou kanji (SEAL) ; `flip` : miroir horizontal.
 */
export type FreeOrnamentNode = {
  kind: "ornament";
  id?: string;
  ornament: OrnamentKind;
  style: string;
  text?: string;
  x: number;
  y: number;
  w: number;
  rot: number;
  flip: boolean;
};

export type FreeNode = FreeCardNode | FreeOrnamentNode;

export type Composition = { format: FreeFormat; nodes: FreeNode[] };

/** Préfixe des ids locaux des ornements pas encore enregistrés. */
export const NEW_ORNAMENT_PREFIX = "new-";

/** Placement d'un nœud : centre et largeur en pb, rotation en degrés. */
export type Placement = { x: number; y: number; w: number; rot: number };

export function isCard(node: FreeNode): node is FreeCardNode {
  return node.kind === "card";
}

export function isOrnament(node: FreeNode): node is FreeOrnamentNode {
  return node.kind === "ornament";
}

/** Clé stable d'un nœud (sélection, calques) : la carte par son id, l'ornement par le sien. */
export function nodeKey(node: FreeNode, index = 0): string {
  if (node.kind === "card") return `card:${node.cardId}`;
  return node.id ? `ornament:${node.id}` : `ornament#${index}`;
}

export function cardsOf(comp: Composition): FreeCardNode[] {
  return comp.nodes.filter(isCard);
}

export function ornamentsOf(comp: Composition): FreeOrnamentNode[] {
  return comp.nodes.filter(isOrnament);
}

/** Largeur sur hauteur d'un nœud : 5:7 pour une carte, celui de son style pour un ornement. */
export function nodeAspect(node: FreeNode): number {
  if (node.kind === "card") return 1 / CARD_RATIO;
  return ornamentStyle(node.style)?.ratio ?? 1;
}

/** Bornes de largeur d'un nœud dans ce format. */
export function widthBounds(node: FreeNode, format: FreeFormat): { minW: number; maxW: number } {
  if (node.kind === "card") return { minW: minCardWidth(format), maxW: maxCardWidth(format) };
  const style = ornamentStyle(node.style);
  return style ? ornamentWidthBounds(style, format) : { minW: 1, maxW: BASIS };
}

/** Boîte du nœud en unités isotropes (pb de la largeur de la toile sur les deux axes). */
export function nodeBox(node: Placement & { kind: FreeNode["kind"]; style?: string }, format: FreeFormat): Box {
  const aspect = node.kind === "card" ? 1 / CARD_RATIO : (ornamentStyle(node.style ?? "")?.ratio ?? 1);
  return { cx: node.x, cy: node.y / formatRatio(format), w: node.w, h: node.w / aspect, rot: node.rot };
}

/** Placement (pb) d'une boîte isotrope, non arrondi. */
export function placementOf(box: Box, format: FreeFormat): Placement {
  return { x: box.cx, y: box.cy * formatRatio(format), w: box.w, rot: box.rot };
}

/** Placement entier et dans les bornes : centre dans la toile, largeur bornée, rotation dans ]-180, 180]. */
export function settle<T extends FreeNode>(node: T, format: FreeFormat): T {
  const { minW, maxW } = widthBounds(node, format);
  return {
    ...node,
    x: Math.round(clamp(node.x, 0, BASIS)),
    y: Math.round(clamp(node.y, 0, BASIS)),
    w: Math.round(clamp(node.w, minW, maxW)),
    rot: normalizeAngle(Math.round(node.rot)),
  };
}

/** Composition aux valeurs entières et bornées ; une carte en double ne garde que son plan le plus haut. */
export function normalizeComposition(comp: Composition): Composition {
  const lastOf = new Map<string, number>();
  comp.nodes.forEach((n, i) => {
    if (n.kind === "card") lastOf.set(n.cardId, i);
  });
  return {
    format: comp.format,
    nodes: comp.nodes.filter((n, i) => n.kind !== "card" || lastOf.get(n.cardId) === i).map((n) => settle(n, comp.format)),
  };
}

// --- Importance ---

/** Ordre d'importance des cartes : la plus large d'abord, puis de haut en bas, de gauche à droite, puis par id. */
export function importanceOrder<T extends Pick<FreeCardNode, "cardId" | "x" | "y" | "w">>(cards: readonly T[]): T[] {
  return [...cards].sort((a, b) => b.w - a.w || a.y - b.y || a.x - b.x || (a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : 0));
}

// --- Lignes de la base ---

/** Ligne ShowcaseItem d'une carte libre (cardId : le serveur le remplace par l'exemplaire choisi). */
export type CardRow = { cardId: string; position: number; x: number; y: number; w: number; rot: number; z: number; mount: MountId };

/** Ligne ShowcaseOrnament (id absent : nouvel ornement). */
export type OrnamentRow = {
  id?: string;
  kind: OrnamentKind;
  style: string;
  text: string | null;
  x: number;
  y: number;
  w: number;
  rot: number;
  z: number;
  flip: boolean;
};

export type CompositionRows = { format: FreeFormat; items: CardRow[]; ornaments: OrnamentRow[] };

/** Colonnes de la base : z = rang dans l'ordre des plans (à partir de 1), position = rang d'importance. */
export function toRows(comp: Composition): CompositionRows {
  const cards = comp.nodes.filter(isCard);
  const rank = new Map(importanceOrder(cards).map((c, i) => [c.cardId, i + 1]));
  const items: CardRow[] = [];
  const ornaments: OrnamentRow[] = [];
  comp.nodes.forEach((n, i) => {
    const z = i + 1;
    if (n.kind === "card") {
      items.push({ cardId: n.cardId, position: rank.get(n.cardId)!, x: n.x, y: n.y, w: n.w, rot: n.rot, z, mount: n.mount });
    } else {
      ornaments.push({
        ...(n.id ? { id: n.id } : {}),
        kind: n.ornament,
        style: n.style,
        text: n.text ?? null,
        x: n.x,
        y: n.y,
        w: n.w,
        rot: n.rot,
        z,
        flip: n.flip,
      });
    }
  });
  return { format: comp.format, items, ornaments };
}

/** Carte lue en base : géométrie nulle pour une carte d'une vitrine figée. */
export type StoredCardRow = {
  cardId: string;
  position: number;
  x: number | null;
  y: number | null;
  w: number | null;
  rot: number | null;
  z: number | null;
  mount: string | null;
};

export type StoredOrnamentRow = {
  id: string;
  kind: string;
  style: string;
  text: string | null;
  x: number;
  y: number;
  w: number;
  rot: number;
  z: number;
  flip: boolean;
};

/**
 * Composition lue en base, dans l'ordre des plans (à z égal : cartes d'abord, puis par id). Une monture inconnue
 * devient l'ombre, un ornement d'un genre inconnu est ignoré. Les cartes sans géométrie (le déclencheur les refuse
 * dans une vitrine libre) sont rendues à part, dans l'ordre de leur position : à placer (placement.ts, appendCards).
 */
export function fromRows(
  format: FreeFormat,
  items: readonly StoredCardRow[],
  ornaments: readonly StoredOrnamentRow[],
): { composition: Composition; missing: string[] } {
  type Ranked = { z: number; order: number; tie: string; node: FreeNode };
  const ranked: Ranked[] = [];
  const missing: { position: number; cardId: string }[] = [];
  for (const r of items) {
    if (r.x === null || r.y === null || r.w === null || r.rot === null || r.z === null) {
      missing.push({ position: r.position, cardId: r.cardId });
      continue;
    }
    const mount = isMountId(r.mount) ? r.mount : DEFAULT_MOUNT;
    ranked.push({ z: r.z, order: 0, tie: r.cardId, node: { kind: "card", cardId: r.cardId, x: r.x, y: r.y, w: r.w, rot: r.rot, mount } });
  }
  for (const o of ornaments) {
    if (!isOrnamentKind(o.kind)) continue;
    const node: FreeOrnamentNode = { kind: "ornament", id: o.id, ornament: o.kind, style: o.style, x: o.x, y: o.y, w: o.w, rot: o.rot, flip: o.flip };
    if (o.text !== null) node.text = o.text;
    ranked.push({ z: o.z, order: 1, tie: o.id, node });
  }
  ranked.sort((a, b) => a.z - b.z || a.order - b.order || (a.tie < b.tie ? -1 : a.tie > b.tie ? 1 : 0));
  missing.sort((a, b) => a.position - b.position);
  const seen = new Set<string>();
  const nodes = ranked
    .map((r) => r.node)
    .filter((n) => {
      if (n.kind !== "card") return true;
      if (seen.has(n.cardId)) return false;
      seen.add(n.cardId);
      return true;
    });
  return { composition: { format, nodes }, missing: missing.map((m) => m.cardId).filter((id) => !seen.has(id)) };
}

/** Entrée de l'action d'enregistrement : les ids locaux des nouveaux ornements retirés. */
export function compositionInput(comp: Composition): Composition {
  return {
    format: comp.format,
    nodes: comp.nodes.map((n) => {
      if (n.kind !== "ornament" || !n.id?.startsWith(NEW_ORNAMENT_PREFIX)) return n;
      const saved: FreeOrnamentNode = { ...n };
      delete saved.id;
      return saved;
    }),
  };
}

// --- Changement de format ---

function intersect(a: Rect, b: Rect): Rect | null {
  const r = { minX: Math.max(a.minX, b.minX), minY: Math.max(a.minY, b.minY), maxX: Math.min(a.maxX, b.maxX), maxY: Math.min(a.maxY, b.maxY) };
  return r.maxX > r.minX && r.maxY > r.minY ? r : null;
}

/**
 * Même composition dans un autre format : la partie visible du contenu (sa boîte englobante, rognée à l'ancienne
 * toile) est réduite s'il le faut pour tenir dans la nouvelle (jamais agrandie), en gardant ses proportions, puis
 * placée à la même position relative, ramenée dans la toile. Largeurs bornées par le nouveau format.
 */
export function refitFormat(comp: Composition, format: FreeFormat): Composition {
  if (comp.format === format || comp.nodes.length === 0) return normalizeComposition({ format, nodes: comp.nodes });
  const from = canvasIso(comp.format);
  const to = canvasIso(format);
  const boxes = comp.nodes.map((n) => nodeBox(n, comp.format));
  const canvasRect = { minX: 0, minY: 0, maxX: from.w, maxY: from.h };
  const content = intersect(boundsOfAll(boxes)!, canvasRect) ?? canvasRect;
  const size = rectSize(content);
  const s = Math.min(1, to.w / size.w, to.h / size.h);
  const halfW = (size.w * s) / 2;
  const halfH = (size.h * s) / 2;
  const cx = clamp((size.cx / from.w) * to.w, halfW, to.w - halfW);
  const cy = clamp((size.cy / from.h) * to.h, halfH, to.h - halfH);
  const nodes = comp.nodes.map((n, i) => {
    const b = boxes[i];
    const box = { ...b, cx: cx + (b.cx - size.cx) * s, cy: cy + (b.cy - size.cy) * s, w: b.w * s, h: b.h * s };
    return settle({ ...n, ...placementOf(box, format) }, format);
  });
  return { format, nodes };
}

// --- Empreinte ---

/**
 * Entrée stable de l'empreinte du contenu (image de partage) : format et nœuds dans l'ordre des plans, sans les ids
 * des ornements (qui ne se voient pas). Deux compositions identiques à l'œil donnent la même chaîne.
 */
export function compositionKey(comp: Composition): string {
  const parts = comp.nodes.map((n) =>
    n.kind === "card"
      ? `c:${n.cardId}:${n.x}:${n.y}:${n.w}:${n.rot}:${n.mount}`
      : `o:${n.ornament}:${n.style}:${JSON.stringify(n.text ?? "")}:${n.x}:${n.y}:${n.w}:${n.rot}:${n.flip ? 1 : 0}`,
  );
  return [`free:${comp.format}`, ...parts].join(";");
}
