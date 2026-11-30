import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { expect, it } from "vitest";

it("ajoute les fêtes sans changer les réglages existants et sans les rendre tirables ailleurs", async () => {
  const db = new PGlite({ extensions: { pg_trgm } });
  const target = "20261130120100_raretes_evenement";
  const root = resolve("prisma/migrations");
  try {
    for (const folder of readdirSync(root).filter((f) => /^\d/.test(f) && f < target).sort()) {
      await db.exec(readFileSync(resolve(root, folder, "migration.sql"), "utf8"));
    }
    await db.exec(`DELETE FROM "GameSetting" WHERE key IN ('booster.rates','collection.recycleValues','prestige.requiredCount','gifts.allowedRarities');
      INSERT INTO "GameSetting" (key,value,"updatedAt") VALUES
      ('booster.rates','{"COMMON":60000,"MYTHIC":20}',now()),
      ('collection.recycleValues','{"LEGENDARY":60,"MYTHIC":200}',now()),
      ('prestige.requiredCount','{"COMMON":10}',now()),
      ('gifts.allowedRarities','["COMMON"]',now());`);
    await db.exec(readFileSync(resolve(root, target, "migration.sql"), "utf8"));
    const defs = (await db.query<{ key: string; sortOrder: number; variantRequired: boolean; legacyBase: string }>(`SELECT key,"sortOrder","variantRequired","legacyBase" FROM "RarityDefinition" WHERE key IN ('NOEL','HALLOWEEN','PAQUES') ORDER BY key`)).rows;
    expect(defs).toHaveLength(3);
    expect(defs.every((r) => r.sortOrder === 450 && !r.variantRequired && r.legacyBase === "LEGENDARY")).toBe(true);
    const values = new Map((await db.query<{ key: string; value: unknown }>(`SELECT key,value FROM "GameSetting"`)).rows.map((r) => [r.key, r.value]));
    expect(values.get("booster.rates")).toEqual({ COMMON: 60000, MYTHIC: 20, NOEL: 0, HALLOWEEN: 0, PAQUES: 0 });
    expect(values.get("collection.recycleValues")).toMatchObject({ LEGENDARY: 60, MYTHIC: 200, NOEL: 130 });
    expect(values.get("prestige.requiredCount")).toEqual({ COMMON: 10, NOEL: 0, HALLOWEEN: 0, PAQUES: 0 });
    expect(values.get("gifts.allowedRarities")).toEqual(["COMMON", "NOEL", "HALLOWEEN", "PAQUES"]);
    expect((await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name='BoosterType' AND column_name='rateOverrides'`)).rows).toHaveLength(1);
  } finally { await db.close(); }
}, 30_000);
