import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import type { TradeState } from "@/lib/collection/copies";
import type { MarketRules } from "@/lib/market/rules";
import { SETTING_DEFAULTS } from "@/lib/settings/defaults";
import { createPgAdapter } from "@/server/pg-adapter";
import { buyNowWith, createAuctionWith } from "../market/auction-core";
import { releaseCopyWith, ReleaseError } from "./release-core";

// Sceaux de libération sur une vraie base (base de test isolée) : sauté sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/prestige/release.db.test.ts
// Crée sa rareté, sa série, sa carte et des joueurs jetables, puis supprime uniquement ce qu'il a créé.

const url = process.env.DATABASE_URL_TEST;
const START = 1_000;
const HOUR = 3_600_000;

const rules: MarketRules = {
  enabled: true,
  feeBp: SETTING_DEFAULTS["market.feeBp"],
  minIncrementBp: SETTING_DEFAULTS["market.minIncrementBp"],
  antiSnipeSeconds: SETTING_DEFAULTS["market.antiSnipeSeconds"],
  extendSeconds: SETTING_DEFAULTS["market.extendSeconds"],
  durationsHours: SETTING_DEFAULTS["market.durationsHours"],
  maxActivePerSeller: SETTING_DEFAULTS["market.maxActivePerSeller"],
  minAccountAgeHours: SETTING_DEFAULTS["market.minAccountAgeHours"],
  minStartPrice: SETTING_DEFAULTS["market.minStartPrice"],
  maxPrice: SETTING_DEFAULTS["market.maxPrice"],
  maxPriceByRarity: {},
};

