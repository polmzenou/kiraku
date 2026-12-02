// Récompenses des succès : un succès débloqué d'un rang récompensé se réclame une fois. Le client transactionnel est
// injecté (tests sur base). Sous le verrou du joueur, un UPDATE conditionnel ("claimedAt" IS NULL … RETURNING) ne
// rend que les succès vraiment pris par cet appel : deux onglets ne paient jamais deux fois.
import type { PrismaClient } from "@/generated/prisma/client";
import { sumRewards, type AchievementReward } from "@/lib/achievements/rewards";
import { isRewardableKind } from "@/lib/boosters/types";
import { applyEntries } from "../economy/ledger";
import { grantBoosters } from "../economy/credits";
import type { LotGrant } from "../economy/lots";
import { lockPlayers } from "../social/lock";

export type AchievementClaimErrorCode = "NO_USER" | "BANNED" | "NOTHING" | "NO_BOOSTER_TYPE";

export class AchievementClaimError extends Error {
  constructor(readonly code: AchievementClaimErrorCode) {
    super(code);
  }
}

const TX = { maxWait: 10_000, timeout: 20_000 };

/**
 * Réclame les succès `rewards` (clé → récompense de son rang, déjà filtrés : actifs et récompensés). Ceux qui ne
 * sont pas débloqués ou déjà réclamés sont ignorés ; aucun de pris : NOTHING. Une ligne CoinTransaction par succès
 * (refId = clé), un seul mouvement de solde, et les boosters du type `boosterSlug` en crédits à ouvrir.
 */
export async function claimAchievementsWith(
  db: PrismaClient,
  input: { userId: string; rewards: ReadonlyMap<string, AchievementReward>; boosterSlug: string; now: Date },
): Promise<{ claimed: string[]; grant: LotGrant }> {
  const keys = [...input.rewards.keys()].sort();
  if (keys.length === 0) throw new AchievementClaimError("NOTHING");
  return db.$transaction(async (tx) => {
    const player = (await lockPlayers(tx, [input.userId])).get(input.userId);
    if (!player) throw new AchievementClaimError("NO_USER");
    if (player.bannedAt) throw new AchievementClaimError("BANNED");

    // Type des boosters donnés, vérifié avant toute écriture : un slug mal réglé n'enlève rien au joueur
    const wantsBoosters = keys.some((k) => (input.rewards.get(k)?.boosters ?? 0) > 0);
    const type = wantsBoosters ? await tx.boosterType.findUnique({ where: { slug: input.boosterSlug }, select: { id: true, kind: true } }) : null;
    if (wantsBoosters && (!type || !isRewardableKind(type.kind))) throw new AchievementClaimError("NO_BOOSTER_TYPE");

    const rows = await tx.$queryRaw<{ key: string }[]>`
      UPDATE "UserAchievement" SET "claimedAt" = ${input.now}
      WHERE "userId" = ${input.userId} AND key = ANY(${keys}) AND "claimedAt" IS NULL
      RETURNING key`;
    const claimed = rows.map((r) => r.key).sort();
    if (claimed.length === 0) throw new AchievementClaimError("NOTHING");

    const paid = claimed.map((key) => ({ key, reward: input.rewards.get(key)! }));
    const total = sumRewards(paid.map((p) => p.reward));
    const entries = paid.filter((p) => p.reward.zeni > 0).map((p) => ({ amount: p.reward.zeni, reason: "ACHIEVEMENT" as const, refId: p.key }));
    const coins = entries.length > 0 ? await applyEntries(tx, input.userId, entries, input.now) : null;
    if (total.boosters > 0 && type) await grantBoosters(tx, input.userId, type.id, total.boosters);

    return {
      claimed,
      grant: {
        zeni: total.zeni,
        boosters: total.boosters > 0 && type ? [{ boosterTypeId: type.id, count: total.boosters }] : [],
        sealedIds: [],
        cards: [],
        coins,
      },
    };
  }, TX);
}
