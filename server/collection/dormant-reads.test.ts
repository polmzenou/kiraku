import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { parseCollectionParams } from "@/lib/collection/params";
import { untradable } from "@/lib/collection/view";

const reader = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({ prisma: { $queryRaw: reader.query } }));
import { getCollectionPage } from "./queries";

// Refonte du prestige, lot 6 : la liste de la collection (et des sélecteurs de cession) sur le schéma à jour, toutes
// les migrations rejouées dans un Postgres isolé. Chaque carte dit combien d'exemplaires peuvent partir (`tradable`,
// en collection et non dormants) et combien de cartes Prestige dormantes elle a en collection (`dormant`) ; le filtre
// « Dormantes » retient les cartes dont au moins un exemplaire est dormant, où qu'il soit.

describe("cartes Prestige dormantes dans la liste de la collection, sur le schéma à jour", () => {
  const db = new PGlite({ extensions: { pg_trgm } });

  beforeAll(async () => {
    const root = resolve("prisma/migrations");
    for (const folder of readdirSync(root).filter((f) => /^\d/.test(f)).sort()) {
      await db.exec(readFileSync(resolve(root, folder, "migration.sql"), "utf8"));
    }
    await db.exec(`INSERT INTO "Series" (id,type,"titleRomaji",genres,tags) VALUES ('s','CUSTOM','Dormantes','{}','{}');
      INSERT INTO "User" (id,username) VALUES ('p','Dormeur'), ('v','Visiteur');`);
    for (const [rank, id] of ["a1", "a2", "a3", "a4", "a5", "a6"].entries()) {
      await db.query(
        `INSERT INTO "Card" (id,name,"imageUrl",favorites,rank,"rarityKey",power,ki,"seriesId","searchText","updatedAt",origin,status)
         VALUES ($1,$1,'',0,$2,'MYTHIC',10,10,'s',$1,now(),'CUSTOM','PUBLISHED')`,
        [id, rank + 1],
      );
    }
    await db.exec(`INSERT INTO "CardPrinting" ("cardId",printing,size) VALUES ('a5',1,10);
      INSERT INTO "UserCard" (id,"ownerId","cardId",status,heritage,printing,serial,"tradeState") VALUES
        -- a1 : seulement deux dormantes en collection
        ('a1-d1','p','a1','COLLECTION',1,NULL,NULL,'DORMANT'),
        ('a1-d2','p','a1','COLLECTION',3,NULL,NULL,'DORMANT'),
        -- a2 : une active et une dormante
        ('a2-a','p','a2','COLLECTION',2,NULL,NULL,'ACTIVE'),
        ('a2-d','p','a2','COLLECTION',1,NULL,NULL,'DORMANT'),
        -- a3 : une libérée seule
        ('a3-r','p','a3','COLLECTION',2,NULL,NULL,'RELEASED'),
        -- a4 : un ordinaire en vente et une dormante en expédition : rien en collection
        ('a4-o','p','a4','AUCTION',0,NULL,NULL,'FREE'),
        ('a4-d','p','a4','EXPEDITION',1,NULL,NULL,'DORMANT'),
        -- a5 : une gravée avec un niveau (toujours libre) ; a6 : un ordinaire
        ('a5-g','p','a5','COLLECTION',1,1,4,'FREE'),
        ('a6-o','p','a6','COLLECTION',0,NULL,NULL,'FREE'),
        -- Le visiteur a sa propre dormante de a1 : elle ne compte jamais pour p
        ('v-a1','v','a1','COLLECTION',2,NULL,NULL,'DORMANT');`);
    reader.query.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = Prisma.sql(strings, ...values);
      return (await db.query(query.text, [...query.values])).rows;
    });
  }, 120_000);

  afterAll(() => db.close());

  const byCard = async (query: Record<string, string>, viewerId?: string) =>
    new Map((await getCollectionPage("p", parseCollectionParams(query), 0, "fr", viewerId)).items.map((i) => [i.cardId, i]));

  it("compte les exemplaires cessibles et les dormantes en collection, carte par carte", async () => {
    const items = await byCard({});
    const counts = (id: string) => {
      const i = items.get(id);
      return i && { free: i.free, tradable: i.tradable, dormant: i.dormant };
    };
    expect(counts("a1")).toEqual({ free: 2, tradable: 0, dormant: 2 });
    expect(counts("a2")).toEqual({ free: 2, tradable: 1, dormant: 1 });
    expect(counts("a3")).toEqual({ free: 1, tradable: 1, dormant: 0 });
    // La dormante en expédition n'est pas en collection : ni cessible, ni comptée comme dormante à griser
    expect(counts("a4")).toEqual({ free: 0, tradable: 0, dormant: 0 });
    expect(counts("a5")).toEqual({ free: 1, tradable: 1, dormant: 0 });
    expect(counts("a6")).toEqual({ free: 1, tradable: 1, dormant: 0 });
    // Ce que les sélecteurs de cession en font
    expect(Object.fromEntries([...items].map(([id, i]) => [id, untradable(i)]))).toEqual({ a1: "dormant", a2: false, a3: false, a4: true, a5: false, a6: false });
  });

  it("vue par un autre joueur (proposer un échange) : les mêmes nombres, sans ses propres exemplaires", async () => {
    const items = await byCard({}, "v");
    expect(items.get("a1")).toMatchObject({ tradable: 0, dormant: 2, viewerOwns: true });
    expect(items.get("a2")).toMatchObject({ tradable: 1, dormant: 1, viewerOwns: false });
  });

  it("filtre « Dormantes » : les cartes dont au moins un exemplaire est dormant, même hors de la collection", async () => {
    expect([...(await byCard({ special: "dormant" })).keys()].sort()).toEqual(["a1", "a2", "a4"]);
    // Les autres filtres du prestige ne bougent pas : toutes les cartes Prestige et la gravée pour « Héritières »
    expect([...(await byCard({ special: "heirs" })).keys()].sort()).toEqual(["a1", "a2", "a3", "a4", "a5"]);
    expect([...(await byCard({ special: "engraved" })).keys()]).toEqual(["a5"]);
  });
});
