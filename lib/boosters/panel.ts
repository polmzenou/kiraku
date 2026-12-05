import { BASE_RARITIES, EVENT_OF, VARIANT_RARITIES, type EventKind, type Rarity } from "@/lib/catalog/rarity";
import { eventRaritiesOf } from "./events";
import { boostersUntilGolden, boostersUntilPity, rarityIndex, type CardPool, type DrawRules, type DuplicateGuard } from "./draw";
import { atLeastOdds, featuredBoosterChance, rarityBoosterChance, type PoolCounts, type RarityOdds } from "./odds";
import { priceFor, typeDrawRules, type Availability, type BoosterTypeView, type Price } from "./types";

// Ce que la page affiche pour un booster : composition, chances calculées sur son vrai pool,
// compteurs et coût de la prochaine ouverture. Tout est calculé côté serveur.

export type BoosterPanelData = {
  slotFloors: Rarity[];
  /** Jūbako : sachets standard que représente la boîte (« 5 × 袋 ») ; null hors jūbako. */
  packs: number | null;
  /** Meilleur plancher garanti. */
  best: Rarity;
  /** P(au moins une ≥ R), paliers vides du pool repliés comme au tirage. */
  odds: RarityOdds;
  /** Raretés qui ont au moins une carte publiée dans le pool : seules celles-là ont une ligne de chances. */
  inPool: Rarity[];
  poolSize: number;
  /** Mythique garantie dans N boosters, null si le type ne compte pas pour la pitié. */
  pityLeft: number | null;
  /** Le type fait avancer la pitié sans que ses Mythiques la remettent à zéro (Impérial). */
  pityKept: boolean;
  /** Prochain doré dans N boosters, null si le type n'y a pas droit. */
  goldenIn: number | null;
  /**
   * Bannière ou Focus série : chance d'une vedette par booster et pitié vedette du joueur. `focus` :
   * les vedettes sont les cartes des séries mises en avant (libellé « Série à l'honneur »). `event` : sachet de fête,
   * les vedettes sont les cartes de la fête (libellé « Carte de Noël »).
   */
  featured: { chance: number; left: number; count: number; focus: boolean; event: EventKind | null } | null;
  /** Doublons des grandes raretés, expliqués dans la fiche des taux (null : règle coupée). */
  duplicateGuard: DuplicateGuard | null;
  price: Price;
  availability: Availability;
};

export function boosterPanelData(input: {
  type: BoosterTypeView;
  counts: PoolCounts;
  rules: DrawRules;
  availability: Availability;
  user: { stock: number; pityCount: number; standardCount: number; bannerPity: number };
  /** Vedettes du pool, par rareté. */
  featuredCounts?: PoolCounts;
}): BoosterPanelData {
  const { type, counts, user } = input;
  // Planchers et taux du type (boostés pour un Impérial) : les chances affichées sont celles du tirage
  const rules = typeDrawRules(type, input.rules);
  const RARITIES = Object.keys(rules.rates);
  const slotFloors = [...rules.slotFloors];
  const best = slotFloors.reduce((a, b) => (rarityIndex(b, RARITIES) > rarityIndex(a, RARITIES) ? b : a), slotFloors[0] ?? "COMMON");
  const featuredTotal = input.featuredCounts ? RARITIES.reduce((s, r) => s + input.featuredCounts![r], 0) : 0;
  // Anti-spoil : la fiche ne nomme ni ne chiffre une rareté absente du pool (rareté préparée sans carte publiée)
  const inPool = RARITIES.filter((r) => (counts[r] ?? 0) > 0);
  const shown = new Set<string>([...BASE_RARITIES, ...inPool]);
  const allOdds = atLeastOdds(rules.rates, slotFloors, counts);
  const odds = Object.fromEntries(Object.entries(allOdds).filter(([r]) => shown.has(r))) as RarityOdds;
  const guard = rules.duplicateGuard ? { ...rules.duplicateGuard, rarities: rules.duplicateGuard.rarities.filter((r) => inPool.includes(r)) } : null;
  return {
    slotFloors,
    packs: type.shape === "JUBAKO" ? boxPacks(slotFloors.length, input.rules.slotFloors.length) : null,
    best,
    odds,
    inPool,
    poolSize: RARITIES.reduce((s, r) => s + counts[r], 0),
    pityLeft: type.countsForPity ? boostersUntilPity(user.pityCount, rules.pityThreshold) : null,
    pityKept: type.countsForPity && !type.resetsPity,
    goldenIn: type.bonusEligible ? boostersUntilGolden(user.standardCount, rules.goldenEvery) : null,
    featured:
      featuredTotal > 0 && input.featuredCounts
        ? {
            chance: eventOfType(type) ? rarityBoosterChance(rules.rates, slotFloors, eventRaritiesOf(type.rateOverrides), counts) : featuredBoosterChance(rules.rates, slotFloors, {
              rate: type.featuredRate,
              featured: input.featuredCounts,
              counts,
            }),
            left: type.featuredPity > 0 ? Math.max(1, type.featuredPity - user.bannerPity) : 0,
            count: featuredTotal,
            focus: type.kind === "FOCUS",
            event: eventOfType(type),
          }
        : null,
    duplicateGuard: guard && guard.rarities.length > 0 ? guard : null,
    price: priceFor(type, user.stock, 1),
    availability: input.availability,
  };
}

/** Fête d'un sachet d'événement (la première rareté d'événement à laquelle il donne un poids), sinon null. */
export function eventOfType(type: Pick<BoosterTypeView, "rateOverrides">): EventKind | null {
  const [first] = eventRaritiesOf(type.rateOverrides);
  return first ? EVENT_OF[first] : null;
}

/**
 * Sachets standard que représente un jūbako : le serveur n'y tire que ses planchers (20 dans le seed), un
 * sachet standard en compte autant que le réglage booster.slotFloors (4 par défaut). Au moins un.
 */
export function boxPacks(boxFloors: number, packFloors: number): number {
  return Math.max(1, Math.round(boxFloors / Math.max(1, packFloors)));
}

/** Seuils de chances toujours affichés. */
export const CHANCE_ROWS: Rarity[] = ["RARE", "EPIC", "LEGENDARY", "MYTHIC"];

/**
 * Lignes de chances : les seuils de base, puis les variantes qui ont au moins une carte publiée dans
 * le pool. La chance est « R ou mieux » : sans ce filtre, une variante vide hériterait de celles du dessus.
 */
export function chanceRows(panel: Pick<BoosterPanelData, "odds" | "inPool">): Rarity[] {
  const inPool = new Set(panel.inPool);
  return [...CHANCE_ROWS, ...VARIANT_RARITIES.filter((r) => inPool.has(r) && (panel.odds[r] ?? 0) > 0)];
}

/** Souhaits du joueur : combien peuvent sortir de ce booster, sur combien au total. */
export type WishlistInPool = { inPool: number; total: number };

export function wishlistInPool(pool: CardPool, wished: readonly string[]): WishlistInPool {
  const wanted = new Set(wished);
  let inPool = 0;
  for (const ids of Object.values(pool)) for (const id of ids) if (wanted.has(id)) inPool++;
  return { inPool, total: wanted.size };
}
