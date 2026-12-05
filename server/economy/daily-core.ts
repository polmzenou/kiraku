// Récompense quotidienne (page Missions) : des Zeni une fois par jour de jeu, de minuit à minuit à l'heure du jeu.
// Réclamer : verrou User → ligne DAILY du jour relue sous ce verrou → crédit avec sa ligne CoinTransaction, dans
// la même transaction. Les succès « Réclamer la récompense quotidienne » comptent ces lignes (jours distincts et
// plus longue série, server/achievements/stats-core.ts). Client Prisma injecté (serveur ou test).
import type { PrismaClient } from "@/generated/prisma/client";
import { periodWindow, type PeriodWindow } from "@/lib/economy/period";
import { lockPlayers } from "../social/lock";
import { credit } from "./ledger";

export type DailyErrorCode = "NO_USER" | "BANNED" | "DISABLED" | "ALREADY_CLAIMED";

export class DailyError extends Error {
  constructor(readonly code: DailyErrorCode) {
    super(code);
  }
}

const TX = { maxWait: 10_000, timeout: 20_000 };

type Reader = Pick<PrismaClient, "coinTransaction">;

/** Référence d'une récompense quotidienne dans le journal : le jour de jeu qu'elle paie. */
export const dailyRefId = (window: PeriodWindow) => `daily:${window.key}`;

async function claimedIn(db: Reader, userId: string, window: PeriodWindow): Promise<boolean> {
  const row = await db.coinTransaction.findFirst({
    where: { userId, reason: "DAILY", createdAt: { gte: window.start, lt: window.end } },
    select: { id: true },
  });
  return row !== null;
}

export type DailyStatus = { claimed: boolean; /** Prochaine récompense : minuit à l'heure du jeu. */ endsAt: Date };

/** Récompense du jour déjà prise ou non (lecture sans verrou, pour l'affichage). */
export async function dailyStatusWith(db: Reader, userId: string, now: Date, timeZone: string): Promise<DailyStatus> {
  const window = periodWindow("DAILY", now, timeZone);
  return { claimed: await claimedIn(db, userId, window), endsAt: window.end };
}

/** Verse la récompense du jour ; DailyError ALREADY_CLAIMED si elle est déjà prise (autre onglet, double clic). */
export async function claimDailyWith(
  db: PrismaClient,
  input: { userId: string; now: Date; timeZone: string; zeni: number },
): Promise<{ zeni: number; coins: number }> {
  if (!Number.isInteger(input.zeni) || input.zeni <= 0) throw new DailyError("DISABLED");
  return db.$transaction(async (tx) => {
    // Verrou du joueur : deux réclamations simultanées passent l'une après l'autre, la seconde voit la première
    const player = (await lockPlayers(tx, [input.userId])).get(input.userId);
    if (!player) throw new DailyError("NO_USER");
    if (player.bannedAt) throw new DailyError("BANNED");
    const window = periodWindow("DAILY", input.now, input.timeZone);
    if (await claimedIn(tx, input.userId, window)) throw new DailyError("ALREADY_CLAIMED");
    const coins = await credit(tx, { userId: input.userId, amount: input.zeni, reason: "DAILY", refId: dailyRefId(window), now: input.now });
    return { zeni: input.zeni, coins };
  }, TX);
}
