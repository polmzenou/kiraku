import "server-only";
import { cache } from "react";
import { SEALED_KINDS } from "@/lib/boosters/draw";
import type { SealedDropView } from "@/lib/boosters/view";
import { LEDGER_PAGE, ledgerWhere, type CoinReason, type LedgerFilter } from "@/lib/economy/ledger-view";
import { missionDotCache } from "@/lib/economy/mission-dot";
import { prisma } from "../db";
import { getSetting } from "../settings";
import { dailyStatusWith } from "./daily-core";
import { playerMissionsWith } from "./missions-core";

// Lectures de l'économie pour les pages (hors transaction).

/** Boosters crédités du joueur, par type (seulement ceux qui en ont encore). Lu une fois par requête. */
export const getBoosterCredits = cache(async (userId: string): Promise<Map<string, number>> => {
  const rows = await prisma.boosterCredit.findMany({
    where: { userId, count: { gt: 0 } },
    select: { boosterTypeId: true, count: true },
  });
  return new Map(rows.map((r) => [r.boosterTypeId, r.count]));
});

/** Le joueur a déjà eu des boosters crédités de ce type : tout ouvert, sa ligne reste à 0. */
export async function hadBoosterCredit(userId: string, boosterTypeId: string): Promise<boolean> {
  const row = await prisma.boosterCredit.findUnique({
    where: { userId_boosterTypeId: { userId, boosterTypeId } },
    select: { count: true },
  });
  return row !== null;
}

/** Sachets scellés à ouvrir du joueur, du plus ancien au plus récent. Lu une fois par requête. */
export const getSealedDrops = cache(async (userId: string): Promise<SealedDropView[]> => {
  const rows = await prisma.sealedDrop.findMany({
    where: { ownerId: userId, openedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 50,
    select: { id: true, giftable: true, boosterType: { select: { slug: true } }, giver: { select: { username: true } } },
  });
  return rows.flatMap((r) => {
    const kind = SEALED_KINDS.find((k) => k === r.boosterType.slug);
    return kind ? [{ id: r.id, kind, giftable: r.giftable, giver: r.giver?.username ?? null }] : [];
  });
});

/** Boosters prestige / gravés à ouvrir du joueur, du plus ancien au plus récent. Lu une fois par requête. */
export const getSpecialBoosters = cache(async (userId: string) =>
  prisma.specialBooster.findMany({
    where: { ownerId: userId, openedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 50,
    select: { id: true, boosterTypeId: true, heritage: true, printing: true, serial: true },
  }),
);

export type LedgerRow = {
  id: string;
  amount: number;
  reason: CoinReason;
  refId: string | null;
  balanceAfter: number | null;
  createdAt: Date;
};

/** Historique des Zeni, du plus récent au plus ancien, par curseur (id de la dernière ligne lue). */
export async function listLedger(userId: string, filter: LedgerFilter, cursor: string | null) {
  // Le curseur doit être une ligne du joueur : sinon on repart du début
  const validCursor = cursor
    ? await prisma.coinTransaction.findFirst({ where: { id: cursor, userId }, select: { id: true } })
    : null;
  const rows = await prisma.coinTransaction.findMany({
    where: { userId, ...ledgerWhere(filter) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: LEDGER_PAGE + 1,
    ...(validCursor ? { cursor: { id: validCursor.id }, skip: 1 } : {}),
    select: { id: true, amount: true, reason: true, refId: true, balanceAfter: true, createdAt: true },
  });
  const items: LedgerRow[] = rows.slice(0, LEDGER_PAGE);
  return { items, nextCursor: rows.length > LEDGER_PAGE ? items[items.length - 1].id : null };
}

/** Totaux du joueur sur 30 jours : gagnés et dépensés. */
export async function ledgerTotals(userId: string, now = new Date()) {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const [earned, spent] = await Promise.all([
    prisma.coinTransaction.aggregate({ where: { userId, amount: { gt: 0 }, createdAt: { gte: since } }, _sum: { amount: true } }),
    prisma.coinTransaction.aggregate({ where: { userId, amount: { lt: 0 }, createdAt: { gte: since } }, _sum: { amount: true } }),
  ]);
  return { earned: earned._sum.amount ?? 0, spent: Math.abs(spent._sum.amount ?? 0) };
}

// En mémoire du processus, une entrée par joueur pour quelques secondes (lib/economy/mission-dot.ts) : l'en-tête
// recalculait toutes les missions à chaque rendu (en production : 250 545 parcours de Mission et 637 282 de
// RarityDefinition en un mois, presque 2 millions de comptes d'ouvertures par joueur).
// La récompense quotidienne pas encore prise allume aussi la pastille : elle se réclame sur la même page.
const missionDots = missionDotCache(async (userId) => {
  const [timeZone, missionsOn, dailyOn, tiers, bonus] = await Promise.all([
    getSetting("game.timeZone"),
    getSetting("missions.enabled"),
    getSetting("daily.enabled"),
    getSetting("daily.tiers"),
    getSetting("daily.bonus"),
  ]);
  const now = new Date();
  if (dailyOn && !(await dailyStatusWith(prisma, userId, now, timeZone, { cycle: tiers.length, bonus })).claimedToday) return true;
  return missionsOn && (await playerMissionsWith(prisma, userId, now, timeZone)).some((m) => m.state === "CLAIMABLE");
});

/**
 * Au moins une mission terminée mais pas encore réclamée, ou la récompense du jour pas encore prise (pastille de
 * la navigation). Joueur banni ou erreur de calcul : pas de pastille, la navigation ne doit jamais casser pour ça.
 */
export const hasClaimableMission = cache(async (userId: string): Promise<boolean> => {
  try {
    return await missionDots.get(userId);
  } catch (e) {
    console.error("[missions] pastille impossible", e);
    return false;
  }
});

/** Après une réclamation : l'en-tête rendu ensuite relit les missions du joueur (pastille éteinte tout de suite). */
export function forgetClaimableMission(userId: string): void {
  missionDots.forget(userId);
}
