import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { createPgAdapter } from "@/server/pg-adapter";
import { AchievementClaimError, claimAchievementsWith } from "./claim-core";

// Récompenses des succès sur une vraie base (base de test isolée) : sauté sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/achievements/claim.db.test.ts
// Crée un joueur et un type de booster jetables, puis supprime ce qu'il a créé.

const url = process.env.DATABASE_URL_TEST;

describe.skipIf(!url)("réclamation des succès (base réelle)", () => {
  const db = new PrismaClient({ adapter: createPgAdapter(url!) });
  const prefix = `claim-${randomBytes(4).toString("hex")}`;
  let userId = "";
  let boosterId = "";
  const now = new Date("2026-12-02T12:00:00Z");
  const rewards = new Map([
    ["booster-1", { zeni: 500, boosters: 0 }],
    ["booster-2", { zeni: 1_500, boosters: 2 }],
    // Pas débloqué : ignoré
    ["booster-3", { zeni: 2_500, boosters: 3 }],
  ]);

  beforeAll(async () => {
    const user = await db.user.create({ data: { username: prefix, isGuest: false, coins: 100 } });
    userId = user.id;
    const booster = await db.boosterType.create({ data: { slug: prefix, kind: "RARITY", family: "standard", name: { fr: prefix }, tagline: {}, emblem: "金", theme: {}, filter: {} } });
    boosterId = booster.id;
    await db.userAchievement.createMany({ data: [{ userId, key: "booster-1" }, { userId, key: "booster-2" }] });
  }, 30_000);

  afterAll(async () => {
    if (userId) await db.user.deleteMany({ where: { id: userId } });
    if (boosterId) await db.boosterType.delete({ where: { id: boosterId } });
    await db.$disconnect();
  });

  it("paie une seule fois, même réclamé deux fois en parallèle", async () => {
    const results = await Promise.allSettled([
      claimAchievementsWith(db, { userId, rewards, boosterSlug: prefix, now }),
      claimAchievementsWith(db, { userId, rewards, boosterSlug: prefix, now }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    expect(ok).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(AchievementClaimError);
    expect((failed.reason as AchievementClaimError).code).toBe("NOTHING");

    const { claimed, grant } = (ok[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof claimAchievementsWith>>>).value;
    expect(claimed).toEqual(["booster-1", "booster-2"]);
    expect(grant).toMatchObject({ zeni: 2_000, coins: 2_100, boosters: [{ boosterTypeId: boosterId, count: 2 }] });

    const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { coins: true } });
    expect(user.coins).toBe(2_100);
    const ledger = await db.coinTransaction.findMany({ where: { userId, reason: "ACHIEVEMENT" }, orderBy: { refId: "asc" }, select: { amount: true, refId: true } });
    expect(ledger).toEqual([{ amount: 500, refId: "booster-1" }, { amount: 1_500, refId: "booster-2" }]);
    const credit = await db.boosterCredit.findUnique({ where: { userId_boosterTypeId: { userId, boosterTypeId: boosterId } }, select: { count: true } });
    expect(credit?.count).toBe(2);
    const rows = await db.userAchievement.findMany({ where: { userId }, select: { key: true, claimedAt: true } });
    expect(rows.every((r) => r.claimedAt !== null)).toBe(true);
  });

  it("un type de booster introuvable ne retire rien et ne marque rien", async () => {
    await db.userAchievement.create({ data: { userId, key: "booster-3" } });
    await expect(claimAchievementsWith(db, { userId, rewards, boosterSlug: `${prefix}-absent`, now })).rejects.toMatchObject({ code: "NO_BOOSTER_TYPE" });
    const row = await db.userAchievement.findUniqueOrThrow({ where: { userId_key: { userId, key: "booster-3" } }, select: { claimedAt: true } });
    expect(row.claimedAt).toBeNull();
  });
});
