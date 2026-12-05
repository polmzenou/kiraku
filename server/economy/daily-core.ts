// Récompense quotidienne (page Missions) : un palier par jour d'affilée, de minuit à minuit à l'heure du jeu.
// Réclamer : verrou User → lignes DAILY d'hier et d'aujourd'hui relues sous ce verrou → palier du jour et bonus de
// série → Zeni (ligne DAILY du journal, qui porte jour du cycle et série) et boosters, dans la même transaction. Les
// succès « Réclamer la récompense quotidienne » comptent ces lignes (server/achievements/stats-core.ts). Client
// Prisma injecté (serveur ou test).
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { isRewardableKind } from "@/lib/boosters/types";
import { dailyBonusPct, dailyPlan, dailyRefId, dailyZeni, readDailyRef, type DailyBonus, type DailyMark, type DailyPlan, type DailyTier } from "@/lib/economy/daily";
import { periodWindow, type PeriodWindow } from "@/lib/economy/period";
import { lockPlayers } from "../social/lock";
import { grantBoosters } from "./credits";
import { credit } from "./ledger";

export type DailyErrorCode = "NO_USER" | "BANNED" | "DISABLED" | "ALREADY_CLAIMED";

export class DailyError extends Error {
  constructor(readonly code: DailyErrorCode) {
    super(code);
  }
}

const TX = { maxWait: 10_000, timeout: 20_000 };

type Reader = Pick<PrismaClient, "coinTransaction"> | Pick<Prisma.TransactionClient, "coinTransaction">;

/** Jour de jeu d'hier et d'aujourd'hui (fuseau du jeu, changements d'heure compris). */
function windows(now: Date, timeZone: string): { today: PeriodWindow; yesterday: PeriodWindow } {
  const today = periodWindow("DAILY", now, timeZone);
  return { today, yesterday: periodWindow("DAILY", new Date(today.start.getTime() - 1), timeZone) };
}

/** Lignes DAILY d'hier et d'aujourd'hui : il n'en faut pas plus pour savoir où reprend la série. */
async function readMarks(db: Reader, userId: string, w: { today: PeriodWindow; yesterday: PeriodWindow }): Promise<{ today: DailyMark | null; yesterday: DailyMark | null }> {
  const rows = await db.coinTransaction.findMany({
    where: { userId, reason: "DAILY", createdAt: { gte: w.yesterday.start, lt: w.today.end } },
    orderBy: { createdAt: "desc" },
    select: { refId: true, createdAt: true },
  });
  const today = rows.find((r) => r.createdAt >= w.today.start);
  const yesterday = rows.find((r) => r.createdAt < w.today.start);
  return { today: today ? readDailyRef(today.refId) : null, yesterday: yesterday ? readDailyRef(yesterday.refId) : null };
}

export type DailyStatus = DailyPlan & { /** Bonus de Zeni de la série, en %. */ bonusPct: number; /** Fin du jour de jeu : minuit à l'heure du jeu. */ endsAt: Date };

/** Où en est la série du joueur (lecture sans verrou, pour l'affichage et la pastille). */
export async function dailyStatusWith(db: Reader, userId: string, now: Date, timeZone: string, rules: { cycle: number; bonus: DailyBonus }): Promise<DailyStatus> {
  const w = windows(now, timeZone);
  const plan = dailyPlan(await readMarks(db, userId, w), rules.cycle);
  return { ...plan, bonusPct: dailyBonusPct(plan.strike, rules.bonus), endsAt: w.today.end };
}

export type DailyGrant = DailyMark & { zeni: number; bonusPct: number; boosters: number };

/** Verse le palier du jour ; DailyError ALREADY_CLAIMED s'il est déjà pris (autre onglet, double clic). */
export async function claimDailyWith(
  db: PrismaClient,
  input: { userId: string; now: Date; timeZone: string; tiers: readonly DailyTier[]; bonus: DailyBonus },
): Promise<DailyGrant> {
  if (input.tiers.length === 0) throw new DailyError("DISABLED");
  return db.$transaction(async (tx) => {
    // Verrou du joueur : deux réclamations simultanées passent l'une après l'autre, la seconde voit la première
    const player = (await lockPlayers(tx, [input.userId])).get(input.userId);
    if (!player) throw new DailyError("NO_USER");
    if (player.bannedAt) throw new DailyError("BANNED");
    const w = windows(input.now, input.timeZone);
    const plan = dailyPlan(await readMarks(tx, input.userId, w), input.tiers.length);
    if (plan.claimedToday) throw new DailyError("ALREADY_CLAIMED");
    const tier = input.tiers[plan.day - 1];
    const bonusPct = dailyBonusPct(plan.strike, input.bonus);
    const zeni = dailyZeni(tier.zeni, bonusPct);
    const mark = { day: plan.day, strike: plan.strike };
    await credit(tx, { userId: input.userId, amount: zeni, reason: "DAILY", refId: dailyRefId(w.today.key, mark), now: input.now });

    let boosters = 0;
    if (tier.boosters.length > 0) {
      const types = await tx.boosterType.findMany({ where: { slug: { in: tier.boosters.map((b) => b.slug) } }, select: { id: true, slug: true, kind: true } });
      const typeOf = new Map(types.map((t) => [t.slug, t]));
      for (const line of tier.boosters) {
        const type = typeOf.get(line.slug);
        // Booster supprimé ou devenu scellé : le reste du jour est versé quand même
        if (!type || !isRewardableKind(type.kind)) {
          console.warn(`[quotidien] booster du jour ${plan.day} introuvable ou scellé : ${line.slug}`);
          continue;
        }
        await grantBoosters(tx, input.userId, type.id, line.count);
        boosters += line.count;
      }
    }
    return { ...mark, zeni, bonusPct, boosters };
  }, TX);
}
