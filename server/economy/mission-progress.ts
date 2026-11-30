// Progression des missions, dérivée des journaux existants (ouvertures, découvertes, Zeni,
// cadeaux, amitiés) : aucun compteur à tenir à jour dans les chemins chauds, et la progression
// recalculée sous verrou au moment de réclamer est forcément la vraie. Client injecté.
import type { Prisma } from "@/generated/prisma/client";
import { rarityKeyOrder } from "@/lib/catalog/definitions";
import type { Rarity } from "@/lib/catalog/rarity";
import { raritiesFrom, SPEND_REASONS, type MissionMetric } from "@/lib/economy/missions";
import type { PeriodWindow } from "@/lib/economy/period";

type Db = Prisma.TransactionClient;

export type Measure = { metric: MissionMetric; rarity: Rarity | null };

/** Valeur atteinte par le joueur pour `measure` dans la fenêtre [start, end[. */
export async function measureProgress(db: Db, userId: string, measure: Measure, window: PeriodWindow): Promise<number> {
  const createdAt = { gte: window.start, lt: window.end };
  switch (measure.metric) {
    case "VISIT":
      return 1;
    case "OPEN_BOOSTERS":
      return db.boosterOpening.count({ where: { userId, createdAt } });
    case "PULL_RARITY": {
      // Ordre du registre : « Mythique ou mieux » compte aussi les BR, de même rang
      const registry = rarityKeyOrder(await db.rarityDefinition.findMany({ select: { key: true, sortOrder: true } }));
      const wanted = raritiesFrom(measure.rarity ?? "COMMON", registry);
      // Cartes tirées (ids de Card gardés par chaque ouverture, même après recyclage ou vente)
      const [row] = await db.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n
        FROM "BoosterOpening" o
        CROSS JOIN LATERAL unnest(o."catalogCardIds") AS pulled(card_id)
        JOIN "Card" c ON c.id = pulled.card_id
        WHERE o."userId" = ${userId} AND o."createdAt" >= ${window.start} AND o."createdAt" < ${window.end}
          AND c."rarityKey" = ANY(${wanted})`;
      return Number(row?.n ?? 0);
    }
    case "DISCOVER_CARDS":
      // Découvertes, et pour un joueur au prestige 1 ou plus les cartes retrouvées dans son cycle en cours ; les
      // cartes importées de Kyara ne comptent pas (l'import ne pose jamais regainedAt)
      return db.discovery.count({ where: { userId, OR: [{ createdAt, imported: false }, { regainedAt: createdAt }] } });
    case "RECYCLE_ZENI": {
      const agg = await db.coinTransaction.aggregate({ where: { userId, reason: "DISSOLVE", createdAt }, _sum: { amount: true } });
      return agg._sum.amount ?? 0;
    }
    case "SPEND_ZENI": {
      const agg = await db.coinTransaction.aggregate({
        where: { userId, reason: { in: [...SPEND_REASONS] }, amount: { lt: 0 }, createdAt },
        _sum: { amount: true },
      });
      return Math.abs(agg._sum.amount ?? 0) + (await marketSpend(db, userId, window));
    }
    case "SEND_GIFTS":
      return db.gift.count({ where: { senderId: userId, createdAt } });
    case "ADD_FRIENDS":
      return db.friendship.count({
        where: { status: "ACCEPTED", acceptedAt: createdAt, OR: [{ requesterId: userId }, { addresseeId: userId }] },
      });
  }
}

/**
 * Zeni payés sur le marché par `userId`, comptés quand l'achat devient définitif : avis de recherche remplis
 * (date du remplissage, prix de l'avis) et ventes remportées, achat immédiat compris (date de clôture, prix final).
 * Le journal ne les voit pas : l'acheteur n'y a que le séquestre (ORDER_HOLD, BID_HOLD), posé à la publication ou à
 * la mise et rendu si l'avis est annulé, échu ou la mise dépassée. Sans fenêtre : depuis toujours (succès).
 */
export async function marketSpend(db: Pick<Db, "buyOrder" | "auction">, userId: string, window?: PeriodWindow): Promise<number> {
  const within = window ? { gte: window.start, lt: window.end } : undefined;
  const orders = await db.buyOrder.aggregate({
    where: { buyerId: userId, status: "FILLED", ...(within && { filledAt: within }) },
    _sum: { price: true },
  });
  const won = await db.auction.aggregate({
    where: { currentBidderId: userId, status: "SOLD", ...(within && { settledAt: within }) },
    _sum: { finalPrice: true },
  });
  return (orders._sum.price ?? 0) + (won._sum.finalPrice ?? 0);
}
