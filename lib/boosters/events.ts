import { EVENT_RARITIES, isEventRarity, type EventRarity } from "@/lib/catalog/rarity";
import { z } from "@/lib/zod";
import type { CardPool, RarityRates } from "./draw";

// Éditions limitées des fêtes (raretés NOEL, HALLOWEEN, PAQUES) : poids 0 dans le réglage global booster.rates, elles ne
// sortent que des sachets qui leur donnent un poids propre (BoosterType.rateOverrides). Une carte d'événement n'entre
// jamais dans le pool d'un autre type : sinon les replis du tirage (rareté vide ou bloquée, pitié) la serviraient.
// Pitié d'événement : les cartes d'événement du pool rejoignent les vedettes du tirage, avec la pitié vedette du type.

/** Poids propres d'un type : seulement les raretés d'événement, entiers de 0 à 100 000 (sur ~100 000 au total). */
export const rateOverridesSchema = z.partialRecord(z.enum(EVENT_RARITIES), z.number().int().min(0).max(100_000));
export type RateOverrides = Partial<Record<EventRarity, number>>;

/** Poids propres lus en base : les entrées invalides sont ignorées, jamais tout le réglage. */
export function parseRateOverrides(raw: unknown): RateOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: RateOverrides = {};
  for (const [key, value] of Object.entries(raw)) {
    if (isEventRarity(key) && Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100_000) out[key] = value as number;
  }
  return out;
}

/** Raretés d'événement auxquelles le type donne un poids positif (ordre de EVENT_RARITIES). */
export function eventRaritiesOf(overrides: RateOverrides | undefined): EventRarity[] {
  return EVENT_RARITIES.filter((r) => (overrides?.[r] ?? 0) > 0);
}

/**
 * Taux d'un type : ceux du réglage global, chaque rareté surchargée prenant son poids propre. Les clés gardent l'ordre du
 * registre (les tables de tirage le lisent) ; une rareté absente du registre est ignorée. Sans surcharge utile, les taux
 * reviennent tels quels.
 */
export function withOverrides(rates: RarityRates, overrides: RateOverrides | undefined): RarityRates {
  const keys = Object.keys(overrides ?? {}).filter((k) => k in rates);
  if (keys.length === 0) return rates;
  const own = overrides as Record<string, number>;
  return Object.fromEntries(Object.keys(rates).map((r) => [r, keys.includes(r) ? own[r] : rates[r]])) as RarityRates;
}

/** Une carte de cette rareté peut-elle entrer dans le pool du type ? Toujours, sauf une rareté d'événement sans poids propre. */
export function admitsRarity(rarity: string, overrides: RateOverrides | undefined): boolean {
  return !isEventRarity(rarity) || (overrides?.[rarity] ?? 0) > 0;
}

/**
 * Vedettes d'un tirage : celles de la bannière et du Focus (`base`), plus les cartes d'événement du pool, qui donnent la
 * pitié d'événement (une carte de la fête garantie au `featuredPity`-ième sachet sans).
 */
export function drawFeaturedIds(base: readonly string[], overrides: RateOverrides | undefined, pool: CardPool): string[] {
  const events = eventRaritiesOf(overrides).flatMap((r) => pool[r] ?? []);
  if (events.length === 0) return [...base];
  return [...new Set([...base, ...events])];
}

/** Nombre de cartes d'événement d'un pool (par rareté), pour l'affichage de la ligne « carte de la fête ». */
export function eventPoolCount(overrides: RateOverrides | undefined, counts: Readonly<Record<string, number>> | null | undefined): number {
  return eventRaritiesOf(overrides).reduce((sum, r) => sum + (counts?.[r] ?? 0), 0);
}

/**
 * Sachet d'événement encore vide : il donne un poids à une fête, mais aucune carte de ses fêtes n'est dans son pool
 * (aucune publiée). Il reste caché : sinon il ne serait qu'un Standard.
 */
export function awaitsEventCards(overrides: RateOverrides | undefined, counts: Readonly<Record<string, number>> | null | undefined): boolean {
  return eventRaritiesOf(overrides).length > 0 && eventPoolCount(overrides, counts) === 0;
}
