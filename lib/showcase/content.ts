// Contenu d'une vitrine tel que les pages le reçoivent (server/showcase/queries.ts) : des cases pour une disposition
// figée, une composition libre (cartes avec leur géométrie et leur monture, ornements) pour la disposition libre.
// Sans Zod ni base : importé côté client. Toutes les valeurs sont décidées par le serveur.
import type { ShowcaseCard } from "../collection/view";
import type { FreeFormat } from "./free/formats";
import type { MountId, OrnamentKind } from "./free/ornaments";
import { MAX_SHOWCASE_CARDS, SHOWCASE_LAYOUTS, type ShowcaseLayoutId } from "./layouts";

/** Géométrie d'un nœud de la toile : centre (x, y) et largeur en points de base, rotation en degrés, plan z. */
export type FreeGeometry = { x: number; y: number; w: number; rot: number; z: number };

/** Carte d'une vitrine libre : sa vue (position = rang d'importance, 1 = la plus grande), sa géométrie et sa monture. */
export type FreeShowcaseCard = ShowcaseCard & FreeGeometry & { mount: MountId };

/** Ornement d'une vitrine libre ; `text` : étiquette saisie ou kanji d'un sceau, null pour les autres genres. */
export type FreeShowcaseOrnament = FreeGeometry & { id: string; kind: OrnamentKind; style: string; text: string | null; flip: boolean };

/** Vitrine figée : une case par position de sa disposition (null = vide). */
export type SlotsContent = { kind: "slots"; layout: ShowcaseLayoutId; version: number; cards: (ShowcaseCard | null)[] };

/** Composition libre : les nœuds se dessinent dans l'ordre de z (partagé entre cartes et ornements). */
export type FreeComposition = {
  format: FreeFormat;
  /** Cartes par ordre d'importance (ordre du DOM, utile aux lecteurs d'écran). */
  cards: FreeShowcaseCard[];
  /** Ornements dans l'ordre des plans. */
  ornaments: FreeShowcaseOrnament[];
};

/** Vitrine libre : sa composition et sa version (à renvoyer avec l'enregistrement, refus STALE si elle a bougé). */
export type FreeContent = FreeComposition & { kind: "free"; version: number };

export type ShowcaseContent = SlotsContent | FreeContent;

/** Nœud de la vignette d'une vitrine libre (étagère, onglets, choix de la vitrine de l'event), dans l'ordre des plans. */
export type FreeThumbNode =
  | { kind: "card"; x: number; y: number; w: number; rot: number }
  | { kind: "ornament"; ornament: OrnamentKind; style: string; x: number; y: number; w: number; rot: number };

export type FreeThumb = { format: FreeFormat; nodes: FreeThumbNode[] };

// --- Rendu provisoire d'une vitrine libre ---
// Le vrai rendu libre (toile au format choisi, géométrie, montures et ornements) arrive avec ShowcaseStage (étape 19,
// lot 4). D'ici là, une vitrine libre s'affiche dans une grille figée assez grande pour ses cartes, par ordre
// d'importance : rien ne casse, l'interrupteur showcase.free.enabled reste coupé tant que ce rendu est en place.

/** Grille figée qui montre `count` cartes : la plus petite qui les contient, la Frise au-delà de 12. */
export function provisionalLayout(count: number): ShowcaseLayoutId {
  if (count <= 1) return "SOLO";
  if (count <= 2) return "DUO";
  if (count <= 4) return "GRID_2X2";
  if (count <= 6) return "GRID_3X2";
  if (count <= 8) return "GRID_4X2";
  if (count <= 9) return "GRID_3X3";
  if (count <= 12) return "GRID_4X3";
  return "FRIEZE";
}

/**
 * Disposition et cases à rendre avec ShowcaseStage : celles de la vitrine figée, ou le rendu provisoire d'une
 * vitrine libre (grille de provisionalLayout, cartes par ordre d'importance, cases restantes vides).
 */
export function slotsView<T extends ShowcaseCard>(content: { kind: "slots"; layout: ShowcaseLayoutId; cards: (T | null)[] } | { kind: "free"; cards: T[] }): {
  layout: ShowcaseLayoutId;
  cards: (T | null)[];
} {
  if (content.kind === "slots") return { layout: content.layout, cards: content.cards };
  const cards = [...content.cards].sort((a, b) => a.position - b.position).slice(0, MAX_SHOWCASE_CARDS);
  const layout = provisionalLayout(cards.length);
  const def = SHOWCASE_LAYOUTS[layout];
  const size = def.kind === "frieze" ? cards.length : def.capacity;
  return { layout, cards: [...cards, ...Array<null>(Math.max(0, size - cards.length)).fill(null)] };
}
