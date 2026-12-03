import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { TRADABLE_COPY } from "@/lib/collection/copies";
import { prisma } from "../db";
import { playerRefSelect, toPlayerRef, type PlayerRef } from "../profile/decor";

// Joueurs qui possèdent une carte, pour la fiche wiki (« Ils possèdent… »). Même règle que le profil
// (lib/collection/visibility.ts) : on ne liste que ceux dont la collection est visible par le lecteur,
// jamais un invité, un banni, un compte gelé ni un joueur bloqué dans un sens ou dans l'autre.
// Refonte du prestige : « qui l'a » ne retient que les joueurs qui peuvent la céder (un exemplaire en collection qui
// n'est pas une carte Prestige dormante) ; ceux qui ne l'ont qu'en dormante sont listés à part, sans échange possible.

const FRIENDS_MAX = 50;
const OTHERS_MAX = 24;
const DORMANT_MAX = 24;

export type CardOwners = {
  friends: PlayerRef[];
  others: PlayerRef[];
  othersTotal: number;
  /** Joueurs qui ne l'ont qu'en carte Prestige dormante (amis et autres, mêmes règles de visibilité). */
  dormant: PlayerRef[];
  dormantTotal: number;
};

export async function getCardOwners(viewerId: string | null, cardId: string): Promise<CardOwners> {
  const visible: Prisma.UserWhereInput = {
    isGuest: false,
    bannedAt: null,
    deletionRequestedAt: null,
    anonymizedAt: null,
    showCollection: true,
    ...(viewerId
      ? {
          id: { not: viewerId },
          blocking: { none: { blockedId: viewerId } },
          blockedBy: { none: { blockerId: viewerId } },
        }
      : {}),
  };
  // Un exemplaire qu'il peut céder : en collection, et pas une carte Prestige dormante (même règle que l'échange)
  const tradableCopy = { cardId, status: "COLLECTION", ...TRADABLE_COPY } as const satisfies Prisma.UserCardWhereInput;
  const common: Prisma.UserWhereInput = { ...visible, cards: { some: tradableCopy } };
  const friendOf = (id: string): Prisma.UserWhereInput => ({
    OR: [
      { sentFriends: { some: { addresseeId: id, status: "ACCEPTED" } } },
      { recvFriends: { some: { requesterId: id, status: "ACCEPTED" } } },
    ],
  });
  const othersWhere: Prisma.UserWhereInput = {
    AND: [common, { profileVisibility: "PUBLIC" }, ...(viewerId ? [{ NOT: friendOf(viewerId) }] : [])],
  };
  // Seulement des dormantes en collection : ni la liste d'échange, ni de bouton ; un ami voit aussi un profil réservé aux amis
  const dormantWhere: Prisma.UserWhereInput = {
    AND: [
      visible,
      { cards: { some: { cardId, status: "COLLECTION", tradeState: "DORMANT" } } },
      { cards: { none: tradableCopy } },
      viewerId
        ? { OR: [{ profileVisibility: "PUBLIC" }, { AND: [friendOf(viewerId), { profileVisibility: "FRIENDS" }] }] }
        : { profileVisibility: "PUBLIC" },
    ],
  };

  const [friends, others, othersTotal, dormant, dormantTotal] = await Promise.all([
    viewerId
      ? prisma.user.findMany({
          where: { AND: [common, friendOf(viewerId), { profileVisibility: { in: ["PUBLIC", "FRIENDS"] } }] },
          orderBy: { username: "asc" },
          take: FRIENDS_MAX,
          select: playerRefSelect,
        })
      : Promise.resolve([]),
    prisma.user.findMany({ where: othersWhere, orderBy: { username: "asc" }, take: OTHERS_MAX, select: playerRefSelect }),
    prisma.user.count({ where: othersWhere }),
    prisma.user.findMany({ where: dormantWhere, orderBy: { username: "asc" }, take: DORMANT_MAX, select: playerRefSelect }),
    prisma.user.count({ where: dormantWhere }),
  ]);
  return {
    friends: friends.map(toPlayerRef),
    others: others.map(toPlayerRef),
    othersTotal,
    dormant: dormant.map(toPlayerRef),
    dormantTotal,
  };
}
