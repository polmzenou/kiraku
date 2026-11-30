// Contenu d'une vitrine tel que les pages le reçoivent (server/showcase/queries.ts) : des cases pour une disposition
// figée, une composition libre (cartes avec leur géométrie et leur monture, ornements) pour la disposition libre.
// Sans Zod ni base : importé côté client. Toutes les valeurs sont décidées par le serveur.
import type { ShowcaseCard } from "../collection/view";
import type { FreeFormat } from "./free/formats";
import type { MountId, OrnamentKind, OrnamentsSetting } from "./free/ornaments";
import type { ShowcaseLayoutId } from "./layouts";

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

/**
 * Étiquettes de texte pour ce joueur : ouvertes par l'admin (showcase.free.text.enabled), longueur au plus
 * (showcase.free.text.maxLength), et permises à ce compte (`allowed` : faux pour un invité quand l'admin les réserve
 * aux comptes inscrits, showcase.free.text.registeredOnly). La liste des mots bloqués reste sur le serveur.
 */
export type FreeTextOptions = { enabled: boolean; maxLength: number; allowed: boolean };

/**
 * Vitrine libre proposée à son propriétaire (création, passage en libre, compositeur) : formats ouverts par l'admin
 * (showcase.free.formats), cartes et ornements au plus (showcase.free.maxCards, maxOrnaments), statut de chaque style
 * d'ornement (showcase.free.ornaments) et étiquettes. Absente tant que l'interrupteur est coupé.
 */
export type FreeOptions = {
  formats: readonly FreeFormat[];
  maxCards: number;
  maxOrnaments: number;
  ornaments: OrnamentsSetting;
  text: FreeTextOptions;
};

/** Nœud de la vignette d'une vitrine libre (étagère, onglets, choix de la vitrine de l'event), dans l'ordre des plans. */
export type FreeThumbNode =
  | { kind: "card"; x: number; y: number; w: number; rot: number }
  | { kind: "ornament"; ornament: OrnamentKind; style: string; x: number; y: number; w: number; rot: number };

export type FreeThumb = { format: FreeFormat; nodes: FreeThumbNode[] };

/**
 * Ce qu'une scène de vitrine montre (ShowcaseView, ProfileShowcases) : les cases d'une disposition figée, ou une
 * composition libre. Le contenu lu en base (ShowcaseContent) en est un.
 */
export type StageContent =
  | { kind: "slots"; layout: ShowcaseLayoutId; cards: readonly (ShowcaseCard | null)[] }
  | (FreeComposition & { kind: "free" });

/** Cartes montrées (sans les cases vides), dans l'ordre des cases ou d'importance. */
export function stageCards(content: StageContent): ShowcaseCard[] {
  return content.kind === "free" ? [...content.cards] : content.cards.filter((c): c is ShowcaseCard => c !== null);
}
