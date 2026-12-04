import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

const reader = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({ prisma: { $queryRaw: reader.query } }));
// Décompte du catalogue et registre des raretés : lus d'habitude par des caches, fixés ici
vi.mock("../catalog/queries", () => ({
  getCatalogStats: async () => ({ total: 9, byRarity: { MYTHIC: 5, LEGENDARY: 2, RARE: 1, COMMON: 1 } }),
  getRevealedRarities: async () => ["COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY", "MYTHIC"],
}));
vi.mock("../catalog/rarities", () => ({ getRarities: async () => ["COMMON", "UNCOMMON", "RARE", "EPIC", "LEGENDARY", "MYTHIC"] }));
import { albumOwnedSql, getAlbumPage } from "../collection/albums";
import { getCollectionSummary } from "../collection/queries";
import { eligibilityWith } from "./prestige-core";

// Refonte du prestige, lot 3 : lectures sur le schéma à jour (toutes les migrations rejouées dans un Postgres isolé).
// Seuls les exemplaires ordinaires comptent pour les quotas du passage (accès et bouton « Évoluer ») ; une carte
// possédée lors d'un passage (Discovery.albumAt) reste dans son album, même recyclée depuis.

describe("quotas ordinaires et albums conservés, sur le schéma à jour", () => {
  const db = new PGlite({ extensions: { pg_trgm } });
  const queryRaw = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = Prisma.sql(strings, ...values);
    return (await db.query(query.text, [...query.values])).rows;
  };

  beforeAll(async () => {
    const root = resolve("prisma/migrations");
    for (const folder of readdirSync(root).filter((f) => /^\d/.test(f)).sort()) {
      await db.exec(readFileSync(resolve(root, folder, "migration.sql"), "utf8"));
    }
    await db.exec(`INSERT INTO "Series" (id,type,"titleRomaji",genres,tags) VALUES
        ('s1','CUSTOM','Quotas','{}','{}'), ('s2','CUSTOM','Gardée','{}','{}'), ('s3','CUSTOM','Souvenir','{}','{}'), ('s4','CUSTOM','Inconnue','{}','{}');
      INSERT INTO "User" (id,username) VALUES ('p','Passeur'), ('q','Autre');`);
    // id, série, rareté, rang, statut, spoil
    const cards: [string, string, string, number, string, boolean][] = [
      ["m1", "s1", "MYTHIC", 1, "PUBLISHED", false],
      ["m2", "s1", "MYTHIC", 2, "PUBLISHED", false],
      ["m3", "s1", "MYTHIC", 3, "PUBLISHED", false],
      ["l1", "s1", "LEGENDARY", 4, "PUBLISHED", false],
      ["d1", "s1", "MYTHIC", 5, "DRAFT", false],
      ["g1", "s2", "MYTHIC", 6, "PUBLISHED", false],
      ["g2", "s2", "LEGENDARY", 7, "PUBLISHED", false],
      ["g3", "s2", "COMMON", 8, "PUBLISHED", false],
      ["h1", "s3", "MYTHIC", 9, "PUBLISHED", false],
      ["h2", "s3", "RARE", 10, "PUBLISHED", true],
      ["k1", "s4", "MYTHIC", 11, "PUBLISHED", false],
    ];
    for (const [id, series, rarity, rank, status, spoiler] of cards) {
      await db.query(
        `INSERT INTO "Card" (id,name,"imageUrl",favorites,rank,"rarityKey",power,ki,"seriesId","searchText","updatedAt",origin,status,spoiler)
         VALUES ($1,$1,$2,0,$3,$4,10,10,$5,$1,now(),'CUSTOM',$6,$7)`,
        [id, `https://img/${id}.jpg`, rank, rarity, series, status, spoiler],
      );
    }
    await db.exec(`INSERT INTO "CardPrinting" ("cardId",printing,size) VALUES ('m3',1,10);
      INSERT INTO "UserCard" (id,"ownerId","cardId",status,heritage,printing,serial,"tradeState") VALUES
        -- Quotas : m1 et m2 ordinaires (m2 en vente : tous statuts), m3 seulement gravée, l1 seulement en carte Prestige,
        -- d1 ordinaire mais en brouillon
        ('p-m1','p','m1','COLLECTION',0,NULL,NULL,'FREE'),
        ('p-m2','p','m2','AUCTION',0,NULL,NULL,'FREE'),
        ('p-m3','p','m3','COLLECTION',0,1,1,'FREE'),
        ('p-l1','p','l1','COLLECTION',2,NULL,NULL,'ACTIVE'),
        ('p-d1','p','d1','COLLECTION',0,NULL,NULL,'FREE'),
        -- Albums : g3 possédée pour de vrai
        ('p-g3','p','g3','COLLECTION',0,NULL,NULL,'FREE'),
        -- Un autre joueur : rien de lui ne compte pour p
        ('q-k1','q','k1','COLLECTION',0,NULL,NULL,'FREE');
      INSERT INTO "Discovery" ("userId","cardId","albumAt") VALUES
        -- g1 possédée lors d'un passage puis recyclée ; g2 découverte sans avoir été gardée par un passage
        ('p','g1','2026-11-20 10:00'), ('p','g2',NULL),
        -- h2 seulement dans l'album (gardée d'un passage), h1 jamais
        ('p','h2','2026-11-20 10:00'),
        ('q','g2','2026-11-20 10:00'), ('q','h1','2026-11-20 10:00');`);
    reader.query.mockImplementation(queryRaw);
  }, 120_000);

  afterAll(() => db.close());

  it("quotas du passage : seules les cartes publiées possédées en exemplaire ordinaire comptent", async () => {
    // eligibilityWith ne lit que les seuils et l'ordre du registre
    const ctx = { rules: { requiredCount: { MYTHIC: 3, LEGENDARY: 1 } }, rarityOrder: ["COMMON", "RARE", "LEGENDARY", "MYTHIC"] } as unknown as Parameters<typeof eligibilityWith>[2];
    const e = await eligibilityWith({ $queryRaw: queryRaw } as unknown as Parameters<typeof eligibilityWith>[0], "p", ctx);
    // Mythiques : m1 et m2 (en vente comprise) ; ni m3 (gravée seule), ni d1 (brouillon), ni la k1 de q
    expect(e.rows.find((r) => r.rarity === "MYTHIC")).toMatchObject({ owned: 2, required: 3, met: false });
    // Légendaire : l1 n'existe qu'en carte Prestige
    expect(e.rows.find((r) => r.rarity === "LEGENDARY")).toMatchObject({ owned: 0, required: 1, met: false });
    expect(e.eligible).toBe(false);

    // Un exemplaire ordinaire de la carte Prestige la fait compter
    await db.exec(`INSERT INTO "UserCard" (id,"ownerId","cardId") VALUES ('p-l1-ord','p','l1')`);
    try {
      const again = await eligibilityWith({ $queryRaw: queryRaw } as unknown as Parameters<typeof eligibilityWith>[0], "p", ctx, { MYTHIC: 5, LEGENDARY: 2 });
      expect(again.rows.find((r) => r.rarity === "LEGENDARY")).toMatchObject({ owned: 1, met: true });
    } finally {
      await db.exec(`DELETE FROM "UserCard" WHERE id = 'p-l1-ord'`);
    }
  });

  it("résumé de la collection : `quota` ne compte que les ordinaires, `inCatalog` toutes les cartes publiées", async () => {
    const summary = await getCollectionSummary("p", {});
    expect(summary.byRarity.MYTHIC).toMatchObject({ unique: 4, inCatalog: 3, quota: 2 });
    expect(summary.byRarity.LEGENDARY).toMatchObject({ unique: 1, inCatalog: 1, quota: 0 });
    expect(summary.byRarity.COMMON).toMatchObject({ unique: 1, inCatalog: 1, quota: 1 });
    // Part du catalogue complétée : inchangée (cartes Prestige et gravées comprises)
    expect(summary.inCatalog).toBe(5);
  });

  it("album : une carte marquée albumAt reste comptée sans être en collection, une simple découverte non", async () => {
    const page = await getAlbumPage("p", { q: "", sort: "az", all: false }, 0, "fr");
    const kept = page.items.find((a) => a.seriesId === "s2");
    expect(kept).toMatchObject({ owned: 2, total: 3 });
    expect(kept?.byRarity.MYTHIC).toEqual({ owned: 1, total: 1 });
    expect(kept?.byRarity.LEGENDARY).toEqual({ owned: 0, total: 1 });
    // Couverture : la carte réellement possédée (g3), pas la Mythique gardée d'un passage
    expect(kept?.cover).toBe("https://img/g3.jpg");
    // Album de cartes gardées seulement : commencé, couverture prise dans l'album (h2, spoil), pas la plus populaire
    const memory = page.items.find((a) => a.seriesId === "s3");
    expect(memory).toMatchObject({ owned: 1, total: 2, cover: "https://img/h2.jpg", coverSpoiler: true });
    // Carte Prestige et gravée seule : toujours dans l'album (s1 : m1, m2, m3, l1 ; d1 en brouillon hors album)
    expect(page.items.find((a) => a.seriesId === "s1")).toMatchObject({ owned: 4, total: 4 });
    // Albums de l'autre joueur : rien ne fuit
    expect(page.items.map((a) => a.seriesId).sort()).toEqual(["s1", "s2", "s3"]);
    const all = await getAlbumPage("p", { q: "", sort: "az", all: true }, 0, "fr");
    expect(all.items.find((a) => a.seriesId === "s4")).toMatchObject({ owned: 0, total: 1, cover: "https://img/k1.jpg" });
  });

  it("le fragment des albums est paramétré : l'id du joueur n'entre jamais dans le texte SQL", () => {
    const sql = albumOwnedSql("p'; DROP TABLE x; --");
    expect(sql.values).toEqual(["p'; DROP TABLE x; --", "p'; DROP TABLE x; --"]);
    expect(sql.text).not.toContain("DROP");
    expect(sql.text).toMatch(/FROM "UserCard" WHERE "ownerId" = \$1\s+UNION\s+SELECT "cardId" FROM "Discovery" WHERE "userId" = \$2 AND "albumAt" IS NOT NULL/);
  });
});
