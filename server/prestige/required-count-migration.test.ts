import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { describe, expect, it } from "vitest";
import { parseSetting } from "@/lib/settings/defaults";

const MIGRATION = "20261130120000_prestige_seuil_en_cartes";

async function migratedDb() {
  const db = new PGlite({ extensions: { pg_trgm } });
  const root = resolve("prisma/migrations");
  for (const folder of readdirSync(root).filter((f) => /^\d/.test(f) && f < MIGRATION).sort()) {
    await db.exec(readFileSync(resolve(root, folder, "migration.sql"), "utf8"));
  }
  await db.exec(`INSERT INTO "Series" (id,type,"titleRomaji",genres,tags) VALUES ('s','CUSTOM','Univers','{}','{}');`);
  // 10 Communes et 3 Mythiques publiées, une Mythique en brouillon (ne compte pas)
  const cards: [string, string, string][] = [
    ...Array.from({ length: 10 }, (_, i) => [`c${i}`, "COMMON", "PUBLISHED"] as [string, string, string]),
    ["m0", "MYTHIC", "PUBLISHED"], ["m1", "MYTHIC", "PUBLISHED"], ["m2", "MYTHIC", "PUBLISHED"], ["m3", "MYTHIC", "DRAFT"],
  ];
  for (const [id, rarity, status] of cards) {
    await db.query(
      `INSERT INTO "Card" (id,name,"imageUrl",favorites,"rarityKey",power,ki,"seriesId","searchText","updatedAt",origin,status)
       VALUES ($1,$1,'',0,$2,10,10,'s',$1,now(),'CUSTOM',$3::"CatalogCardStatus")`,
      [id, rarity, status],
    );
  }
  return { db, sql: readFileSync(resolve(root, MIGRATION, "migration.sql"), "utf8") };
}

const setting = async (db: PGlite, key: string) => (await db.query<{ value: unknown }>(`SELECT value FROM "GameSetting" WHERE key=$1`, [key])).rows[0]?.value;

describe("migration du seuil du prestige en nombre de cartes", () => {
  it("convertit le pourcentage enregistré avec les cartes publiées, arrondi au supérieur", async () => {
    const { db, sql } = await migratedDb();
    try {
      await db.exec(`DELETE FROM "GameSetting" WHERE key LIKE 'prestige.required%';
        INSERT INTO "GameSetting" (key,value,"updatedAt") VALUES ('prestige.requiredPercent','{"COMMON":85,"MYTHIC":50,"AR":40,"RARE":0}',now());`);
      await db.exec(sql);
      // 10 × 85 % = 8,5 → 9 ; 3 × 50 % = 1,5 → 2 ; AR sans carte publiée → 0 ; RARE réglée à 0 reste 0
      const value = await setting(db, "prestige.requiredCount");
      expect(value).toEqual({ COMMON: 9, MYTHIC: 2, AR: 0, RARE: 0 });
      // Le nouveau code lit la valeur telle quelle ; l'ancienne ligne reste pour la version encore en ligne
      expect(parseSetting("prestige.requiredCount", value)).toEqual(value);
      expect(await setting(db, "prestige.requiredPercent")).toMatchObject({ COMMON: 85 });

      // Rejouée, elle ne touche plus au réglage (l'admin a pu le changer entre-temps)
      await db.exec(`UPDATE "GameSetting" SET value='{"COMMON":4}' WHERE key='prestige.requiredCount'`);
      await db.exec(sql);
      expect(await setting(db, "prestige.requiredCount")).toEqual({ COMMON: 4 });
    } finally {
      await db.close();
    }
  }, 120_000);

  it("part des anciennes valeurs par défaut quand l'admin n'avait rien enregistré", async () => {
    const { db, sql } = await migratedDb();
    try {
      await db.exec(`DELETE FROM "GameSetting" WHERE key LIKE 'prestige.required%';`);
      await db.exec(sql);
      // COMMON 85 % de 10 → 9, MYTHIC 70 % de 3 → 3, raretés sans carte publiée → 0
      expect(await setting(db, "prestige.requiredCount")).toMatchObject({ COMMON: 9, MYTHIC: 3, LEGENDARY: 0, XR: 0 });
    } finally {
      await db.close();
    }
  }, 120_000);
});
