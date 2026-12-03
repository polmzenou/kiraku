import type { CardView } from "../boosters/view";
import type { Rarity } from "../catalog/rarity";

// Données d'affichage de la collection envoyées au client (toutes calculées par le serveur).

export type CollectionItem = CardView & {
  /** Exemplaires possédés, tous statuts confondus. */
  copies: number;
  /** Exemplaires libres (en collection : ni en vente ni en combat). */
  free: number;
  /**
   * Exemplaires cessibles (en collection, hors cartes Prestige dormantes) : ceux qui peuvent être vendus, annoncés,
   * échangés, offerts ou misés. `free` = `tradable` + `dormant`.
   */
  tradable: number;
  /** Cartes Prestige dormantes en collection : elles servent partout, mais ne changent pas de main. */
  dormant: number;
  /** Doublons recyclables : exemplaires en collection moins celui qu'on garde. */
  recyclable: number;
  /** Exemplaires ordinaires en collection (ni héritiers ni gravés) : sans eux, la renaissance ne garde pas la carte cochée. */
  ordinary?: number;
  inShowcase: boolean;
  /** Collection d'un autre joueur : le visiteur possède déjà cette carte (absent sinon). */
  viewerOwns?: boolean;
  /** Prestige : plus haut héritage parmi les exemplaires, et au moins une édition gravée (pastilles de la vignette). */
  heritage?: number;
  engraved?: boolean;
};

export type CollectionPage = { items: CollectionItem[]; nextOffset: number | null };

export type RarityTotals = {
  unique: number;
  copies: number;
  recyclable: number;
  zeni: number;
  /** Cartes distinctes publiées possédées (part du catalogue complétée). */
  inCatalog: number;
  /**
   * Cartes distinctes publiées possédées en exemplaire ordinaire : les quotas du passage (bouton « Évoluer » du
   * profil). Les cartes Prestige et les gravées n'y comptent pas.
   */
  quota: number;
};

export type CollectionSummary = {
  unique: number;
  copies: number;
  /** Cartes distinctes encore au catalogue (pour le % complété). */
  inCatalog: number;
  catalogTotal: number;
  recyclable: number;
  recyclableZeni: number;
  byRarity: Record<Rarity, RarityTotals>;
};

export type ShowcaseCard = CardView & { position: number };

/**
 * Carte d'un sélecteur de cession (vente, annonce, offre, échange, cadeau, mise), dans la collection d'un joueur :
 * `false`, un exemplaire peut partir ; `"dormant"`, il n'y a en collection que des cartes Prestige dormantes (la carte
 * est assombrie, avec l'étiquette « Dormante ») ; `true`, aucun exemplaire en collection (en vente, en combat…).
 * Même règle que le serveur : un exemplaire part s'il est en collection et n'est pas dormant (TRADABLE_COPY).
 */
export function untradable(card: Pick<CollectionItem, "tradable" | "dormant">): boolean | "dormant" {
  if (card.tradable > 0) return false;
  return card.dormant > 0 ? "dormant" : true;
}

/** Part du catalogue complétée, de 0 à 1. */
export function completion(summary: Pick<CollectionSummary, "inCatalog" | "catalogTotal">): number {
  return summary.catalogTotal > 0 ? Math.min(1, summary.inCatalog / summary.catalogTotal) : 0;
}
