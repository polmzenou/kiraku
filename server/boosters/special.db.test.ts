import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { buildRarityTables, type CardPool } from "@/lib/boosters/draw";
import { DEFAULT_RULES, NO_BONUS } from "@/lib/boosters/fixtures";
import { seededRng } from "@/lib/boosters/rng";
import { createPgAdapter } from "@/server/pg-adapter";
import { grantSpecialBoostersWith, revokeSpecialBoosterWith } from "../admin/special-boosters-core";
import { openSpecialWith, type OpenType } from "./open-core";

// Boosters prestige / gravés sur une vraie base (base de test isolée) : sauté sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/boosters/special.db.test.ts
// Crée sa rareté, ses cartes, un type garanti, un admin et des joueurs jetables, puis supprime ce qu'il a créé.

const url = process.env.DATABASE_URL_TEST;
const E = "EPIC";

describe.skipIf(!url)("booster prestige / gravé (base réelle)", () => {
  const prisma = new PrismaClient({ adapter: createPgAdapter(url!) });
  const tag = randomBytes(4).toString("hex");
  const rarity = `TS${tag.toUpperCase()}`;
  const seriesId = `test-series-${tag}`;
  // Deux cartes de la rareté garantie, quatre Épiques pour les autres emplacements
  const special = [0, 1].map((i) => `test-special-${tag}-${i}`);
  const epics = [0, 1, 2, 3].map((i) => `test-special-${tag}-e${i}`);
  const cards = [...special, ...epics];
  const pool: CardPool = { [rarity]: special, [E]: epics };
  const draw = { ...DEFAULT_RULES, ...NO_BONUS, slotFloors: [E, E, E, E] };
  const tables = buildRarityTables(draw.rates);
  const users: string[] = [];
  let adminId = "";
  let type: OpenType;

  async function player() {
    const user = await prisma.user.create({ data: { username: `test-${randomBytes(4).toString("hex")}`, isGuest: false } });
    users.push(user.id);
    return user.id;
  }

  const grant = (userId: string, extra: { heritage?: number; engraving?: { printing: number; serial: number | null } | null; quantity?: number; cardIds?: string[] } = {}) =>
    grantSpecialBoostersWith(prisma, adminId, {
      userId,
      boosterTypeId: type.id,
      rarity,
      cardIds: extra.cardIds ?? special,
      quantity: extra.quantity ?? 1,
      heritage: extra.heritage ?? 0,
      engraving: extra.engraving ?? null,
      reason: "Test",
      message: null,
    });

  const open = (userId: string, specialId: string, seed = 7) =>
    openSpecialWith(prisma, { userId, specialId, type, rules: { draw }, tables, pool, rng: seededRng(seed) });

  const pending = (userId: string) => prisma.specialBooster.findMany({ where: { ownerId: userId, openedAt: null }, select: { id: true } });

  beforeAll(async () => {
    await prisma.rarityDefinition.create({ data: { key: rarity, nameFr: "Test", nameEn: "Test", sortOrder: 9_001, seal: "試" } });
    await prisma.series.create({ data: { id: seriesId, type: "ANIME", titleRomaji: "Spécial" } });
    await prisma.card.createMany({
      // Statut fixé par l'admin : sans rang, le déclencheur catalog_sync_card_identity archiverait ces cartes AniList
      data: cards.map((id, i) => ({
        id, name: `Carte ${i}`, imageUrl: "", favorites: 0, power: 10, ki: 10, seriesId, searchText: `carte ${i}`,
        rarity: special.includes(id) ? rarity : E, status: "PUBLISHED" as const, adminOverrides: ["status"],
      })),
    });
    const row = await prisma.boosterType.create({
      data: {
        slug: `test-special-${tag}`, kind: "GUARANTEED", family: "special", name: { fr: "Test" }, tagline: { fr: "Test" }, emblem: "試", theme: {},
        slotFloors: [E, E, E, E], featuredCardIds: [], poolCardIds: [], active: false, usesFreeStock: false, priceZeni: null,
        countsForPity: false, resetsPity: false, bonusEligible: false, guaranteed: rarity,
      },
    });
    type = { id: row.id, slug: row.slug, kind: "GUARANTEED", usesFreeStock: false, priceZeni: null, countsForPity: false, resetsPity: false, bonusEligible: false, includeCustom: true, guaranteed: rarity };
    const admin = await prisma.user.create({ data: { username: `test-admin-${tag}`, isGuest: false, role: "ADMIN" } });
    adminId = admin.id;
  }, 30_000);

  afterAll(async () => {
    const all = [...users, adminId].filter(Boolean);
    await prisma.$transaction([
      prisma.adminLog.deleteMany({ where: { adminId } }),
      prisma.teamGift.deleteMany({ where: { userId: { in: users } } }),
      prisma.notification.deleteMany({ where: { userId: { in: users } } }),
      prisma.specialBooster.deleteMany({ where: { ownerId: { in: users } } }),
      prisma.userCardOwner.deleteMany({ where: { ownerId: { in: users } } }),
      prisma.boosterOpening.deleteMany({ where: { userId: { in: users } } }),
      prisma.discovery.deleteMany({ where: { userId: { in: users } } }),
      prisma.userCard.deleteMany({ where: { ownerId: { in: users } } }),
      prisma.user.deleteMany({ where: { id: { in: all } } }),
      prisma.boosterType.deleteMany({ where: { id: type.id } }),
      prisma.card.deleteMany({ where: { id: { in: cards } } }),
      prisma.series.deleteMany({ where: { id: seriesId } }),
      prisma.rarityDefinition.deleteMany({ where: { key: rarity } }),
    ]);
    await prisma.$disconnect();
  }, 30_000);

  it("don puis ouverture : dernière carte de la rareté, prestige et numéro promis, provenance et compteur du tirage", async () => {
    const userId = await player();
    await grant(userId, { heritage: 3, engraving: { printing: 2, serial: 7 } });
    const [row] = await pending(userId);
    expect(row).toBeDefined();
    const gift = await prisma.teamGift.findFirstOrThrow({ where: { userId }, select: { kind: true, boosterTypeId: true, quantity: true } });
    expect(gift).toEqual({ kind: "BOOSTER", boosterTypeId: type.id, quantity: 1 });
    const notif = await prisma.notification.findFirstOrThrow({ where: { userId, type: "TEAM_GIFT" }, select: { payload: true } });
    expect(notif.payload).toMatchObject({ special: { heritage: 3, printing: 2, serial: 7 } });

    const { booster } = await open(userId, row.id);
    expect(booster.cards).toHaveLength(4);
    const last = booster.cards.at(-1)!;
    expect(last.rarity).toBe(rarity);
    expect(special).toContain(last.cardId);
    expect(last.heritage).toBe(3);
    expect(last.edition).toMatchObject({ printing: 2, serial: 7 });
    expect(booster.cards.slice(0, -1).every((c) => c.heritage === 0)).toBe(true);

    const copy = await prisma.userCard.findUniqueOrThrow({ where: { id: last.userCardId }, select: { heritage: true, printing: true, serial: true, ownerId: true } });
    expect(copy).toEqual({ heritage: 3, printing: 2, serial: 7, ownerId: userId });
    expect(await prisma.userCardOwner.count({ where: { userCardId: last.userCardId, via: "DRAW" } })).toBe(1);
    const counter = await prisma.cardPrinting.findUniqueOrThrow({ where: { cardId_printing: { cardId: last.cardId, printing: 2 } }, select: { taken: true } });
    expect(counter.taken).toEqual([7]);
    const done = await prisma.specialBooster.findUniqueOrThrow({ where: { id: row.id }, select: { openedAt: true, openingId: true } });
    expect(done.openedAt).not.toBeNull();
    expect(done.openingId).toBe(booster.id);
    const opening = await prisma.boosterOpening.findUniqueOrThrow({ where: { id: booster.id }, select: { editions: true, source: true } });
    expect(opening.source).toBe("CREDIT");
    expect(opening.editions).toEqual([{ position: 3, printing: 2, serial: 7, size: expect.any(Number), heritage: 3 }]);
    // Déjà ouvert : ne s'ouvre pas une deuxième fois
    await expect(open(userId, row.id)).rejects.toMatchObject({ code: "NO_BOOSTER" });
  }, 60_000);

  it("numéro déjà sorti sur une carte : la carte tirée est l'autre", async () => {
    // Le n°7 du tirage 2 est sorti au test précédent sur l'une des deux cartes : il ne reste que l'autre
    const taken = await prisma.cardPrinting.findMany({ where: { cardId: { in: special }, printing: 2 }, select: { cardId: true, taken: true } });
    const used = taken.filter((c) => c.taken.includes(7)).map((c) => c.cardId);
    expect(used).toHaveLength(1);
    const free = special.find((id) => !used.includes(id))!;
    const userId = await player();
    await grant(userId, { engraving: { printing: 2, serial: 7 }, quantity: 3 });
    const [first] = await pending(userId);
    const { booster } = await open(userId, first.id, 1);
    expect(booster.cards.at(-1)!.cardId).toBe(free);
    expect(booster.cards.at(-1)!.heritage).toBe(0);
    expect(booster.cards.at(-1)!.edition).toMatchObject({ printing: 2, serial: 7 });
    // Plus aucune carte libre pour le n°7 : l'ouverture échoue, le booster reste au joueur
    const [next] = await pending(userId);
    await expect(open(userId, next.id)).rejects.toMatchObject({ code: "SERIAL_UNAVAILABLE" });
    expect((await pending(userId)).map((p) => p.id)).toContain(next.id);
    // Et un nouveau don de ce numéro est refusé
    await expect(grant(userId, { engraving: { printing: 2, serial: 7 } })).rejects.toMatchObject({ code: "SERIAL_UNAVAILABLE" });
  }, 60_000);

  it("prestige seul : copie spéciale non gravée ; plafonné par prestige.heritageMax", async () => {
    const userId = await player();
    await grant(userId, { heritage: 5 });
    const [row] = await pending(userId);
    const { booster } = await open(userId, row.id, 11);
    const last = booster.cards.at(-1)!;
    expect(last.heritage).toBe(5);
    expect(last.edition).toBeNull();
    const copy = await prisma.userCard.findUniqueOrThrow({ where: { id: last.userCardId }, select: { heritage: true, printing: true } });
    expect(copy).toEqual({ heritage: 5, printing: null });
    expect(await prisma.userCardOwner.count({ where: { userCardId: last.userCardId } })).toBe(1);
    const opening = await prisma.boosterOpening.findUniqueOrThrow({ where: { id: booster.id }, select: { editions: true } });
    expect(opening.editions).toEqual([{ position: 3, heritage: 5 }]);

    await prisma.gameSetting.upsert({ where: { key: "prestige.heritageMax" }, create: { key: "prestige.heritageMax", value: 2 }, update: { value: 2 } });
    try {
      await expect(grant(userId, { heritage: 3 })).rejects.toMatchObject({ code: "HERITAGE_CAP" });
    } finally {
      await prisma.gameSetting.deleteMany({ where: { key: "prestige.heritageMax" } });
    }
  }, 60_000);

  it("retrait par l'admin d'un booster pas encore ouvert ; un joueur non admin ne peut pas donner", async () => {
    const userId = await player();
    await grant(userId, { heritage: 1 });
    const [row] = await pending(userId);
    await revokeSpecialBoosterWith(prisma, adminId, { id: row.id, reason: "Test" });
    expect(await pending(userId)).toHaveLength(0);
    await expect(revokeSpecialBoosterWith(prisma, adminId, { id: row.id, reason: "Test" })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const other = await player();
    await expect(grantSpecialBoostersWith(prisma, other, {
      userId, boosterTypeId: type.id, rarity, cardIds: special, quantity: 1, heritage: 1, engraving: null, reason: "Test", message: null,
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  }, 60_000);
});
