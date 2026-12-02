// Activation d'un Encens. Le client Prisma est injecté (serveur ou test de concurrence) : pas de
// server/db.ts ici. Les Encens disponibles sont recalculés sous le verrou du joueur.
import type { PrismaClient } from "@/generated/prisma/client";
import { extendIncense, incenseAvailable, superIncenseAvailable, type IncenseSettings, type SuperIncenseSettings } from "@/lib/boosters/incense";
import type { PulledLoaders } from "@/lib/boosters/pulled-tally";
import type { Tx } from "../social/lock";

export type IncenseErrorCode = "NO_USER" | "BANNED" | "NO_INCENSE" | "NO_PRESTIGE";

export class IncenseError extends Error {
  constructor(readonly code: IncenseErrorCode) {
    super(code);
  }
}

/** Cartes tirées en boosters depuis le début, doublons compris (ne baisse ni à la vente ni au recyclage). */
export async function cardsPulled(db: PrismaClient | Tx, userId: string): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT COALESCE(SUM(cardinality("catalogCardIds")), 0)::int AS n
    FROM "BoosterOpening" WHERE "userId" = ${userId}`;
  return row?.n ?? 0;
}

/** Même somme, coupée à une date : lectures du compteur en cache de l'affichage (lib/boosters/pulled-tally.ts). */
export function cardsPulledLoaders(db: PrismaClient): PulledLoaders {
  return {
    split: async (userId, cutoff) => {
      const [row] = await db.$queryRaw<{ before: number; since: number }[]>`
        SELECT COALESCE(SUM(cardinality("catalogCardIds")) FILTER (WHERE "createdAt" < ${cutoff}), 0)::int AS before,
               COALESCE(SUM(cardinality("catalogCardIds")) FILTER (WHERE "createdAt" >= ${cutoff}), 0)::int AS since
        FROM "BoosterOpening" WHERE "userId" = ${userId}`;
      return { before: row?.before ?? 0, since: row?.since ?? 0 };
    },
    since: async (userId, cutoff) => {
      const [row] = await db.$queryRaw<{ n: number }[]>`
        SELECT COALESCE(SUM(cardinality("catalogCardIds")), 0)::int AS n
        FROM "BoosterOpening" WHERE "userId" = ${userId} AND "createdAt" >= ${cutoff}`;
      return row?.n ?? 0;
    },
  };
}

export type IncenseActivation = { until: Date; available: number };

/** Consomme un Encens et lance (ou prolonge) le boost ; deux clics simultanés n'en consomment pas deux. */
export async function activateIncenseWith(
  db: PrismaClient,
  userId: string,
  settings: Pick<IncenseSettings, "cardStep" | "durationHours">,
  now = new Date(),
): Promise<IncenseActivation> {
  return db.$transaction(async (tx) => {
    const [user] = await tx.$queryRaw<{ incenseUsed: number; incenseBonus: number; incenseUntil: Date | null; bannedAt: Date | null }[]>`
      SELECT "incenseUsed", "incenseBonus", "incenseUntil", "bannedAt" FROM "User" WHERE id = ${userId} FOR UPDATE`;
    if (!user) throw new IncenseError("NO_USER");
    if (user.bannedAt) throw new IncenseError("BANNED");

    const available = incenseAvailable(await cardsPulled(tx, userId), settings.cardStep, user.incenseUsed, user.incenseBonus);
    if (available < 1) throw new IncenseError("NO_INCENSE");

    const until = extendIncense(user.incenseUntil, now, settings.durationHours);
    await tx.user.update({
      where: { id: userId },
      data: { incenseUsed: user.incenseUsed + 1, incenseUntil: until },
      select: { id: true },
    });
    return { until, available: available - 1 };
  });
}

/**
 * Consomme un Super Encens et lance (ou prolonge) son boost. Le prestige est relu sous le même verrou :
 * un joueur sous incense.super.minPrestige n'en a jamais, quel que soit son compteur.
 */
export async function activateSuperIncenseWith(
  db: PrismaClient,
  userId: string,
  settings: Pick<IncenseSettings, "cardStep"> & Pick<SuperIncenseSettings, "every" | "minPrestige" | "durationHours">,
  now = new Date(),
): Promise<IncenseActivation> {
  return db.$transaction(async (tx) => {
    const [user] = await tx.$queryRaw<
      { superIncenseUsed: number; superIncenseBonus: number; superIncenseUntil: Date | null; prestige: number; bannedAt: Date | null }[]
    >`
      SELECT "superIncenseUsed", "superIncenseBonus", "superIncenseUntil", prestige, "bannedAt" FROM "User" WHERE id = ${userId} FOR UPDATE`;
    if (!user) throw new IncenseError("NO_USER");
    if (user.bannedAt) throw new IncenseError("BANNED");
    if (user.prestige < settings.minPrestige) throw new IncenseError("NO_PRESTIGE");

    const available = superIncenseAvailable(
      await cardsPulled(tx, userId),
      settings.cardStep,
      settings.every,
      user.superIncenseUsed,
      user.superIncenseBonus,
      user.prestige,
      settings.minPrestige,
    );
    if (available < 1) throw new IncenseError("NO_INCENSE");

    const until = extendIncense(user.superIncenseUntil, now, settings.durationHours);
    await tx.user.update({
      where: { id: userId },
      data: { superIncenseUsed: user.superIncenseUsed + 1, superIncenseUntil: until },
      select: { id: true },
    });
    return { until, available: available - 1 };
  });
}
