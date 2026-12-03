import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { describe, expect, it } from "vitest";
import { VISUAL_PRESETS } from "@/lib/catalog/appearance";
import { BASE_DEFINITIONS } from "@/lib/catalog/definitions";

describe("migration de la rareté Kinema sur PostgreSQL isolé", () => {
  it("place KR entre l'Esprit et XR, au poids moyen, et complète les réglages sans écraser", async () => {
    const db = new PGlite({ extensions: { pg_trgm } });
    try {
      const root = resolve("prisma/migrations"), migration = "20261203150000_rarete_kinema";
      for (const folder of readdirSync(root).filter((f) => /^\d/.test(f) && f < migration).sort()) {
        await db.exec(readFileSync(resolve(root, folder, "migration.sql"), "utf8"));
      }
      await db.exec(`
        DELETE FROM "GameSetting" WHERE key IN ('booster.rates','collection.recycleValues','battle.keywordsByRarity','market.maxPriceByRarity',
          'booster.duplicateGuardRarities','trades.allowedRarities','gifts.allowedRarities','listings.allowedRarities','casino.coinflip.allowedRarities',
          'battle.ultimateRarities','prestige.requiredCount','prestige.printing.chanceBp','prestige.printing.sizes');
        INSERT INTO "GameSetting" (key,value,"updatedAt") VALUES
          ('booster.rates','{"COMMON":80,"MYTHIC":15,"SR":5,"XR":2}',now()),
          ('collection.recycleValues','{"MYTHIC":200,"SR":2000,"XR":3000}',now()),
          ('battle.keywordsByRarity','{"MYTHIC":2,"SR":3,"XR":4}',now()),
          ('market.maxPriceByRarity','{"MYTHIC":5000,"SR":90000}',now()),
          ('booster.duplicateGuardRarities','["MYTHIC","SR","XR"]',now()),
          ('trades.allowedRarities','["COMMON","KR"]',now()),
          ('gifts.allowedRarities','[]',now()),
          ('casino.coinflip.allowedRarities','["MYTHIC"]',now()),
          ('battle.ultimateRarities','["GOLD","MR","SR","XR"]',now()),
          ('prestige.requiredCount','{"MYTHIC":140,"SR":12}',now()),
          ('prestige.printing.chanceBp','{"MYTHIC":200,"XR":300}',now());
      `);
      const sql = readFileSync(resolve(root, migration, "migration.sql"), "utf8");
      await db.exec(sql);

      const rows = (await db.query<{ key: string; nameFr: string; nameEn: string; sortOrder: number; seal: string; appearance: unknown; legacyBase: string; variantRequired: boolean }>(
        `SELECT key, "nameFr", "nameEn", "sortOrder", seal, appearance, "legacyBase", "variantRequired" FROM "RarityDefinition" WHERE "sortOrder" >= 750 ORDER BY "sortOrder", key`)).rows;
      expect(rows.map((r) => [r.key, r.sortOrder])).toEqual([["SR", 750], ["KR", 775], ["XR", 800]]);
      const kr = rows.find((r) => r.key === "KR")!;
      expect(kr).toMatchObject({ nameFr: "Kinema", nameEn: "Kinema", seal: "映", legacyBase: "MYTHIC", variantRequired: true });
      // La migration, le préréglage et le repli sans base disent la même chose
      expect(kr.appearance).toEqual(VISUAL_PRESETS.KR);
      expect(BASE_DEFINITIONS.find((d) => d.key === "KR")).toMatchObject({ nameFr: kr.nameFr, nameEn: kr.nameEn, sortOrder: 775, seal: kr.seal, appearance: kr.appearance, variantRequired: true });

      const setting = async (key: string) => (await db.query<{ value: unknown }>(`SELECT value FROM "GameSetting" WHERE key=$1`, [key])).rows[0]?.value;
      // Entre l'Esprit (5) et XR (2) : la moyenne arrondie au-dessus
      expect(await setting("booster.rates")).toEqual({ COMMON: 80, MYTHIC: 15, SR: 5, XR: 2, KR: 4 });
      expect(await setting("collection.recycleValues")).toEqual({ MYTHIC: 200, SR: 2000, XR: 3000, KR: 2500 });
      expect(await setting("battle.keywordsByRarity")).toEqual({ MYTHIC: 2, SR: 3, XR: 4, KR: 3 });
      expect(await setting("market.maxPriceByRarity")).toEqual({ MYTHIC: 5000, SR: 90000, KR: 90000 });
      expect(await setting("booster.duplicateGuardRarities")).toEqual(["MYTHIC", "SR", "XR", "KR"]);
      expect(await setting("trades.allowedRarities")).toEqual(["COMMON", "KR"]);
      expect(await setting("gifts.allowedRarities")).toEqual(["KR"]);
      expect(await setting("casino.coinflip.allowedRarities")).toEqual(["MYTHIC", "KR"]);
      expect(await setting("battle.ultimateRarities")).toEqual(["GOLD", "MR", "SR", "XR", "KR"]);
      expect(await setting("prestige.requiredCount")).toEqual({ MYTHIC: 140, SR: 12, KR: 12 });
      expect(await setting("prestige.printing.chanceBp")).toEqual({ MYTHIC: 200, XR: 300, KR: 300 });
      expect(await setting("listings.allowedRarities")).toBeUndefined();
      expect(await setting("prestige.printing.sizes")).toBeUndefined();

      // Rejouée, elle ne change plus rien ; un poids réglé entre-temps reste, une règle coupée reste coupée
      await db.exec(`UPDATE "GameSetting" SET value = value || '{"KR":9}' WHERE key='booster.rates'`);
      await db.exec(`UPDATE "GameSetting" SET value='[]' WHERE key='booster.duplicateGuardRarities'`);
      await db.exec(sql);
      expect(await setting("booster.rates")).toMatchObject({ KR: 9 });
      expect(await setting("trades.allowedRarities")).toEqual(["COMMON", "KR"]);
      expect(await setting("booster.duplicateGuardRarities")).toEqual([]);
      expect((await db.query(`SELECT 1 FROM "RarityDefinition" WHERE key='KR'`)).rows).toHaveLength(1);
    } finally {
      await db.close();
    }
  }, 120_000);
});
