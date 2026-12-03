import type { ZeniTier } from "./zeni";

// Réglages du prestige (GameSetting prestige.*), réunis pour le cœur serveur et les écrans.

export type PrestigeRules = {
  enabled: boolean;
  /** Cartes distinctes publiées exigées par rareté (0 ou absent : la rareté ne compte pas ; plafonné aux publiées). */
  requiredCount: Record<string, number>;
  /** Améliorations d'un passage : une ordinaire devient carte Prestige (niveau 1), une Prestige ou une gravée monte d'un niveau. */
  upgradeSlots: number;
  /** Cartes Prestige actives au plus, choisies au passage (cessibles) ; les autres dorment jusqu'au passage suivant. */
  activeSlots: number;
  /** Sceaux de libération donnés par chaque passage. */
  releaseSealsPerPass: number;
  minDaysBetween: number;
  /** Exemplaires ordinaires au plus au moment du passage (au-delà : recycler d'abord ses doublons). */
  maxCopies: number;
  heritageMax: number;
  consecrateMinOwnCycles: number;
  zeniTiers: ZeniTier[];
  zeniCap: number;
  /** Une gravée recyclée seule, depuis sa ligne d'exemplaire, vaut ce multiple de sa rareté. */
  recycleMultiplier: number;
};

const DAY_MS = 24 * 3_600_000;

/** Fin du délai entre deux passages, ou null si le joueur peut passer maintenant. */
export function nextRebirthAt(prestigedAt: Date | null, minDaysBetween: number, now: Date): Date | null {
  if (!prestigedAt || minDaysBetween <= 0) return null;
  const at = new Date(prestigedAt.getTime() + minDaysBetween * DAY_MS);
  return at > now ? at : null;
}
