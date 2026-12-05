import { slugSchema } from "@/lib/boosters/types";
import { z } from "@/lib/zod";

// Récompense quotidienne (page Missions, onglet « Récompense quotidienne ») : un cycle de jours. Chaque jour de jeu
// réclamé avance d'un palier ; après le dernier jour du cycle, le joueur gagne une série et repart au jour 1, avec un
// bonus sur les Zeni qui grandit à chaque série. Un jour manqué : retour au jour 1, série 0.
//
// L'état se lit dans le journal des Zeni : chaque réclamation écrit une ligne DAILY dont la référence porte le jour
// de jeu, le jour du cycle et la série (« daily:2026-12-05:3:1 »). Il suffit donc de relire la ligne d'hier pour
// savoir où reprendre, quelle que soit la longueur de la série. Les succès « Réclamer la récompense quotidienne »
// comptent ces mêmes lignes (jours distincts et plus longue suite). Logique pure.

export const MAX_DAILY_TIERS = 14;
export const MAX_DAILY_BOOSTER_LINES = 4;

/** Boosters d'un palier : un type et un nombre par ligne. */
export type DailyBoosterLine = { slug: string; count: number };

/** Palier d'un jour du cycle : des Zeni (au moins 1 : la ligne DAILY du journal marque le jour) et des boosters. */
export type DailyTier = { zeni: number; boosters: DailyBoosterLine[] };

export const dailyTiersSchema = z
  .array(
    z
      .object({
        zeni: z.number().int().min(1).max(100_000),
        boosters: z
          .array(z.object({ slug: slugSchema, count: z.number().int().min(1).max(100) }).strict())
          .max(MAX_DAILY_BOOSTER_LINES)
          // Un type par ligne : deux lignes du même booster s'écrivent en une
          .refine((lines) => new Set(lines.map((l) => l.slug)).size === lines.length, { message: "Duplicate booster" }),
      })
      .strict(),
  )
  .min(1)
  .max(MAX_DAILY_TIERS);

/**
 * Bonus de série sur les Zeni, en points de pourcentage : `first` à la première série, puis `step` de plus à chaque
 * série suivante (10, 15, 20…). `max` : plafond, 0 = aucun.
 */
export type DailyBonus = { first: number; step: number; max: number };

export const dailyBonusSchema = z
  .object({
    first: z.number().int().min(0).max(1_000),
    step: z.number().int().min(0).max(1_000),
    max: z.number().int().min(0).max(10_000),
  })
  .strict();

/** Bonus en % d'une série : 0 sans série, puis first, first + step… plafonné à `max` s'il est posé. */
export function dailyBonusPct(strike: number, bonus: DailyBonus): number {
  if (strike <= 0) return 0;
  const pct = bonus.first + (strike - 1) * bonus.step;
  return bonus.max > 0 ? Math.min(pct, bonus.max) : pct;
}

/** Zeni versés : base du palier plus le bonus de série, arrondis à l'unité (jamais moins que la base). */
export function dailyZeni(base: number, pct: number): number {
  return Math.max(base, Math.round((base * (100 + pct)) / 100));
}

/** Une réclamation lue dans le journal : jour du cycle et série au moment où elle a été prise. */
export type DailyMark = { day: number; strike: number };

const REF = /^daily:\d{4}-\d{2}-\d{2}(?::(\d{1,3}))?(?::(\d{1,5}))?$/;

/** Référence d'une récompense quotidienne dans le journal (« daily:2026-12-05:3:1 »). */
export const dailyRefId = (today: string, mark: DailyMark) => `daily:${today}:${mark.day}:${mark.strike}`;

/**
 * Jour et série d'une ligne DAILY. Les lignes d'avant les paliers (« daily:2026-12-05 », sans jour ni série) comptent
 * comme un jour 1 sans série ; une référence illisible aussi : on ne devine jamais une série plus longue.
 */
export function readDailyRef(refId: string | null): DailyMark {
  const m = refId ? REF.exec(refId) : null;
  const day = m?.[1] ? Number(m[1]) : 1;
  const strike = m?.[2] ? Number(m[2]) : 0;
  return { day: day >= 1 ? day : 1, strike };
}

export type DailyPlan = DailyMark & {
  /** Récompense du jour déjà prise : `day` et `strike` sont alors ceux pris aujourd'hui, sinon ceux à prendre. */
  claimedToday: boolean;
};

/**
 * Où en est le joueur, d'après sa ligne DAILY d'aujourd'hui (s'il a déjà réclamé) et celle d'hier (série en vie).
 * Après le dernier jour du cycle : jour 1 et une série de plus. Rien hier : jour 1, série 0. Un cycle raccourci dans
 * l'admin compte comme fini.
 */
export function dailyPlan(input: { today: DailyMark | null; yesterday: DailyMark | null }, cycle: number): DailyPlan {
  if (input.today) return { ...input.today, claimedToday: true };
  const y = input.yesterday;
  if (!y) return { day: 1, strike: 0, claimedToday: false };
  return y.day >= Math.max(1, Math.floor(cycle)) ? { day: 1, strike: y.strike + 1, claimedToday: false } : { day: y.day + 1, strike: y.strike, claimedToday: false };
}
