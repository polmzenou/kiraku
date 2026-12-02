import type { Rarity } from "@/lib/catalog/rarity";
import { boostRates, type DrawRules, type RarityRates } from "./draw";

// Encens : un objet gagné à chaque palier de cartes tirées en boosters (doublons compris), rétroactif.
// Activé, il boost les taux à partir d'une rareté (Légendaire par défaut) pendant quelques heures, sur
// tous les boosters. Un Encens activé pendant un autre prolonge le boost, sans cumuler la force.

export type IncenseSettings = {
  /** Cartes tirées par Encens gagné. */
  cardStep: number;
  durationHours: number;
  /** Points de base (10 000 = ×1). */
  rateBoost: number;
  boostFrom: Rarity;
};

/** Encens gagnés depuis le début : un par palier complet. */
export function incenseEarned(pulled: number, step: number): number {
  return step > 0 ? Math.floor(Math.max(0, pulled) / step) : 0;
}

/**
 * Encens encore à activer : gagnés, plus ceux donnés par l'admin (`bonus`, négatif s'il en a retiré),
 * moins ceux déjà activés. Jamais négatif si le palier a été relevé par l'admin.
 */
export function incenseAvailable(pulled: number, step: number, used: number, bonus = 0): number {
  return Math.max(0, incenseEarned(pulled, step) + bonus - used);
}

/** Bonus admin qui amène les Encens disponibles exactement à `target` (≥ 0). */
export function incenseBonusFor(pulled: number, step: number, used: number, target: number): number {
  return target - incenseEarned(pulled, step) + used;
}

/** Cartes à tirer avant le prochain Encens. */
export function cardsToNextIncense(pulled: number, step: number): number {
  if (step <= 0) return 0;
  return step - (Math.max(0, pulled) % step);
}

export function isIncenseActive(until: Date | null, now: Date): boolean {
  return until !== null && until > now;
}

/** Fin du boost après activation : part de maintenant, ou prolonge celui en cours. */
export function extendIncense(until: Date | null, now: Date, durationHours: number): Date {
  const start = isIncenseActive(until, now) ? until!.getTime() : now.getTime();
  return new Date(start + durationHours * 3_600_000);
}

/** Total des poids sous lequel on reste (crypto.randomInt refuse un écart ≥ 2^48). */
export const MAX_RATE_TOTAL = 2 ** 46;

/** Poids réduits proportionnellement si leur total dépasse `max` (une part non nulle le reste). */
export function fitRates(rates: RarityRates, max = MAX_RATE_TOTAL): RarityRates {
  const total = Object.values(rates).reduce((sum, w) => sum + w, 0);
  if (total <= max) return rates;
  const div = Math.ceil(total / max) * 2;
  return Object.fromEntries(Object.entries(rates).map(([r, w]) => [r, w > 0 ? Math.max(1, Math.round(w / div)) : 0])) as RarityRates;
}

/**
 * Règles de tirage sous Encens : les taux (déjà ceux du type, Impérial compris) boostés à partir de
 * boostFrom. boostRates multiplie les poids par au plus max(10 000, facteur) : ceux d'un type déjà
 * boosté sont d'abord réduits pour que le total reste sous MAX_RATE_TOTAL.
 */
export function incenseDrawRules(rules: DrawRules, settings: Pick<IncenseSettings, "rateBoost" | "boostFrom">): DrawRules {
  const base = fitRates(rules.rates, MAX_RATE_TOTAL / Math.max(10_000, settings.rateBoost));
  return { ...rules, rates: boostRates(base, settings.boostFrom, settings.rateBoost, rules.rarities) };
}

// Super Encens : réservé aux joueurs d'au moins `minPrestige` prestiges. Un est gagné tous les `every`
// Encens gagnés en tirant des cartes (rétroactif, sans compter les Encens donnés par l'admin). Il boost
// les raretés comme l'Encens et rend les boosters Divin et Apocalyptique plus fréquents.

export type SuperIncenseSettings = {
  /** Encens gagnés par Super Encens. */
  every: number;
  minPrestige: number;
  durationHours: number;
  /** Points de base (10 000 = ×1) : les cotes « 1 chance sur N » des drops sont divisées d'autant. */
  dropBoost: number;
};

/** Super Encens gagnés : un par tranche complète de `every` Encens gagnés. */
export function superIncenseEarned(pulled: number, step: number, every: number): number {
  return every > 0 ? Math.floor(incenseEarned(pulled, step) / every) : 0;
}

/** Super Encens encore à activer ; toujours 0 sous le prestige requis. */
export function superIncenseAvailable(
  pulled: number,
  step: number,
  every: number,
  used: number,
  bonus: number,
  prestige: number,
  minPrestige: number,
): number {
  if (prestige < minPrestige) return 0;
  return Math.max(0, superIncenseEarned(pulled, step, every) + bonus - used);
}

/** Bonus admin qui amène les Super Encens disponibles exactement à `target` (≥ 0). */
export function superIncenseBonusFor(pulled: number, step: number, every: number, used: number, target: number): number {
  return target - superIncenseEarned(pulled, step, every) + used;
}

/** Encens à gagner encore avant le prochain Super Encens. */
export function incenseToNextSuper(pulled: number, step: number, every: number): number {
  if (every <= 0) return 0;
  return every - (incenseEarned(pulled, step) % every);
}

/** Cote « 1 chance sur N » rendue plus fréquente par `boost` points de base ; 0 (jamais) reste 0. */
export function boostOdds(odds: number, boost: number): number {
  if (odds <= 0) return 0;
  return Math.max(1, Math.round((odds * 10_000) / Math.max(10_000, boost)));
}

/** Règles de tirage sous Super Encens : raretés comme l'Encens, et drops Divin / Apocalyptique boostés. */
export function superIncenseDrawRules(
  rules: DrawRules,
  incense: Pick<IncenseSettings, "rateBoost" | "boostFrom">,
  settings: Pick<SuperIncenseSettings, "dropBoost">,
): DrawRules {
  const boosted = incenseDrawRules(rules, incense);
  return { ...boosted, divineOdds: boostOdds(rules.divineOdds, settings.dropBoost), apocalypseOdds: boostOdds(rules.apocalypseOdds, settings.dropBoost) };
}
