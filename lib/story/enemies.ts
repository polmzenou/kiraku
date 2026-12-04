import { botRarities } from "@/lib/battle/bot";
import type { Rarity } from "@/lib/catalog/rarity";
import type { StoryFightKind } from "./types";

// Ennemis d'un point de combat de l'histoire. Les personnages d'anime restent des invocations muettes : le
// monde choisit seulement de quels univers ils viennent et dans quelle fourchette de raretés.

export type EnemySource = {
  enemyUniverseIds: readonly string[];
  enemyMinRarity?: string | null;
  enemyMaxRarity: string | null;
  botMistakePct?: number | null;
};

export type EnemyPlan = {
  kind: StoryFightKind;
  /** Univers d'où viennent les cartes (vide = tous). */
  universeIds: string[];
  minRarity: Rarity | null;
  maxRarity: Rarity | null;
  /** Équipe fixe du boss (ids de Card), sinon tirée. */
  fixedCardIds: string[];
  /** Précision du bot : pourcentage d'erreurs de la partie. */
  mistakePct: number;
};

/** Réglages du point, sinon ceux du monde ; l'élite et le boss jouent plus juste que le bot de base. */
export function enemyPlan(
  kind: StoryFightKind,
  world: EnemySource,
  node: EnemySource & { bossCardIds?: readonly string[] },
  baseMistakePct: number,
): EnemyPlan {
  const base = world.botMistakePct ?? baseMistakePct;
  const mistakePct = kind === "BOSS" ? Math.round(base / 4) : kind === "ELITE" ? Math.round(base / 2) : base;
  return {
    kind,
    universeIds: [...(node.enemyUniverseIds.length > 0 ? node.enemyUniverseIds : world.enemyUniverseIds)],
    minRarity: world.enemyMinRarity ?? null,
    maxRarity: node.enemyMaxRarity ?? world.enemyMaxRarity ?? null,
    fixedCardIds: kind === "BOSS" ? [...(node.bossCardIds ?? [])] : [],
    mistakePct,
  };
}

const clamp = (r: Rarity, order: readonly Rarity[], min: Rarity | null, max: Rarity | null): Rarity => {
  let i = order.indexOf(r);
  if (i < 0) return r;
  const lo = min ? order.indexOf(min) : -1;
  const hi = max ? order.indexOf(max) : -1;
  if (lo >= 0 && i < lo) i = lo;
  if (hi >= 0 && i > hi) i = hi;
  return order[i];
};

/**
 * Raretés permises dans l'équipe du joueur : la même fourchette que les ennemis (rareté minimale du monde, maximale
 * du point sinon du monde), dans l'ordre des raretés. Une borne inconnue est ignorée, comme pour les ennemis ;
 * null = aucune borne, toute carte est permise.
 */
export function teamRarities(plan: Pick<EnemyPlan, "minRarity" | "maxRarity">, order: readonly Rarity[]): Rarity[] | null {
  const lo = plan.minRarity ? order.indexOf(plan.minRarity) : -1;
  const hi = plan.maxRarity ? order.indexOf(plan.maxRarity) : -1;
  if (lo < 0 && hi < 0) return null;
  return order.slice(Math.max(lo, 0), hi < 0 ? order.length : hi + 1);
}

/**
 * Rareté de chaque ennemi, d'après l'équipe du joueur : un combat suit la règle du bot (montée au hasard),
 * l'élite monte toujours d'un cran, le boss vise la rareté maximale du monde (sinon un cran au-dessus).
 * Toujours bornée par la fourchette du monde.
 */
export function enemyRarities(
  player: readonly Rarity[],
  plan: Pick<EnemyPlan, "kind" | "minRarity" | "maxRarity">,
  order: readonly Rarity[],
  rng: (max: number) => number,
  upgradePct: number,
): Rarity[] {
  const up = (r: Rarity) => {
    const i = order.indexOf(r);
    return i >= 0 && i < order.length - 1 ? order[i + 1] : r;
  };
  const wanted =
    plan.kind === "COMBAT"
      ? botRarities(player, rng, upgradePct, order)
      : plan.kind === "ELITE"
        ? player.map(up)
        : player.map((r) => plan.maxRarity ?? up(r));
  return wanted.map((r) => clamp(r, order, plan.minRarity, plan.maxRarity));
}