describe.skipIf(!url)("sceaux de libération (base réelle)", () => {
  const prisma = new PrismaClient({ adapter: createPgAdapter(url!) });
  const tag = randomBytes(4).toString("hex");
  const rarity = `TL${tag.toUpperCase()}`;
  const seriesId = `test-series-${tag}`;
  const cardId = `test-release-${tag}`;
  const users: string[] = [];

  /** Joueur inscrit depuis 72 h (il peut vendre et acheter), avec ses sceaux et son solde justifié par le journal. */
  async function player(seals = 0, over: { isGuest?: boolean; bannedAt?: Date } = {}) {
    const isGuest = over.isGuest ?? false;
    const user = await prisma.user.create({
      data: {
        username: `test-${randomBytes(4).toString("hex")}`,
        isGuest,
        coins: START,
        releaseSeals: seals,
        bannedAt: over.bannedAt ?? null,
        createdAt: new Date(Date.now() - 72 * HOUR),
        ...(!isGuest && { registeredAt: new Date(Date.now() - 72 * HOUR) }),
      },
      select: { id: true },
    });
    await prisma.coinTransaction.create({ data: { userId: user.id, amount: START, reason: "SIGNUP", balanceAfter: START } });
    users.push(user.id);
    return user.id;
  }

  /** Carte Prestige (niveau 2) dans l'état voulu, posé explicitement : le déclencheur le garde. */
  async function prestigeCopy(ownerId: string, tradeState: Exclude<TradeState, "FREE">) {
    return (await prisma.userCard.create({ data: { ownerId, cardId, heritage: 2, keptByOwner: 1, tradeState }, select: { id: true } })).id;
  }

  /** Gravée avec un niveau : toujours libre (FREE), jamais dormante. */
  async function engravedCopy(ownerId: string) {
    await prisma.cardPrinting.upsert({ where: { cardId_printing: { cardId, printing: 1 } }, create: { cardId, printing: 1, size: 999 }, update: {} });
    return (await prisma.userCard.create({ data: { ownerId, cardId, heritage: 1, keptByOwner: 1, printing: 1, serial: randomInt(1, 1_000_000_000) }, select: { id: true } })).id;
  }

  const release = (userId: string, userCardId: string) => releaseCopyWith(prisma, { userId, userCardId });
  const copy = (id: string) =>
    prisma.userCard.findUniqueOrThrow({ where: { id }, select: { ownerId: true, status: true, heritage: true, keptByOwner: true, tradeState: true } });
  const sealsOf = async (userId: string) => (await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { releaseSeals: true } })).releaseSeals;
  const codeOf = (r: PromiseSettledResult<unknown>) => (r.status === "fulfilled" ? "OK" : r.reason instanceof ReleaseError ? r.reason.code : `UNEXPECTED: ${String(r.reason)}`);

  beforeAll(async () => {
    await prisma.rarityDefinition.create({ data: { key: rarity, nameFr: "Test", nameEn: "Test", sortOrder: 9_001, seal: "試" } });
    await prisma.series.create({ data: { id: seriesId, type: "ANIME", titleRomaji: "Libération" } });
    await prisma.card.create({
      // Statut fixé par l'admin : sans rang, le déclencheur catalog_sync_card_identity archiverait cette carte AniList
      data: { id: cardId, name: "Carte", imageUrl: "", favorites: 0, power: 10, ki: 10, seriesId, searchText: "carte", rarity, adminOverrides: ["status"], status: "PUBLISHED" },
    });
  }, 30_000);

  afterAll(async () => {
    const mine = { userId: { in: users } };
    await prisma.$transaction([
      prisma.notification.deleteMany({ where: { OR: [mine, { actorId: { in: users } }] } }),
      prisma.bid.deleteMany({ where: { OR: [{ bidderId: { in: users } }, { auction: { sellerId: { in: users } } }] } }),
      prisma.auction.deleteMany({ where: { sellerId: { in: users } } }),
      prisma.discovery.deleteMany({ where: mine }),
      prisma.userCard.deleteMany({ where: { ownerId: { in: users } } }),
      prisma.coinTransaction.deleteMany({ where: mine }),
      prisma.user.deleteMany({ where: { id: { in: users } } }),
      prisma.cardPrinting.deleteMany({ where: { cardId } }),
      prisma.card.deleteMany({ where: { id: cardId } }),
      prisma.series.deleteMany({ where: { id: seriesId } }),
      prisma.rarityDefinition.deleteMany({ where: { key: rarity } }),
    ]);
    await prisma.$disconnect();
  }, 30_000);

  it("libère une dormante contre un sceau : elle devient libérée, le reste ne bouge pas", async () => {
    const id = await player(2);
    const dormant = await prestigeCopy(id, "DORMANT");
    expect(await release(id, dormant)).toEqual({ seals: 1 });
    expect(await copy(dormant)).toEqual({ ownerId: id, status: "COLLECTION", heritage: 2, keptByOwner: 1, tradeState: "RELEASED" });
    expect(await sealsOf(id)).toBe(1);
    // Un sceau n'est pas un Zeni : le journal n'a que l'inscription
    expect(await prisma.coinTransaction.count({ where: { userId: id } })).toBe(1);
  });

  it("une dormante en combat ou en expédition se libère aussi", async () => {
    const id = await player(1);
    const dormant = await prestigeCopy(id, "DORMANT");
    await prisma.userCard.update({ where: { id: dormant }, data: { status: "EXPEDITION" } });
    expect(await release(id, dormant)).toEqual({ seals: 0 });
    expect(await copy(dormant)).toMatchObject({ status: "EXPEDITION", tradeState: "RELEASED" });
  });

  it("sans sceau : NO_SEAL, et la carte reste dormante", async () => {
    const id = await player(0);
    const dormant = await prestigeCopy(id, "DORMANT");
    await expect(release(id, dormant)).rejects.toMatchObject({ code: "NO_SEAL" });
    expect(await copy(dormant)).toMatchObject({ ownerId: id, tradeState: "DORMANT" });
    expect(await sealsOf(id)).toBe(0);
  });

  it("NOT_DORMANT pour une active, une libérée, une gravée, une ordinaire, la carte d'un autre ou un id inconnu ; aucun sceau dépensé", async () => {
    const id = await player(3);
    const other = await player(3);
    const cases = {
      ACTIVE: await prestigeCopy(id, "ACTIVE"),
      RELEASED: await prestigeCopy(id, "RELEASED"),
      FREE: await engravedCopy(id),
      ORDINARY: (await prisma.userCard.create({ data: { ownerId: id, cardId }, select: { id: true } })).id,
    };
    for (const [state, userCardId] of Object.entries(cases)) {
      await expect(release(id, userCardId), state).rejects.toMatchObject({ code: "NOT_DORMANT" });
      expect((await copy(userCardId)).tradeState, state).toBe(state === "ORDINARY" ? "FREE" : state);
    }
    // Dormante d'un autre joueur : ni libérée, ni payée par l'un ou l'autre
    const theirs = await prestigeCopy(other, "DORMANT");
    await expect(release(id, theirs)).rejects.toMatchObject({ code: "NOT_DORMANT" });
    expect(await copy(theirs)).toMatchObject({ ownerId: other, tradeState: "DORMANT" });
    await expect(release(id, `absent-${tag}`)).rejects.toMatchObject({ code: "NOT_DORMANT" });
    expect([await sealsOf(id), await sealsOf(other)]).toEqual([3, 3]);
  });

  it("compte refusé : invité, banni ou introuvable", async () => {
    const guest = await player(1, { isGuest: true });
    const banned = await player(1, { bannedAt: new Date() });
    for (const [userId, code] of [
      [guest, "GUEST"],
      [banned, "BANNED"],
    ] as const) {
      const dormant = await prestigeCopy(userId, "DORMANT");
      await expect(release(userId, dormant)).rejects.toMatchObject({ code });
      expect(await copy(dormant)).toMatchObject({ tradeState: "DORMANT" });
      expect(await sealsOf(userId)).toBe(1);
    }
    await expect(release(`absent-${tag}`, `absent-${tag}`)).rejects.toMatchObject({ code: "NO_USER" });
  });

  it("deux libérations simultanées avec un seul sceau : une seule passe", async () => {
    const id = await player(1);
    const [a, b] = [await prestigeCopy(id, "DORMANT"), await prestigeCopy(id, "DORMANT")];
    const results = await Promise.allSettled([release(id, a), release(id, b)]);
    expect(results.map(codeOf).sort()).toEqual(["NO_SEAL", "OK"]);
    const states = [(await copy(a)).tradeState, (await copy(b)).tradeState].sort();
    expect(states).toEqual(["DORMANT", "RELEASED"]);
    expect(await sealsOf(id)).toBe(0);
  });

  it("la même dormante libérée deux fois en même temps : un seul sceau part", async () => {
    const id = await player(2);
    const dormant = await prestigeCopy(id, "DORMANT");
    const results = await Promise.allSettled([release(id, dormant), release(id, dormant)]);
    expect(results.map(codeOf).sort()).toEqual(["NOT_DORMANT", "OK"]);
    expect(await copy(dormant)).toMatchObject({ tradeState: "RELEASED" });
    expect(await sealsOf(id)).toBe(1);
  });

  it("libérer, mettre en vente, vendre : la carte arrive dormante chez l'acheteur", async () => {
    const sellerId = await player(1);
    const buyerId = await player(0);
    const dormant = await prestigeCopy(sellerId, "DORMANT");
    const sell = (ownerId: string, userCardId: string) =>
      createAuctionWith(prisma, { sellerId: ownerId, cardId, userCardId, startPrice: 100, buyoutPrice: 200, durationHours: 24, now: new Date(), rules });

    // Dormante : refusée à la vente
    await expect(sell(sellerId, dormant)).rejects.toMatchObject({ code: "DORMANT" });
    await release(sellerId, dormant);

    const { auctionId } = await sell(sellerId, dormant);
    expect(await copy(dormant)).toMatchObject({ status: "AUCTION", tradeState: "RELEASED" });
    await buyNowWith(prisma, { buyerId, auctionId, expectedPrice: 200, now: new Date(), rules });
    expect(await copy(dormant)).toEqual({ ownerId: buyerId, status: "COLLECTION", heritage: 2, keptByOwner: 0, tradeState: "DORMANT" });

    // Chez l'acheteur, elle ne se revend pas ; il lui faudrait son propre sceau (il n'en a pas)
    await expect(sell(buyerId, dormant)).rejects.toMatchObject({ code: "DORMANT" });
    await expect(release(buyerId, dormant)).rejects.toMatchObject({ code: "NO_SEAL" });
    expect(await copy(dormant)).toMatchObject({ ownerId: buyerId, tradeState: "DORMANT" });
    expect([await sealsOf(sellerId), await sealsOf(buyerId)]).toEqual([0, 0]);
  }, 60_000);
});
