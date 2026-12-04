import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { createPgAdapter } from "@/server/pg-adapter";
import type { LotDeps } from "../economy/lots";
import { completeNodeInTx, completeStoryNodeWith, progressOf, StoryError } from "./story-core";

// Progression du mode histoire sur une vraie base (base de test isolée) : sauté sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/story/story.db.test.ts
// Monde : a (dialogue, embranchement exclusif) → b (coffre) | c (combat) → d (arrivée). Crée puis supprime ses données.

const url = process.env.DATABASE_URL_TEST;
const deps: LotDeps = { rng: () => 0, loadPool: async () => ({}), duplicateGuard: async () => null } as unknown as LotDeps;

describe.skipIf(!url)("mode histoire (base réelle)", () => {
  const prisma = new PrismaClient({ adapter: createPgAdapter(url!) });
  const tag = randomBytes(4).toString("hex");
  let userId: string;
  let worldId: string;
  const ids: Record<string, string> = {};

  const coins = async () => (await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { coins: true } })).coins;
  const code = async (p: Promise<unknown>) => {
    try {
      await p;
      return null;
    } catch (e) {
      return e instanceof StoryError ? e.code : String(e);
    }
  };

  beforeAll(async () => {
    userId = (await prisma.user.create({ data: { username: `story-${tag}`, isGuest: false }, select: { id: true } })).id;
    // Ordre très bas : ce monde passe avant ceux déjà en base, il est donc ouvert
    worldId = (
      await prisma.storyWorld.create({
        data: { slug: `test-${tag}`, name: { fr: "Test" }, lore: { fr: "" }, active: true, sortOrder: -1_000_000, backgroundUrl: "https://blob.example/story/a.webp", rewardZeni: 100 },
        select: { id: true },
      })
    ).id;
    const node = (key: string, kind: "DIALOGUE" | "CHEST" | "COMBAT", rewardZeni: number, exclusive = false) =>
      prisma.storyNode.create({ data: { worldId, key, kind, x: 10, y: 10, title: { fr: key }, rewardZeni, exclusive }, select: { id: true } });
    ids.a = (await node("a", "DIALOGUE", 10, true)).id;
    ids.b = (await node("b", "CHEST", 20)).id;
    ids.c = (await node("c", "COMBAT", 30)).id;
    ids.d = (await node("d", "DIALOGUE", 5)).id;
    await prisma.storyEdge.createMany({
      data: [
        { fromId: ids.a, toId: ids.b },
        { fromId: ids.a, toId: ids.c },
        { fromId: ids.b, toId: ids.d },
        { fromId: ids.c, toId: ids.d },
      ],
    });
  }, 30_000);

  afterAll(async () => {
    if (worldId) await prisma.storyWorld.delete({ where: { id: worldId } }).catch(() => {});
    if (userId) {
      await prisma.coinTransaction.deleteMany({ where: { userId } });
      await prisma.user.delete({ where: { id: userId } });
    }
    await prisma.$disconnect();
  }, 30_000);

  it("refuse une étape verrouillée, puis valide le départ une seule fois", async () => {
    expect(await code(completeStoryNodeWith(prisma, { userId, nodeId: ids.b }, deps))).toBe("LOCKED");
    const before = await coins();
    const done = await completeStoryNodeWith(prisma, { userId, nodeId: ids.a }, deps);
    expect(done.reward.zeni).toBe(10);
    expect(await coins()).toBe(before + 10);
    expect(await code(completeStoryNodeWith(prisma, { userId, nodeId: ids.a }, deps))).toBe("ALREADY_DONE");
    expect(await coins()).toBe(before + 10);
  }, 30_000);

  it("un combat ne se valide pas à la main", async () => {
    expect(await code(completeStoryNodeWith(prisma, { userId, nodeId: ids.c }, deps))).toBe("NEEDS_BATTLE");
  }, 30_000);

  it("prendre une branche exclusive ferme l'autre", async () => {
    await completeStoryNodeWith(prisma, { userId, nodeId: ids.b }, deps);
    const world = (await progressOf(prisma, userId)).find((w) => w.worldId === worldId)!;
    expect(world.states.get(ids.c)).toBe("closed");
    expect(world.states.get(ids.d)).toBe("open");
  }, 30_000);

  it("l'arrivée verse la récompense du monde, une seule fois", async () => {
    const before = await coins();
    const done = await completeStoryNodeWith(prisma, { userId, nodeId: ids.d }, deps);
    expect(done.worldReward?.zeni).toBe(100);
    expect(done.worldCompleted).toBe(true);
    expect(await coins()).toBe(before + 5 + 100);
    // Victoire tardive sur la branche fermée (hook de fin de combat) : rien de plus n'est versé
    const late = await prisma.$transaction((tx) => completeNodeInTx(tx, { userId, nodeId: ids.c, now: new Date() }, deps)).catch((e) => e);
    expect(late).toBeInstanceOf(StoryError);
    expect(await coins()).toBe(before + 5 + 100);
  }, 30_000);
});
