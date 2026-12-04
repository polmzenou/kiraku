import type { SettingValue } from "@/lib/settings/defaults";
import type { AchievementRank } from "./catalog";

// Récompenses des succès (réglage achievements.rewards) : Zeni et boosters du type achievements.rewardBoosterSlug,
// selon le rang. Les rangs absents ou à zéro ne donnent rien (gris et vert par défaut). Pur : testable sans base.

export type AchievementRewards = SettingValue<"achievements.rewards">;
export type AchievementReward = { zeni: number; boosters: number };

/** Récompense d'un rang ; null s'il ne donne rien. */
export function rewardFor(rank: AchievementRank, rewards: AchievementRewards): AchievementReward | null {
  const r = rewards[String(rank) as keyof AchievementRewards];
  if (!r || (r.zeni <= 0 && r.boosters <= 0)) return null;
  return { zeni: r.zeni, boosters: r.boosters };
}

/** Somme de plusieurs récompenses. */
export function sumRewards(list: readonly AchievementReward[]): AchievementReward {
  return list.reduce((acc, r) => ({ zeni: acc.zeni + r.zeni, boosters: acc.boosters + r.boosters }), { zeni: 0, boosters: 0 });
}
