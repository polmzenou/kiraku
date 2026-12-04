// Boosters prestige / gravés (SpecialBooster) : don et retrait depuis /admin/boosters/garantis. Même chemin verrouillé
// que la fiche joueur : admin et joueur verrouillés, rôle revérifié, cadeau de l'équipe notifié, AdminLog. Client injecté.
import type { PrismaClient } from "@/generated/prisma/client";
import { cardsWithFreeSerial } from "@/lib/boosters/special";
import { printingSize } from "@/lib/prestige/printing";
import { parseSetting } from "@/lib/settings/defaults";
import { lockPlayers } from "../social/lock";
import { notifyingTransaction, type OnNotified } from "../social/notify";
import { writeAdminLog } from "./log";
import { AdminUserMutationError, giftFromTeam, heritageCapIn } from "./users-core";

export type SpecialGrantInput = {
  userId: string;
  /** Type garanti (kind GUARANTEED) et sa rareté. */
  boosterTypeId: string;
  rarity: string;
  /** Cartes de la rareté dans le pool du type : au moins une doit pouvoir porter la gravure promise. */
  cardIds: readonly string[];
  quantity: number;
  heritage: number;
  engraving: { printing: number; serial: number | null } | null;
  reason: string;
  message: string | null;
};

/**
 * Donne `quantity` boosters prestige / gravés. Refus : prestige au-dessus de prestige.heritageMax (HERITAGE_CAP),
 * gravure qu'aucune carte de la rareté ne peut plus porter (SERIAL_UNAVAILABLE). Le numéro n'est pas réservé au don :
 * il dépend de la carte tirée, et l'ouverture ne tire que parmi les cartes où il est encore libre.
 */
export async function grantSpecialBoostersWith(db: PrismaClient, adminId: string, input: SpecialGrantInput, onNotified?: OnNotified): Promise<void> {
  await notifyingTransaction(db, async (tx) => {
    await lockPlayers(tx, [adminId, input.userId]);
    // Le rôle est revérifié sous verrou : une session ouverte ne conserve pas les droits retirés
    const actor = await tx.user.findUnique({ where: { id: adminId }, select: { role: true, bannedAt: true } });
    if (!actor || actor.role !== "ADMIN" || actor.bannedAt) throw new AdminUserMutationError("FORBIDDEN");
    const user = await tx.user.findUnique({ where: { id: input.userId }, select: { id: true } });
    if (!user) throw new AdminUserMutationError("NOT_FOUND");
    if (input.heritage > (await heritageCapIn(tx))) throw new AdminUserMutationError("HERITAGE_CAP");

    if (input.engraving) {
      const sizesRow = await tx.gameSetting.findUnique({ where: { key: "prestige.printing.sizes" }, select: { value: true } });
      const size = printingSize(input.rarity, { sizes: parseSetting("prestige.printing.sizes", sizesRow?.value) });
      const counters = await tx.cardPrinting.findMany({
        where: { cardId: { in: [...input.cardIds] }, printing: input.engraving.printing },
        select: { cardId: true, size: true, taken: true },
      });
      if (cardsWithFreeSerial(input.cardIds, input.engraving, counters, () => size).length === 0) throw new AdminUserMutationError("SERIAL_UNAVAILABLE");
    }

    const now = new Date();
    const special = { heritage: input.heritage, printing: input.engraving?.printing ?? null, serial: input.engraving?.serial ?? null };
    await tx.specialBooster.createMany({
      data: Array.from({ length: input.quantity }, () => ({ ownerId: input.userId, boosterTypeId: input.boosterTypeId, adminId, createdAt: now, ...special })),
    });
    await giftFromTeam(tx, { kind: "BOOSTER", userId: input.userId, adminId, boosterTypeId: input.boosterTypeId, quantity: input.quantity, message: input.message, special, now });
    await writeAdminLog(tx, {
      adminId, action: "USER_SPECIALBOOSTER", targetType: "User", targetId: input.userId,
      after: { values: { boosterTypeId: input.boosterTypeId, quantity: input.quantity, ...special }, reason: input.reason, ...(input.message ? { message: input.message } : {}) },
    });
  }, { maxWait: 10_000, timeout: 20_000 }, onNotified);
}

/** Retire un booster prestige / gravé pas encore ouvert. NOT_FOUND s'il n'existe pas ou vient d'être ouvert. */
export async function revokeSpecialBoosterWith(db: PrismaClient, adminId: string, input: { id: string; reason: string }): Promise<void> {
  await db.$transaction(async (tx) => {
    const row = await tx.specialBooster.findUnique({ where: { id: input.id }, select: { ownerId: true, boosterTypeId: true, heritage: true, printing: true, serial: true } });
    if (!row) throw new AdminUserMutationError("NOT_FOUND");
    await lockPlayers(tx, [adminId, row.ownerId]);
    const actor = await tx.user.findUnique({ where: { id: adminId }, select: { role: true, bannedAt: true } });
    if (!actor || actor.role !== "ADMIN" || actor.bannedAt) throw new AdminUserMutationError("FORBIDDEN");
    // Une ouverture en cours tient le verrou du joueur : après lui, le booster est ouvert ou toujours là
    const removed = await tx.specialBooster.deleteMany({ where: { id: input.id, openedAt: null } });
    if (removed.count !== 1) throw new AdminUserMutationError("NOT_FOUND");
    await writeAdminLog(tx, {
      adminId, action: "USER_SPECIALBOOSTER_REVOKE", targetType: "User", targetId: row.ownerId,
      before: { id: input.id, boosterTypeId: row.boosterTypeId, heritage: row.heritage, printing: row.printing, serial: row.serial },
      after: { reason: input.reason },
    });
  }, { maxWait: 10_000, timeout: 20_000 });
}
