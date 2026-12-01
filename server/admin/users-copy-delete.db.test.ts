import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { createPgAdapter } from "@/server/pg-adapter";
import { mutateAdminUserWith } from "./users-core";

const url = process.env.DATABASE_URL_TEST;

describe.skipIf(!url)("suppression d’exemplaires (base isolée)", () => {
  const db = new PrismaClient({ adapter: createPgAdapter(url ?? "") });
  const prefix = `copy-delete-${randomUUID().slice(0, 8)}`;
  let admin: string, owner: string, bidder: string, cardId: string, seriesId: string, boosterId: string, typeId: string;
  const remove = (userCardId: string) => mutateAdminUserWith(db, admin, { kind: "copyDelete", userId: owner, userCardId, reason: "Test du retrait" });
  beforeAll(async () => {
    const users = [];
    for (const [i, role] of ["ADMIN", "USER", "USER"].entries()) {
      users.push(await db.user.create({ data: { username: `${prefix}-${i}`, role: role as "ADMIN" | "USER", coins: i === 2 ? 800 : 1000 } }));
    }
    [admin, owner, bidder] = users.map((u) => u.id);
    const series = await db.series.create({ data: { type: "CUSTOM", titleRomaji: prefix } }); seriesId = series.id;
    const card = await db.card.create({ data: { name: prefix, origin: "CUSTOM", status: "PUBLISHED", imageUrl: "/icons/icon-512.png", favorites: 0, rarity: "COMMON", power: 10, ki: 10, searchText: prefix, seriesId } }); cardId = card.id;
    const booster = await db.boosterType.create({ data: { slug: prefix, kind: "STANDARD", family: "standard", name: { fr: prefix }, tagline: {}, emblem: "福", theme: {}, filter: {} } }); boosterId = booster.id;
    const type = await db.expeditionType.create({ data: { slug: prefix, name: { fr: prefix }, minRarity: "COMMON", risk: "SAFE", durationMinutes: 10, baseSuccessPct: 100, maxSuccessPct: 100, maxTriumphPct: 0, boosterTypeId: boosterId } }); typeId = type.id;
  }, 30_000);

  afterAll(async () => {
    // Seulement les lignes créées par cette suite, y compris si un test échoue.
    if (owner) await db.auction.deleteMany({ where: { sellerId: owner } });
    if (admin) await db.adminLog.deleteMany({ where: { adminId: admin } });
    await db.user.deleteMany({ where: { username: { startsWith: prefix } } });
    if (typeId) await db.expeditionType.delete({ where: { id: typeId } });
    if (boosterId) await db.boosterType.delete({ where: { id: boosterId } });
    if (cardId) await db.card.delete({ where: { id: cardId } });
    if (seriesId) await db.series.delete({ where: { id: seriesId } });
    await db.$disconnect();
  });

  it("annule la vente et conserve soldes + séquestre, avec une seule ligne de remboursement", async () => {
    const copy = await db.userCard.create({ data: { ownerId: owner, cardId, status: "AUCTION" } });
    const auction = await db.auction.create({ data: { sellerId: owner, userCardId: copy.id, cardId, price: 100, startPrice: 100, currentBid: 200, currentBidderId: bidder, bidCount: 1, feeBp: 500, endsAt: new Date(Date.now() + 60_000) } });
    const before = (await db.user.aggregate({ where: { id: { in: [owner, bidder] } }, _sum: { coins: true } }))._sum.coins! + 200;
    await remove(copy.id);
    expect(await db.userCard.findUnique({ where: { id: copy.id } })).toBeNull();
    expect(await db.auction.findUnique({ where: { id: auction.id } })).toMatchObject({ status: "CANCELLED", userCardId: null });
    expect((await db.user.aggregate({ where: { id: { in: [owner, bidder] } }, _sum: { coins: true } }))._sum.coins).toBe(before);
    expect(await db.coinTransaction.findMany({ where: { refId: auction.id } })).toEqual([expect.objectContaining({ userId: bidder, amount: 200, reason: "BID_REFUND" })]);
    expect(await db.notification.count({ where: { userId: owner, type: "TEAM_CARD_REMOVED", refId: cardId } })).toBe(1);
  });

  it("laisse l’expédition active, ses cartes et gains figés, et retire la copie de toutes les vitrines", async () => {
    const copy = await db.userCard.create({ data: { ownerId: owner, cardId, status: "EXPEDITION" } });
    const other = await db.userCard.create({ data: { ownerId: owner, cardId, status: "EXPEDITION" } });
    const snapshot = { v: 1, rewards: { SUCCESS: { zeni: 150 } }, bonuses: [10, 10] };
    const expedition = await db.expedition.create({ data: { userId: owner, typeId, dayKey: "2026-12-01", slot: 0, userCardIds: [copy.id, other.id], cardIds: [cardId, cardId], endsAt: new Date(Date.now() + 600_000), successPct: 8000, triumphPct: 500, snapshot } });
    const showcase = await db.showcase.create({ data: { userId: owner, name: prefix.slice(0,32), sortOrder: 0, layout: "single", items: { create: { position: 1, userCardId: copy.id } } } });
    await remove(copy.id);
    expect(await db.expedition.findUnique({ where: { id: expedition.id } })).toMatchObject({ status: "ACTIVE", userCardIds: [other.id], cardIds: [cardId, cardId], successPct: 8000, triumphPct: 500, snapshot });
    expect(await db.showcaseItem.count({ where: { showcaseId: showcase.id } })).toBe(0);
    expect(await db.userCard.findUnique({ where: { id: other.id } })).toMatchObject({ status: "EXPEDITION" });
  });

  it("ferme une table ouverte et garde le séquestre casino cohérent", async () => {
    const copy = await db.userCard.create({ data: { ownerId: owner, cardId, status: "CASINO" } });
    const flip = await db.coinFlip.create({ data: { creatorId: owner, creatorUserCardId: copy.id, creatorCardId: cardId, creatorRarity: "COMMON", creatorSide: "OMOTE", tierOrder: 0, seed: "00".repeat(32), seedHash: "00".repeat(32), expiresAt: new Date(Date.now() + 600_000) } });
    await remove(copy.id);
    expect(await db.coinFlip.findUnique({ where: { id: flip.id } })).toMatchObject({ status: "CANCELLED" });
    expect(await db.coinFlip.count({ where: { creatorId: owner, status: "OPEN" } })).toBe(await db.userCard.count({ where: { ownerId: owner, status: "CASINO" } }));
  });

  it("retire du combat : la place en file est rendue, le reste de l’équipe revient, les découvertes restent", async () => {
    const team = [];
    for (let i = 0; i < 3; i++) team.push((await db.userCard.create({ data: { ownerId: owner, cardId, status: "BATTLE" } })).id);
    await db.battleQueue.create({ data: { userId: owner, mode: "EXHIBITION", rankPoints: 0, team } });
    await db.discovery.upsert({ where: { userId_cardId: { userId: owner, cardId } }, create: { userId: owner, cardId }, update: {} });
    await remove(team[0]);
    expect(await db.userCard.findUnique({ where: { id: team[0] } })).toBeNull();
    expect(await db.battleQueue.findUnique({ where: { userId: owner } })).toBeNull();
    expect((await db.userCard.findMany({ where: { id: { in: team.slice(1) } } })).map((c) => c.status)).toEqual(["COLLECTION", "COLLECTION"]);
    expect(await db.discovery.count({ where: { userId: owner, cardId } })).toBe(1);
  });

  it("« Retirer des exemplaires » emporte une carte en vitrine d’un joueur banni", async () => {
    await db.userCard.deleteMany({ where: { ownerId: owner } });
    await db.user.update({ where: { id: owner }, data: { bannedAt: new Date() } });
    const shown = await db.userCard.create({ data: { ownerId: owner, cardId } });
    const showcase = await db.showcase.create({ data: { userId: owner, name: `${prefix}-b`.slice(0, 32), sortOrder: 1, layout: "single", items: { create: { position: 1, userCardId: shown.id } } } });
    await mutateAdminUserWith(db, admin, { kind: "card", mode: "REMOVE", amount: 1, userId: owner, cardId, reason: "Test du retrait", message: null });
    expect(await db.userCard.findUnique({ where: { id: shown.id } })).toBeNull();
    expect(await db.showcaseItem.count({ where: { showcaseId: showcase.id } })).toBe(0);
    await db.user.update({ where: { id: owner }, data: { bannedAt: null } });
  });

  it("supprime tous les exemplaires de la carte, en vente comme en collection, avec une seule notification", async () => {
    await db.userCard.deleteMany({ where: { ownerId: owner } });
    await db.notification.deleteMany({ where: { userId: owner } });
    const kept = await db.userCard.create({ data: { ownerId: owner, cardId } });
    const sold = await db.userCard.create({ data: { ownerId: owner, cardId, status: "AUCTION" } });
    const auction = await db.auction.create({ data: { sellerId: owner, userCardId: sold.id, cardId, price: 100, startPrice: 100, feeBp: 500, endsAt: new Date(Date.now() + 60_000) } });
    await mutateAdminUserWith(db, admin, { kind: "cardPurge", userId: owner, cardId, reason: "Test du retrait" });
    expect(await db.userCard.count({ where: { id: { in: [kept.id, sold.id] } } })).toBe(0);
    expect(await db.auction.findUnique({ where: { id: auction.id } })).toMatchObject({ status: "CANCELLED" });
    expect(await db.notification.count({ where: { userId: owner, type: "TEAM_CARD_REMOVED" } })).toBe(1);
  });
});
