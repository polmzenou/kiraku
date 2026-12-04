// Toutes les modifications d'un joueur et leur audit partagent une transaction et le verrou User.
// Un ajout de cartes ou de boosters est un cadeau de l'équipe : ligne TeamGift (avec le mot de
// l'admin) et notification TEAM_GIFT dans la même transaction. Client injecté pour vérifier ces
// opérations sans importer la connexion de production.
import { randomInt, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { heritageCap } from "@/lib/prestige/heritage";
import { printingSize, type Edition } from "@/lib/prestige/printing";
import { adjustedValue, MAX_ADMIN_QUANTITY, MAX_ADMIN_VALUE, removalRank, type AdminEngraving, type AdminUserError, type AdminUserMutation } from "@/lib/admin/users";
import { releaseSerials, takeChosenSerial, takeSerial } from "../prestige/printing-core";
import { computeStock, stockRulesFor, type StockSettings } from "@/lib/boosters/stock";
import { copyStateAfter, DORMANT_FORBIDDEN_STATUSES, dormantForbidden, isPrestigeCopy, type TradeMarks } from "@/lib/collection/copies";
import { MAX_MOVEMENT } from "@/lib/economy/amount";
import { parseSetting } from "@/lib/settings/defaults";
import { applyEntries, type LedgerEntry } from "../economy/ledger";
import { incenseAvailable, incenseBonusFor, superIncenseBonusFor, superIncenseEarned } from "@/lib/boosters/incense";
import { readBannerPity } from "../boosters/open-core";
import { cardsPulled } from "../boosters/incense-core";
import { lockPlayers, lockUsername, type Tx } from "../social/lock";
import { notify, notifyingTransaction, type OnNotified } from "../social/notify";
import { writeAdminLog } from "./log";
import { consumeWishlist } from "../collection/wishlist-core";
import { recordDiscoveries } from "../collection/discovery";
import { lockFlip, returnStake, withdrawCasinoFor } from "../casino/coinflip-core";
import { adminCancelAuctionInTx, lockAuction } from "../market/auction-core";
import { removeExpeditionCopyInTx } from "../expedition/expedition-core";
import { releaseBattleCopyInTx } from "../battle/battle-core";
import { withdrawMarketFor } from "../market/withdraw";
import { requeueLinkedDiscordRoleWith } from "../discord/linked-role-queue";

export class AdminUserMutationError extends Error {
  constructor(readonly code: AdminUserError) { super(code); }
}

const json = (v: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(v));

/**
 * Ids de cartes recopiés au plus dans le journal d'un changement de découvertes : « Tout découvrir » en ajoute des
 * milliers (tout le catalogue publié), que la fiche et le journal relisaient en entier. Les nombres restent exacts.
 */
export const LOGGED_DISCOVERY_IDS = 200;

/** Réglages du stock lus en base dans la transaction (pas dans le cache) : le calcul est exact. */
async function stockSettings(tx: Tx): Promise<StockSettings> {
  const rows = await tx.gameSetting.findMany({ where: { key: { in: ["booster.maxStock", "ambassador.maxStock", "booster.intervalMinutes"] } }, select: { key: true, value: true } });
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  return {
    max: parseSetting("booster.maxStock", stored.get("booster.maxStock")),
    ambassadorMax: parseSetting("ambassador.maxStock", stored.get("ambassador.maxStock")),
    intervalMs: parseSetting("booster.intervalMinutes", stored.get("booster.intervalMinutes")) * 60_000,
  };
}

/** Héritage le plus haut qu'un admin peut poser (prestige.heritageMax, 5 au plus), lu dans la transaction. */
export async function heritageCapIn(tx: Tx): Promise<number> {
  const row = await tx.gameSetting.findUnique({ where: { key: "prestige.heritageMax" }, select: { value: true } });
  return heritageCap({ heritageMax: parseSetting("prestige.heritageMax", row?.value) });
}

/**
 * Numéros de gravure de `count` exemplaires d'une carte : le numéro choisi (un seul exemplaire), sinon un numéro libre
 * au hasard. Un tirage encore jamais ouvert pour cette carte est créé avec la taille réglée pour sa rareté.
 */
async function engraveFor(tx: Tx, card: { id: string; rarity: string }, engraving: AdminEngraving, count: number): Promise<Edition[]> {
  const row = await tx.gameSetting.findUnique({ where: { key: "prestige.printing.sizes" }, select: { value: true } });
  const size = printingSize(card.rarity, { sizes: parseSetting("prestige.printing.sizes", row?.value) });
  const editions: Edition[] = [];
  for (let i = 0; i < count; i++) {
    const edition = engraving.serial !== null
      ? await takeChosenSerial(tx, { cardId: card.id, printing: engraving.printing, size, serial: engraving.serial })
      : await takeSerial(tx, { cardId: card.id, printing: engraving.printing, size, rng: (max) => randomInt(0, max) });
    if (!edition) throw new AdminUserMutationError("SERIAL_UNAVAILABLE");
    editions.push(edition);
  }
  return editions;
}

/**
 * Refus d'une écriture de l'admin qui laisserait une dormante en vente ou misée au casino (la CHECK
 * UserCard_trade_state_check l'interdit) : le déclencheur endort une ordinaire qui prend un niveau, ou une carte qui
 * perd sa gravure en gardant son niveau. Rien n'est écrit, aucun numéro de gravure n'est pris.
 */
function refuseEngagedDormant(next: TradeMarks, status: string) {
  if (copyStateAfter(next) === "DORMANT" && dormantForbidden(status)) throw new AdminUserMutationError("COPY_ENGAGED");
}

/** Exemplaire ordinaire devenu spécial depuis l'admin : il ouvre sa provenance chez son propriétaire actuel (cadeau de l'équipe). */
async function openProvenance(tx: Tx, userCardId: string, ownerId: string, now: Date) {
  if ((await tx.userCardOwner.count({ where: { userCardId } })) > 0) return;
  await tx.userCardOwner.create({ data: { userCardId, ownerId, via: "GIFT", at: now } });
}

/** Palier de l'Encens lu en base dans la transaction (pas dans le cache), comme le stock. */
async function incenseCardStep(tx: Tx): Promise<number> {
  const row = await tx.gameSetting.findUnique({ where: { key: "incense.cardStep" }, select: { value: true } });
  return parseSetting("incense.cardStep", row?.value);
}

/** Encens gagnés par Super Encens, lu en base dans la transaction. */
async function superIncenseEvery(tx: Tx): Promise<number> {
  const row = await tx.gameSetting.findUnique({ where: { key: "incense.super.every" }, select: { value: true } });
  return parseSetting("incense.super.every", row?.value);
}

/** Cadeau de l'équipe : le joueur est notifié, l'admin n'est jamais nommé. */
export async function giftFromTeam(
  tx: Tx,
  gift: { userId: string; adminId: string; quantity: number; message: string | null; now: Date } & (
    | { kind: "CARD"; cardId: string }
    // `special` : booster prestige / gravé (SpecialBooster), sa promesse dans la notification
    | { kind: "BOOSTER"; boosterTypeId: string; special?: { heritage: number; printing: number | null; serial: number | null } }
    | { kind: "INCENSE" }
  ),
) {
  const row = await tx.teamGift.create({
    data: {
      userId: gift.userId,
      adminId: gift.adminId,
      kind: gift.kind,
      cardId: gift.kind === "CARD" ? gift.cardId : null,
      boosterTypeId: gift.kind === "BOOSTER" ? gift.boosterTypeId : null,
      quantity: gift.quantity,
      message: gift.message,
      createdAt: gift.now,
    },
    select: { id: true },
  });
  await notify(tx, {
    userId: gift.userId,
    type: "TEAM_GIFT",
    actorId: gift.adminId,
    refId: row.id,
    payload:
      gift.kind === "CARD"
        ? { kind: "CARD", cardId: gift.cardId, quantity: gift.quantity }
        : gift.kind === "BOOSTER"
          ? { kind: "BOOSTER", boosterTypeId: gift.boosterTypeId, quantity: gift.quantity, ...(gift.special && { special: gift.special }) }
          : { kind: "INCENSE", quantity: gift.quantity },
    now: gift.now,
  });
}

/**
 * Bannit un compte dans la transaction de l'appelant (joueur déjà verrouillé) : date du ban gardée s'il l'était déjà,
 * sessions fermées. Ses tables de pile ou face se ferment après la transaction (withdrawCasinoFor). Partagé par
 * l'édition du compte et les bans réseau (server/anticheat/network-ban-core.ts). true s'il ne l'était pas encore.
 */
export async function banAccountWith(tx: Tx, userId: string, now: Date): Promise<boolean> {
  const { count } = await tx.user.updateMany({ where: { id: userId, bannedAt: null }, data: { bannedAt: now } });
  await tx.session.deleteMany({ where: { userId } });
  // Rôle Discord « vérifié » retiré dans la minute, pas au contrôle quotidien
  if (count === 1) await requeueLinkedDiscordRoleWith(tx, userId, now);
  return count === 1;
}

/** Ce que setAmbassadorInTx lit du joueur (verrouillé par l'appelant). */
export const AMBASSADOR_USER_SELECT = {
  id: true, ambassadorSince: true, boosterStock: true, boosterAnchor: true, titleId: true, frameId: true, nameColorId: true,
} satisfies Prisma.UserSelect;
export type AmbassadorUser = Prisma.UserGetPayload<{ select: typeof AMBASSADOR_USER_SELECT }>;

/**
 * Pose ou retire le rôle d'Ambassadeur d'un joueur déjà verrouillé par l'appelant (fiche d'un joueur dans l'admin,
 * proposition acceptée du parrainage), dans sa transaction. Renvoie l'avant et l'après pour le journal de l'équipe.
 */
export async function setAmbassadorInTx(tx: Tx, user: AmbassadorUser, ambassador: boolean, ctx: { actorId: string; now: Date }) {
  const { now } = ctx;
  const was = user.ambassadorSince !== null;
  // Stock arrêté avec le max en vigueur avant le changement : un joueur plein à 10 repart de
  // maintenant vers 15 (pas d'un coup depuis sa vieille ancre), un retrait garde ce qui est acquis.
  const stock = computeStock(user.boosterStock, user.boosterAnchor, now, stockRulesFor(await stockSettings(tx), was));
  const since = ambassador ? (user.ambassadorSince ?? now) : null;
  // Un cosmétique porté le reste même s'il se reverrouille : ceux du rôle s'enlèvent avec lui
  const reserved = ambassador ? [] : (await tx.cosmetic.findMany({
    where: { id: { in: [user.titleId, user.frameId, user.nameColorId].filter((id): id is string => id !== null) }, condition: { path: ["type"], equals: "AMBASSADOR" } },
    select: { id: true },
  })).map((c) => c.id);
  const before = { ambassador: was, boosterStock: user.boosterStock, boosterAnchor: user.boosterAnchor };
  const after = { ambassador, boosterStock: stock.stock, boosterAnchor: stock.anchor, ...(reserved.length ? { removedCosmetics: reserved } : {}) };
  await tx.user.update({ where: { id: user.id }, data: {
    ambassadorSince: since,
    boosterStock: stock.stock,
    boosterAnchor: stock.anchor,
    ...(user.titleId && reserved.includes(user.titleId) ? { titleId: null } : {}),
    ...(user.frameId && reserved.includes(user.frameId) ? { frameId: null } : {}),
    ...(user.nameColorId && reserved.includes(user.nameColorId) ? { nameColorId: null } : {}),
  } });
  if (ambassador && !was) await notify(tx, { userId: user.id, type: "AMBASSADOR_GRANTED", actorId: ctx.actorId, now });
  return { before, after };
}

export async function mutateAdminUserWith(db: PrismaClient, adminId: string, input: AdminUserMutation, onNotified?: OnNotified) {
  // Tout retrait d'exemplaires passe par le même chemin (ventes, tables, expéditions, combats, vitrines)
  if (input.kind === "copyDelete" || input.kind === "cardPurge" || (input.kind === "card" && input.mode === "REMOVE")) {
    return deleteAdminCopiesWith(db, adminId, input, onNotified);
  }
  await mutateUnderLock(db, adminId, input, onNotified);
  // Bannissement : ses tables de pile ou face se ferment après coup (verrou des tables avant celui des joueurs).
  // Entre-temps, un joueur banni ne pose plus et ses tables ne se relèvent plus.
  if (input.kind === "account" && input.banned) {
    const now = new Date();
    await withdrawCasinoFor(db, input.userId, now, onNotified);
    await withdrawMarketFor(db, { userId: input.userId, adminId, now }, onNotified);
  }
}

/** Retraits d'exemplaires : un précis, tous ceux d'une carte, ou un nombre (`card` en mode REMOVE). */
type CopyRemoval = Extract<AdminUserMutation, { kind: "copyDelete" | "cardPurge" | "card" }>;

/**
 * Exemplaires visés. Un retrait en nombre prend d'abord les moins précieux (removalRank), les plus récents à rang égal ;
 * il refuse (CARDS_LOCKED) si le joueur en possède moins que demandé.
 */
async function removalTarget(tx: Tx, input: CopyRemoval): Promise<Prisma.UserCardWhereInput> {
  if (input.kind === "copyDelete") return { id: input.userCardId, ownerId: input.userId };
  if (input.kind === "cardPurge") return { cardId: input.cardId, ownerId: input.userId };
  if (input.mode !== "REMOVE") throw new AdminUserMutationError("INVALID");
  const owned = await tx.userCard.findMany({
    where: { ownerId: input.userId, cardId: input.cardId },
    orderBy: [{ obtainedAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true, heritage: true, printing: true, _count: { select: { showcaseItems: true, auctions: true } } },
  });
  if (owned.length < input.amount) throw new AdminUserMutationError("CARDS_LOCKED");
  const rank = (c: (typeof owned)[number]) => removalRank({ ...c, showcases: c._count.showcaseItems, auctions: c._count.auctions });
  // Tri stable : à rang égal, l'ordre de lecture (le plus récent d'abord)
  const chosen = [...owned].sort((a, b) => rank(a) - rank(b)).slice(0, input.amount);
  return { id: { in: chosen.map((c) => c.id) }, ownerId: input.userId };
}

/**
 * Retrait par l'équipe d'un exemplaire précis (copyDelete), de tous les exemplaires d'une carte (cardPurge) ou d'un
 * nombre d'exemplaires (card, REMOVE), quel que soit leur état, compte banni compris : vente annulée (meilleure mise rendue), table de pile ou face fermée
 * (séquestre rendu), expédition quittée (photo et gains figés), combat quitté (file rendue, salle fermée, partie en
 * cours poursuivie avec sa photo), vitrines vidées. Ventes et tables sont verrouillées avant les joueurs, comme à
 * l'achat ou au casino ; file et salle de combat après eux, comme à l'entrée en combat. Un exemplaire resté dans un
 * état sans objet engagé (vente ou table déjà close) revient simplement en collection avant d'être supprimé.
 */
async function deleteAdminCopiesWith(db: PrismaClient, adminId: string, input: CopyRemoval, onNotified?: OnNotified) {
  return notifyingTransaction(db, async (tx) => {
    const where = await removalTarget(tx, input);
    const first = await tx.userCard.findMany({ where, orderBy: { id: "asc" }, select: { id: true, status: true, cardId: true } });
    if (first.length === 0) throw new AdminUserMutationError("NOT_FOUND");
    const ids = (status: string) => first.filter((c) => c.status === status).map((c) => c.id);
    const auctionRefs = ids("AUCTION").length ? await tx.auction.findMany({ where: { userCardId: { in: ids("AUCTION") }, status: "ACTIVE" }, orderBy: { id: "asc" }, select: { id: true } }) : [];
    const flipRefs = ids("CASINO").length ? await tx.coinFlip.findMany({ where: { creatorUserCardId: { in: ids("CASINO") }, status: "OPEN" }, orderBy: { id: "asc" }, select: { id: true } }) : [];
    // Par id croissant : deux retraits simultanés prennent leurs verrous dans le même ordre
    const auctions = [];
    for (const ref of auctionRefs) { const a = await lockAuction(tx, ref.id); if (a) auctions.push(a); }
    const flips = [];
    for (const ref of flipRefs) { const f = await lockFlip(tx, ref.id); if (f) flips.push(f); }
    await lockPlayers(tx, [adminId, input.userId, ...auctions.flatMap((a) => (a.currentBidderId ? [a.currentBidderId] : []))]);
    const actor = await tx.user.findUnique({ where: { id: adminId }, select: { role: true, bannedAt: true } });
    if (!actor || actor.role !== "ADMIN" || actor.bannedAt) throw new AdminUserMutationError("FORBIDDEN");
    const copies = await tx.userCard.findMany({ where, orderBy: { id: "asc" }, include: { owners: true } });
    // Un exemplaire vendu, livré, apparu ou changé d'état avant le verrou des joueurs : l'admin recharge la fiche
    if (copies.length !== first.length || copies.some((c, i) => c.id !== first[i].id || c.status !== first[i].status || c.cardId !== first[i].cardId)) {
      throw new AdminUserMutationError("COPY_CHANGED");
    }
    const now = new Date();
    let refunded = 0;
    const cancelledAuctions: { id: string; refundedTo: string | null }[] = [];
    const cancelledFlips: string[] = [];
    const expeditions = new Set<string>();
    const battles: { userCardId: string; queued: boolean; roomId: string | null; battleId: string | null }[] = [];
    const orphans: string[] = [];
    for (const copy of copies) {
      if (copy.status === "AUCTION") {
        const auction = auctions.find((a) => a.userCardId === copy.id && a.status === "ACTIVE");
        if (auction) {
          // Une autre vente a pu reprendre cet exemplaire avant le verrou des joueurs.
          if (auction.sellerId !== input.userId) throw new AdminUserMutationError("COPY_CHANGED");
          refunded += await adminCancelAuctionInTx(tx, auction, { adminId, now, notifySeller: false });
          cancelledAuctions.push({ id: auction.id, refundedTo: auction.currentBidderId });
        } else orphans.push(copy.id);
      } else if (copy.status === "CASINO") {
        const flip = flips.find((f) => f.creatorUserCardId === copy.id && f.status === "OPEN");
        if (flip) {
          if (flip.creatorId !== input.userId) throw new AdminUserMutationError("COPY_CHANGED");
          await returnStake(tx, flip, "CANCELLED", now);
          cancelledFlips.push(flip.id);
        } else orphans.push(copy.id);
      } else if (copy.status === "EXPEDITION") {
        const expeditionId = await removeExpeditionCopyInTx(tx, input.userId, copy.id);
        if (expeditionId) expeditions.add(expeditionId);
        else orphans.push(copy.id);
      } else if (copy.status === "BATTLE") {
        battles.push({ userCardId: copy.id, ...(await releaseBattleCopyInTx(tx, input.userId, copy.id, now)) });
      }
    }
    if (orphans.length > 0) {
      await tx.userCard.updateMany({ where: { id: { in: orphans }, ownerId: input.userId, status: { in: ["AUCTION", "CASINO", "EXPEDITION"] } }, data: { status: "COLLECTION" } });
    }
    const copyIds = copies.map((c) => c.id);
    const showcases = await tx.showcaseItem.deleteMany({ where: { userCardId: { in: copyIds } } });
    const removed = await tx.userCard.deleteMany({ where: { id: { in: copyIds }, ownerId: input.userId, status: "COLLECTION" } });
    if (removed.count !== copies.length) throw new AdminUserMutationError("COPY_CHANGED");
    // Numéros des gravées retirées : rendus à leur tirage
    await releaseSerials(tx, copies);
    const cardId = copies[0].cardId;
    await notify(tx, { userId: input.userId, actorId: adminId, type: "TEAM_CARD_REMOVED", refId: cardId,
      payload: { cardId, count: copies.length, auctionCancelled: cancelledAuctions.length > 0, expeditionRemoved: expeditions.size > 0,
        casinoCancelled: cancelledFlips.length > 0, battleLeft: battles.length > 0 }, now });
    const action = input.kind === "copyDelete" ? "USER_COPYDELETE" : input.kind === "cardPurge" ? "USER_CARDPURGE" : "USER_CARD";
    await writeAdminLog(tx, { adminId, action, targetType: "User", targetId: input.userId,
      before: json(input.kind === "copyDelete" ? copies[0] : { cardId, copies }),
      after: json({ ...(input.kind === "copyDelete" ? { userCardId: copies[0].id } : { cardId, removed: copies.length }), reason: input.reason,
        auctions: cancelledAuctions, refunded, casinoIds: cancelledFlips, expeditionIds: [...expeditions], battles, orphans, showcases: showcases.count }) });
    return { auctionIds: cancelledAuctions.map((a) => a.id) };
  }, { maxWait: 10_000, timeout: 20_000 }, onNotified);
}

async function mutateUnderLock(db: PrismaClient, adminId: string, input: Exclude<AdminUserMutation, { kind: "copyDelete" | "cardPurge" }>, onNotified?: OnNotified) {
  return notifyingTransaction(db, async (tx) => {
    await lockPlayers(tx, [adminId, input.userId]);
    // Le rôle est revérifié sous verrou : une session ouverte ne conserve pas les droits retirés.
    const actor = await tx.user.findUnique({ where: { id: adminId }, select: { role: true, bannedAt: true } });
    if (!actor || actor.role !== "ADMIN" || actor.bannedAt) throw new AdminUserMutationError("FORBIDDEN");
    const user = await tx.user.findUnique({ where: { id: input.userId }, select: {
      id: true, username: true, role: true, bannedAt: true, profileVisibility: true, showCollection: true,
      coins: true, boosterStock: true, boosterAnchor: true, rankPoints: true, pityCount: true, standardCount: true, bannerPity: true,
      ambassadorSince: true, titleId: true, frameId: true, nameColorId: true, leaderboardHiddenAt: true, leaderboardMalus: true, leaderboardMythicMalus: true,
      incenseUsed: true, incenseBonus: true, superIncenseUsed: true, superIncenseBonus: true, releaseSeals: true,
    } });
    if (!user) throw new AdminUserMutationError("NOT_FOUND");
    const userId = user.id;
    const now = new Date();
    let before: unknown;
    let after: unknown;

    const adjust = (current: number, mode: "SET" | "ADD" | "REMOVE", amount: number) => {
      try { return adjustedValue(current, mode, amount); }
      catch (e) { throw new AdminUserMutationError(e instanceof Error && e.message === "LIMIT" ? "LIMIT" : "INSUFFICIENT"); }
    };

    switch (input.kind) {
      case "account": {
        if (userId === adminId && (input.banned || input.role !== "ADMIN")) throw new AdminUserMutationError("SELF_PROTECTED");
        // Nouveau pseudo vérifié sous son verrou (casse ignorée), comme l'inscription et le changement par le joueur
        if (input.username !== user.username) await lockUsername(tx, input.username);
        const taken = await tx.user.findFirst({ where: { username: { equals: input.username, mode: "insensitive" }, id: { not: userId } }, select: { id: true } });
        if (taken) throw new AdminUserMutationError("USERNAME_TAKEN");
        before = { username: user.username, role: user.role, banned: !!user.bannedAt, profileVisibility: user.profileVisibility, showCollection: user.showCollection };
        after = { username: input.username, role: input.role, banned: input.banned, profileVisibility: input.profileVisibility, showCollection: input.showCollection };
        await tx.user.update({ where: { id: userId }, data: {
          username: input.username, role: input.role, profileVisibility: input.profileVisibility, showCollection: input.showCollection,
          ...(input.banned ? {} : { bannedAt: null }),
        } });
        if (input.banned) await banAccountWith(tx, userId, now);
        // Ban levé : le rôle Discord « vérifié » revient dans la minute
        else if (user.bannedAt) await requeueLinkedDiscordRoleWith(tx, userId, now);
        break;
      }
      case "coins": {
        const coins = adjust(user.coins, input.mode, input.amount);
        before = { coins: user.coins };
        after = { coins };
        let delta = coins - user.coins;
        const entries: LedgerEntry[] = [];
        // Un solde absolu peut dépasser le plafond d'un mouvement ; chaque ligne reste bornée.
        while (delta !== 0) {
          const amount = Math.sign(delta) * Math.min(Math.abs(delta), MAX_MOVEMENT);
          entries.push({ amount, reason: "ADMIN", refId: adminId });
          delta -= amount;
        }
        if (entries.length) await applyEntries(tx, userId, entries, now);
        break;
      }
      case "stat": {
        before = { [input.field]: user[input.field] };
        after = { [input.field]: input.value };
        if (input.field === "boosterStock") {
          before = { boosterStock: user.boosterStock, boosterAnchor: user.boosterAnchor };
          after = { boosterStock: input.value, boosterAnchor: now };
        }
        await tx.user.update({ where: { id: userId }, data: {
          [input.field]: input.value,
          ...(input.field === "boosterStock" ? { boosterAnchor: now } : {}),
        } });
        break;
      }
      case "booster":
      case "bannerPity": {
        const type = await tx.boosterType.findUnique({ where: { id: input.boosterTypeId }, select: { kind: true } });
        if (!type) throw new AdminUserMutationError("NOT_FOUND");
        if (input.kind === "booster" && type.kind === "DROP") {
          // Sachets scellés : une ligne par sachet non ouvert ; ceux de l'équipe ne s'offrent pas
          const unopened = await tx.sealedDrop.findMany({
            where: { ownerId: userId, boosterTypeId: input.boosterTypeId, openedAt: null },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: { id: true },
          });
          const count = adjust(unopened.length, input.mode, input.amount);
          // Une ligne par sachet : au plus MAX_ADMIN_QUANTITY créés d'un coup, comme un ajout. Un « Définir » à
          // plusieurs millions (faute de frappe) remplissait la mémoire du processus sous le verrou des deux comptes.
          if (count - unopened.length > MAX_ADMIN_QUANTITY) throw new AdminUserMutationError("LIMIT");
          before = { boosterTypeId: input.boosterTypeId, sealed: unopened.length };
          after = { boosterTypeId: input.boosterTypeId, sealed: count };
          if (count > unopened.length) {
            await tx.sealedDrop.createMany({
              data: Array.from({ length: count - unopened.length }, () => ({ ownerId: userId, boosterTypeId: input.boosterTypeId, source: "ADMIN" as const, giftable: false, createdAt: now })),
            });
          } else if (count < unopened.length) {
            await tx.sealedDrop.deleteMany({ where: { id: { in: unopened.slice(0, unopened.length - count).map((d) => d.id) }, ownerId: userId, openedAt: null } });
          }
          if (input.mode === "ADD") {
            await giftFromTeam(tx, { kind: "BOOSTER", userId, adminId, boosterTypeId: input.boosterTypeId, quantity: input.amount, message: input.message, now });
          }
        } else if (input.kind === "bannerPity") {
          const pity = readBannerPity(user.bannerPity);
          before = { boosterTypeId: input.boosterTypeId, value: pity[input.boosterTypeId] ?? 0 };
          after = { boosterTypeId: input.boosterTypeId, value: input.value };
          await tx.user.update({ where: { id: userId }, data: { bannerPity: { ...pity, [input.boosterTypeId]: input.value } } });
        } else {
          const where = { userId_boosterTypeId: { userId, boosterTypeId: input.boosterTypeId } };
          const credit = await tx.boosterCredit.findUnique({ where, select: { count: true } });
          const count = adjust(credit?.count ?? 0, input.mode, input.amount);
          before = { boosterTypeId: input.boosterTypeId, count: credit?.count ?? 0 };
          after = { boosterTypeId: input.boosterTypeId, count };
          await tx.boosterCredit.upsert({ where, create: { userId, boosterTypeId: input.boosterTypeId, count }, update: { count } });
          if (input.mode === "ADD") {
            await giftFromTeam(tx, { kind: "BOOSTER", userId, adminId, boosterTypeId: input.boosterTypeId, quantity: input.amount, message: input.message, now });
          }
        }
        break;
      }
      case "incense": {
        // Les disponibles se recalculent sous le verrou du joueur (comme à l'activation) : on ne
        // touche qu'au bonus, les Encens gagnés en tirant restent calculés depuis BoosterOpening.
        const [pulled, step] = await Promise.all([cardsPulled(tx, userId), incenseCardStep(tx)]);
        const available = incenseAvailable(pulled, step, user.incenseUsed, user.incenseBonus);
        const target = adjust(available, input.mode, input.amount);
        const bonus = incenseBonusFor(pulled, step, user.incenseUsed, target);
        if (Math.abs(bonus) > MAX_ADMIN_VALUE) throw new AdminUserMutationError("LIMIT");
        before = { available, bonus: user.incenseBonus };
        after = { available: target, bonus };
        await tx.user.update({ where: { id: userId }, data: { incenseBonus: bonus } });
        if (input.mode === "ADD") {
          await giftFromTeam(tx, { kind: "INCENSE", userId, adminId, quantity: input.amount, message: input.message, now });
        }
        break;
      }
      case "seals": {
        // Compteur sous le verrou du joueur, comme une libération (server/prestige/release-core.ts) ; jamais négatif
        const releaseSeals = adjust(user.releaseSeals, input.mode, input.amount);
        before = { releaseSeals: user.releaseSeals };
        after = { releaseSeals };
        await tx.user.update({ where: { id: userId }, data: { releaseSeals } });
        break;
      }
      case "superIncense": {
        // Comme l'Encens : seul le bonus change. Le prestige n'entre pas en compte ici (un joueur sous le
        // prestige requis garde ses Super Encens pour plus tard, sans pouvoir les activer).
        const [pulled, step, every] = await Promise.all([cardsPulled(tx, userId), incenseCardStep(tx), superIncenseEvery(tx)]);
        const available = Math.max(0, superIncenseEarned(pulled, step, every) + user.superIncenseBonus - user.superIncenseUsed);
        const target = adjust(available, input.mode, input.amount);
        const bonus = superIncenseBonusFor(pulled, step, every, user.superIncenseUsed, target);
        if (Math.abs(bonus) > MAX_ADMIN_VALUE) throw new AdminUserMutationError("LIMIT");
        before = { available, bonus: user.superIncenseBonus };
        after = { available: target, bonus };
        await tx.user.update({ where: { id: userId }, data: { superIncenseBonus: bonus } });
        break;
      }
      case "card": {
        const card = await tx.card.findUnique({ where: { id: input.cardId, status: { not: "DRAFT" } }, select: { id: true, rarity: true } });
        if (!card) throw new AdminUserMutationError("NOT_FOUND");
        const heritage = input.mode === "ADD" ? (input.heritage ?? 0) : 0;
        const engraving = input.mode === "ADD" ? (input.engraving ?? null) : null;
        // Cartes Prestige données : état choisi, sinon dormantes (déclencheur usercard_copy_state)
        const tradeState = heritage > 0 && !engraving ? (input.tradeState ?? null) : null;
        if (heritage > 0 && heritage > await heritageCapIn(tx)) throw new AdminUserMutationError("LIMIT");
        const copies = await tx.userCard.count({ where: { ownerId: userId, cardId: input.cardId } });
        before = { cardId: input.cardId, copies };
        let editions: Edition[] = [];
        if (input.mode === "ADD") {
          // Numéros pris sous le verrou du compteur du tirage, comme à l'ouverture d'un booster
          if (engraving) editions = await engraveFor(tx, { id: card.id, rarity: card.rarity }, engraving, input.amount);
          // Identifiants choisis ici : un exemplaire spécial (héritier ou gravé) ouvre sa provenance dans la même transaction
          const ids = Array.from({ length: input.amount }, () => randomUUID());
          await tx.userCard.createMany({ data: ids.map((id, i) => ({
            id, ownerId: userId, cardId: input.cardId, obtainedAt: now, heritage,
            ...(editions[i] ? { printing: editions[i].printing, serial: editions[i].serial } : {}),
            ...(tradeState ? { tradeState } : {}),
          })) });
          if (heritage > 0 || engraving) {
            await tx.userCardOwner.createMany({ data: ids.map((id) => ({ userCardId: id, ownerId: userId, via: "GIFT" as const, at: now })) });
          }
          await recordDiscoveries(tx, [{ userId, cardId: input.cardId }], now);
          await consumeWishlist(tx, userId, [input.cardId]);
          await giftFromTeam(tx, { kind: "CARD", userId, adminId, cardId: input.cardId, quantity: input.amount, message: input.message, now });
        } else {
          // Un retrait passe par deleteAdminCopiesWith (mutateAdminUserWith) : jamais ici
          throw new AdminUserMutationError("INVALID");
        }
        after = {
          cardId: input.cardId, copies: copies + (input.mode === "ADD" ? input.amount : -input.amount),
          ...(heritage > 0 ? { heritage } : {}),
          ...(heritage > 0 && !engraving ? { tradeState: tradeState ?? "DORMANT" } : {}),
          ...(editions.length > 0 ? { editions: editions.map((e) => ({ printing: e.printing, serial: e.serial })) } : {}),
        };
        break;
      }
      case "copyHeritage": {
        // L'exemplaire doit être au joueur : sous son verrou, aucun transfert ne peut le déplacer entre-temps
        const copy = await tx.userCard.findFirst({
          where: { id: input.userCardId, ownerId: userId },
          select: { id: true, cardId: true, heritage: true, keptByOwner: true, printing: true, tradeState: true, status: true },
        });
        if (!copy) throw new AdminUserMutationError("NOT_FOUND");
        if (input.heritage > await heritageCapIn(tx)) throw new AdminUserMutationError("LIMIT");
        // Une ordinaire qui prend un niveau devient une carte Prestige dormante : refusée en vente ou misée
        const nextMarks = { heritage: input.heritage, printing: copy.printing, tradeState: copy.tradeState };
        refuseEngagedDormant(nextMarks, copy.status);
        const tradeState = copyStateAfter(nextMarks);
        // Sans héritage, plus de prestige « gardé par son propriétaire » (CHECK UserCard_heritage_check)
        const keptByOwner = input.heritage === 0 ? 0 : copy.keptByOwner;
        before = { userCardId: copy.id, cardId: copy.cardId, heritage: copy.heritage, keptByOwner: copy.keptByOwner, tradeState: copy.tradeState };
        after = { userCardId: copy.id, cardId: copy.cardId, heritage: input.heritage, keptByOwner, tradeState };
        const { count } = await tx.userCard.updateMany({ where: { id: copy.id, ownerId: userId }, data: { heritage: input.heritage, keptByOwner } });
        if (count !== 1) throw new AdminUserMutationError("NOT_FOUND");
        if (copy.heritage === 0 && copy.printing === null && input.heritage > 0) await openProvenance(tx, copy.id, userId, now);
        break;
      }
      case "copyEngraving": {
        const copy = await tx.userCard.findFirst({
          where: { id: input.userCardId, ownerId: userId },
          select: { id: true, cardId: true, heritage: true, printing: true, serial: true, tradeState: true, status: true, card: { select: { rarity: true } } },
        });
        if (!copy) throw new AdminUserMutationError("NOT_FOUND");
        // Gravure retirée d'une carte qui a un niveau : elle devient une carte Prestige dormante, refusée en vente ou
        // misée (vérifié avant de prendre un numéro)
        const nextMarks = { heritage: copy.heritage, printing: input.engraving?.printing ?? null, tradeState: copy.tradeState };
        refuseEngagedDormant(nextMarks, copy.status);
        const was = copy.printing !== null && copy.serial !== null ? { printing: copy.printing, serial: copy.serial } : null;
        // Même tirage et même numéro : rien à changer. Même tirage sans numéro choisi : un nouveau numéro au hasard.
        const same = input.engraving !== null && was !== null && input.engraving.printing === was.printing && input.engraving.serial === was.serial;
        let next = input.engraving === null ? null : was;
        if (input.engraving && !same) {
          const [edition] = await engraveFor(tx, { id: copy.cardId, rarity: copy.card.rarity }, input.engraving, 1);
          next = { printing: edition.printing, serial: edition.serial };
        }
        before = { userCardId: copy.id, cardId: copy.cardId, engraving: was, tradeState: copy.tradeState };
        after = { userCardId: copy.id, cardId: copy.cardId, engraving: next, tradeState: copyStateAfter(nextMarks) };
        if (next?.printing !== was?.printing || next?.serial !== was?.serial) {
          const { count } = await tx.userCard.updateMany({ where: { id: copy.id, ownerId: userId }, data: { printing: next?.printing ?? null, serial: next?.serial ?? null } });
          if (count !== 1) throw new AdminUserMutationError("NOT_FOUND");
          // L'ancien numéro n'est plus porté : il revient à son tirage
          if (was) await releaseSerials(tx, [{ cardId: copy.cardId, ...was }]);
        }
        if (copy.heritage === 0 && was === null && next !== null) await openProvenance(tx, copy.id, userId, now);
        break;
      }
      case "copyTradeState": {
        const copy = await tx.userCard.findFirst({
          where: { id: input.userCardId, ownerId: userId },
          select: { id: true, cardId: true, heritage: true, printing: true, tradeState: true, status: true },
        });
        if (!copy) throw new AdminUserMutationError("NOT_FOUND");
        // Une ordinaire ou une gravée reste FREE : seules les cartes Prestige ont un état
        if (!isPrestigeCopy(copy)) throw new AdminUserMutationError("NOT_PRESTIGE");
        if (input.tradeState === "DORMANT" && dormantForbidden(copy.status)) throw new AdminUserMutationError("COPY_ENGAGED");
        // Aucun plafond ici : au-delà de prestige.activeSlots, le joueur rechoisit ses actives au passage suivant
        const actives = await tx.userCard.count({ where: { ownerId: userId, tradeState: "ACTIVE" } });
        const delta = (input.tradeState === "ACTIVE" ? 1 : 0) - (copy.tradeState === "ACTIVE" ? 1 : 0);
        before = { userCardId: copy.id, cardId: copy.cardId, tradeState: copy.tradeState, actives };
        after = { userCardId: copy.id, cardId: copy.cardId, tradeState: input.tradeState, actives: actives + delta };
        // Écriture conditionnelle : un exemplaire mis en vente ou misé entre-temps n'est jamais endormi
        const { count } = await tx.userCard.updateMany({
          where: { id: copy.id, ownerId: userId, ...(input.tradeState === "DORMANT" ? { status: { notIn: [...DORMANT_FORBIDDEN_STATUSES] } } : {}) },
          data: { tradeState: input.tradeState },
        });
        if (count !== 1) throw new AdminUserMutationError("COPY_CHANGED");
        break;
      }
      case "discoveries": {
        const count = await tx.discovery.count({ where: { userId, card: { status: "PUBLISHED" } } });
        const total = await tx.card.count({ where: { status: "PUBLISHED" } });
        if (input.value > total) throw new AdminUserMutationError("LIMIT");
        before = { count };
        let added: { cardId: string }[] = [];
        let removed: { cardId: string }[] = [];
        if (input.value > count) {
          added = await tx.$queryRaw<{ cardId: string }[]>`
            INSERT INTO "Discovery" ("userId", "cardId", "createdAt")
            SELECT ${userId}, c.id, ${now} FROM "Card" c
            WHERE c.status = 'PUBLISHED' AND NOT EXISTS (
              SELECT 1 FROM "Discovery" d WHERE d."userId" = ${userId} AND d."cardId" = c.id
            ) ORDER BY c.rank ASC LIMIT ${input.value - count}
            ON CONFLICT DO NOTHING RETURNING "cardId"`;
        } else if (input.value < count) {
          removed = await tx.$queryRaw<{ cardId: string }[]>`
            DELETE FROM "Discovery" WHERE "userId" = ${userId} AND "cardId" IN (
              SELECT d."cardId" FROM "Discovery" d JOIN "Card" c ON c.id = d."cardId"
              WHERE d."userId" = ${userId} AND c.status = 'PUBLISHED' AND NOT EXISTS (
                SELECT 1 FROM "UserCard" uc WHERE uc."ownerId" = ${userId} AND uc."cardId" = d."cardId"
              ) ORDER BY d."createdAt" DESC, d."cardId" ASC LIMIT ${count - input.value}
            ) RETURNING "cardId"`;
          if (removed.length !== count - input.value) throw new AdminUserMutationError("DISCOVERY_MIN");
        }
        after = {
          count: count + added.length - removed.length, added: added.length, removed: removed.length,
          addedCardIds: added.slice(0, LOGGED_DISCOVERY_IDS).map((c) => c.cardId),
          removedCardIds: removed.slice(0, LOGGED_DISCOVERY_IDS).map((c) => c.cardId),
        };
        break;
      }
      case "ambassador": {
        ({ before, after } = await setAmbassadorInTx(tx, user, input.ambassador, { actorId: adminId, now }));
        break;
      }
      case "leaderboard": {
        // Seul le classement des collectionneurs l'ignore : profil, collection et vitrine restent visibles
        before = { hidden: user.leaderboardHiddenAt !== null };
        after = { hidden: input.hidden };
        await tx.user.update({ where: { id: userId }, data: { leaderboardHiddenAt: input.hidden ? (user.leaderboardHiddenAt ?? now) : null } });
        break;
      }
      case "leaderboardMalus": {
        // Ne change que le total affiché dans le classement : la collection reste entière
        before = { malus: user.leaderboardMalus, mythicMalus: user.leaderboardMythicMalus };
        after = { malus: input.value, mythicMalus: input.mythics };
        await tx.user.update({ where: { id: userId }, data: { leaderboardMalus: input.value, leaderboardMythicMalus: input.mythics } });
        break;
      }
      case "sessions": {
        if (userId === adminId) throw new AdminUserMutationError("SELF_PROTECTED");
        const deleted = await tx.session.deleteMany({ where: { userId } });
        before = { sessions: deleted.count };
        after = { sessions: 0 };
        break;
      }
    }
    await writeAdminLog(tx, {
      adminId, action: `USER_${input.kind.toUpperCase()}`, targetType: "User", targetId: userId,
      before: json(before),
      after: json({ values: after, reason: input.reason, ...("message" in input && input.message ? { message: input.message } : {}) }),
    });
  }, { maxWait: 10_000, timeout: 20_000 }, onNotified);
}
