import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { DEFAULT_BATTLE_RULES } from "@/lib/battle/config";
import { DEFAULT_RANKED_RULES } from "@/lib/ranked/defaults";
import { seededRng } from "@/lib/rng";
import { createPgAdapter } from "@/server/pg-adapter";
import { BattleError, startStoryBattleWith, type Ctx } from "./battle-core";

// Combat de l'histoire sur une vraie base (base de test isolée) : sauté sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/battle/story-battle.db.test.ts
// La fourchette de raretés du combat borne aussi l'équipe du joueur : une équipe GOLD ne part pas contre un combat
// limité à Black Rare, et rien n'est engagé ni retenu comme dernière équipe. Crée puis supprime ses données.

const url = process.env.DATABASE_URL_TEST;
const HOUR = 3_600_000;

describe.skipIf(!url)("combat de l'histoire : raretés de l'équipe (base réelle)", () => {
  const db = new PrismaClient({ adapter: createPgAdapter(url ?? "") });
  const prefix = `story-rarity-${randomUUID().slice(0, 8)}`;
  let userId: string, seriesId: string, worldId: string, nodeId: string;
  let golds: string[] = [];
  let rares: string[] = [];

  const ctx = (): Ctx => {
    const now = new Date();
    return { now, rules: DEFAULT_BATTLE_RULES, random: seededRng(7), dayStart: new Date(now.getTime() - 12 * HOUR), ranked: DEFAULT_RANKED_RULES, timeZone: "Europe/Paris" };
  };
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
      return "OK";
    } catch (e) {
      return e instanceof BattleError ? e.code : String(e);
    }
  };

  beforeAll(async () => {
    userId = (await db.user.create({ data: { username: `${prefix}-p`, isGuest: false }, select: { id: true } })).id;
    seriesId = (await db.series.create({ data: { type: "CUSTOM", titleRomaji: prefix }, select: { id: true } })).id;
    const card = (i: number, rarity: string) =>
      db.card.create({
        data: { name: `${prefix}-${rarity}-${i}`, origin: "CUSTOM", status: "PUBLISHED", imageUrl: "/icons/icon-512.png", favorites: 0, rarity, power: 40, ki: 40, searchText: prefix, seriesId },
        select: { id: true },
      });
    golds = (await Promise.all([1, 2, 3].map((i) => card(i, "GOLD")))).map((c) => c.id);
    rares = (await Promise.all([1, 2, 3].map((i) => card(i, "RARE")))).map((c) => c.id);
    await db.userCard.createMany({ data: [...golds, ...rares].map((cardId) => ({ ownerId: userId, cardId })) });
    // Ordre très bas : ce monde passe avant ceux déjà en base, il est donc ouvert ; son seul point est un départ
    worldId = (
      await db.storyWorld.create({
        data: { slug: prefix, name: { fr: "Test" }, lore: { fr: "" }, active: true, sortOrder: -1_000_000, backgroundUrl: "https://blob.example/story/a.webp", enemyMaxRarity: "BR" },
        select: { id: true },
      })
    ).id;
    nodeId = (await db.storyNode.create({ data: { worldId, key: "combat", kind: "COMBAT", x: 10, y: 10, title: { fr: "Combat" } }, select: { id: true } })).id;
  }, 30_000);

  afterAll(async () => {
    if (userId) {
      await db.battle.deleteMany({ where: { p1Id: userId } });
      await db.userCard.deleteMany({ where: { ownerId: userId } });
      await db.user.delete({ where: { id: userId } });
    }
    if (worldId) await db.storyWorld.delete({ where: { id: worldId } }).catch(() => {});
    await db.card.deleteMany({ where: { seriesId } });
    if (seriesId) await db.series.delete({ where: { id: seriesId } });
    await db.$disconnect();
  }, 30_000);

  it("refuse une équipe au-dessus de la rareté maximale, sans rien engager ni retenir", async () => {
    expect(await code(startStoryBattleWith(db, { userId, nodeId, cardIds: golds }, ctx()))).toBe("STORY_RARITY");
    // Une seule carte hors fourchette suffit
    expect(await code(startStoryBattleWith(db, { userId, nodeId, cardIds: [rares[0], rares[1], golds[0]] }, ctx()))).toBe("STORY_RARITY");
    const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { battleTeam: true } });
    expect(user.battleTeam).toEqual([]);
    expect(await db.userCard.count({ where: { ownerId: userId, status: "BATTLE" } })).toBe(0);
    expect(await db.battle.count({ where: { p1Id: userId } })).toBe(0);
  }, 30_000);

  it("lance la partie avec une équipe dans la fourchette, ennemis compris", async () => {
    expect(await code(startStoryBattleWith(db, { userId, nodeId, cardIds: rares }, ctx()))).toBe("OK");
    const battle = await db.battle.findFirstOrThrow({ where: { p1Id: userId, mode: "STORY" }, select: { p2Team: true, setup: true } });
    const setup = battle.setup as unknown as { teams: { cardId: string }[][] };
    const enemyIds = setup.teams[1].map((f) => f.cardId);
    const enemies = await db.card.findMany({ where: { id: { in: enemyIds } }, select: { rarity: true } });
    // Pas de GOLD en face non plus : la même fourchette borne les deux camps
    expect(enemies.every((c) => c.rarity !== "GOLD")).toBe(true);
    const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { battleTeam: true } });
    expect(user.battleTeam).toEqual(rares);
  }, 30_000);
});
