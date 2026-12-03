// Sceaux de libération (refonte du prestige) : un sceau rend une carte Prestige dormante du joueur cessible pour de bon
// (RELEASED) tant qu'il la garde. Chez un nouveau propriétaire, elle redevient dormante (déclencheur
// usercard_copy_state et moveCopy). Client injecté (serveur ou tests) ; une seule transaction sous le verrou du joueur.
//
// Pas de ligne CoinTransaction : un sceau n'est pas un Zeni. Le compteur User.releaseSeals (CHECK >= 0) ne descend
// que par une écriture conditionnelle, et la libération est annulée avec lui.
import type { PrismaClient } from "@/generated/prisma/client";
import { accountRefusal, lockPlayer } from "./prestige-core";

export type ReleaseErrorCode = "NO_USER" | "GUEST" | "BANNED" | "FROZEN" | "NOT_DORMANT" | "NO_SEAL";

export class ReleaseError extends Error {
  constructor(readonly code: ReleaseErrorCode) {
    super(code);
  }
}

const TX = { maxWait: 10_000, timeout: 15_000 };

/**
 * Libère une carte Prestige dormante du joueur contre un sceau. Renvoie les sceaux qui lui restent.
 * NOT_DORMANT : l'exemplaire n'est pas à lui, ou n'est pas dormant (active, déjà libérée, gravée, ordinaire).
 * NO_SEAL : plus aucun sceau ; l'exception annule la libération déjà écrite.
 */
export async function releaseCopyWith(db: PrismaClient, input: { userId: string; userCardId: string }): Promise<{ seals: number }> {
  const { userId, userCardId } = input;
  return db.$transaction(async (tx) => {
    // Verrou du joueur : deux libérations simultanées passent l'une après l'autre et ne dépensent jamais le même sceau
    const user = await lockPlayer(tx, userId);
    if (!user) throw new ReleaseError("NO_USER");
    const refusal = accountRefusal(user);
    if (refusal) throw new ReleaseError(refusal);

    // Propriété et état dans la même écriture : aucune ligne, rien n'a bougé. Une carte en combat ou en expédition
    // peut être libérée (une dormante n'est jamais en vente ni au casino : CHECK UserCard_trade_state_check).
    const released = await tx.userCard.updateMany({
      where: { id: userCardId, ownerId: userId, tradeState: "DORMANT" },
      data: { tradeState: "RELEASED" },
    });
    if (released.count !== 1) throw new ReleaseError("NOT_DORMANT");

    const paid = await tx.user.updateMany({ where: { id: userId, releaseSeals: { gt: 0 } }, data: { releaseSeals: { decrement: 1 } } });
    if (paid.count !== 1) throw new ReleaseError("NO_SEAL");

    const { releaseSeals } = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { releaseSeals: true } });
    return { seals: releaseSeals };
  }, TX);
}
