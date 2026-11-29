import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// Migration de la vitrine libre (20261201120000_vitrines_libres), rejouée après toutes les autres dans un Postgres
// isolé en mémoire : contraintes de la géométrie et des ornements, déclencheur, unicité du plan z.

let pg: PGlite;

beforeAll(async () => {
  pg = new PGlite({ extensions: { pg_trgm } });
  const root = resolve("prisma/migrations");
  for (const folder of readdirSync(root).filter((f) => /^\d/.test(f)).sort()) {
    await pg.exec(readFileSync(resolve(root, folder, "migration.sql"), "utf8"));
  }
  await pg.exec(`
    INSERT INTO "User" (id, username, "battleTeam") VALUES ('a', 'a', '{}');
    INSERT INTO "Series" (id, type, "titleRomaji", genres, tags) VALUES ('s', 'ANIME', 'Série', '{}', '{}');
    INSERT INTO "Card" (id, name, "imageUrl", favorites, "rarityKey", power, ki, "seriesId", "searchText", "updatedAt") VALUES
      ('k1', 'Un', 'x', 1, 'RARE', 1, 1, 's', 'un', now()),
      ('k2', 'Deux', 'x', 1, 'RARE', 1, 1, 's', 'deux', now()),
      ('k3', 'Trois', 'x', 1, 'RARE', 1, 1, 's', 'trois', now());
    INSERT INTO "UserCard" (id, "ownerId", "cardId") VALUES ('u1', 'a', 'k1'), ('u2', 'a', 'k2'), ('u3', 'a', 'k3');
  `);
}, 120_000);
afterAll(async () => pg.close());
beforeEach(async () => {
  await pg.exec(`DELETE FROM "Showcase"; DELETE FROM "ShowcaseEventEntry";`);
  await pg.exec(`
    INSERT INTO "Showcase" (id, "userId", "sortOrder", layout, "updatedAt") VALUES ('fixed', 'a', 0, 'GRID_3X2', now());
    INSERT INTO "Showcase" (id, "userId", "sortOrder", layout, format, "updatedAt") VALUES ('free', 'a', 1, 'FREE', '3x4', now());
  `);
});

type Row = Record<string, string | number | boolean | null>;

async function insert(table: string, row: Row) {
  const cols = Object.keys(row);
  const sql = `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`;
  await pg.query(sql, Object.values(row));
}

const GEO: Row = { x: 5000, y: 4000, w: 2600, rot: -8, z: 1, mount: "kakejiku" };
const item = (over: Row = {}): Row => ({ showcaseId: "free", position: 1, userCardId: "u1", ...GEO, ...over });
const ornament = (over: Row = {}): Row => ({
  id: "o1",
  showcaseId: "free",
  kind: "TEXT",
  style: "text-dela-shu",
  text: "Mes favoris",
  x: 5000,
  y: 900,
  w: 4200,
  rot: 0,
  z: 2,
  textAt: "2026-12-01T12:00:00Z",
  ...over,
});

describe("migration de la vitrine libre (Postgres isolé en mémoire)", () => {
  it("nouvelles colonnes : version à 0, format nul pour une vitrine figée, composition d'event facultative", async () => {
    expect((await pg.query(`SELECT id, format, version FROM "Showcase" ORDER BY id`)).rows).toEqual([
      { id: "fixed", format: null, version: 0 },
      { id: "free", format: "3x4", version: 0 },
    ]);
    await pg.exec(`INSERT INTO "ShowcaseEventEntry" (id, edition, "userId", layout, theme, cards) VALUES ('e1', 'v1', 'a', 'GRID_3X2', 'none', '[]')`);
    await pg.exec(`INSERT INTO "ShowcaseEventEntry" (id, edition, "userId", layout, theme, cards, composition) VALUES ('e2', 'v2', 'a', 'FREE', 'none', '[]', '{"format":"1x1","nodes":[]}')`);
    expect((await pg.query(`SELECT id, composition FROM "ShowcaseEventEntry" ORDER BY id`)).rows).toEqual([
      { id: "e1", composition: null },
      { id: "e2", composition: { format: "1x1", nodes: [] } },
    ]);
    await expect(pg.exec(`UPDATE "Showcase" SET version = -1 WHERE id = 'fixed'`)).rejects.toThrow();
  });

  it("format : une vitrine libre en a toujours un, au motif LxH (un format ajouté au code passe sans migration)", async () => {
    await expect(pg.exec(`UPDATE "Showcase" SET format = NULL WHERE id = 'free'`)).rejects.toThrow();
    await expect(pg.exec(`UPDATE "Showcase" SET layout = 'FREE' WHERE id = 'fixed'`)).rejects.toThrow();
    for (const bad of ["3:4", "x4", "0x1", "123x4", "3x4 ", ""]) {
      await expect(pg.query(`UPDATE "Showcase" SET format = $1 WHERE id = 'free'`, [bad]), bad).rejects.toThrow();
    }
    await pg.exec(`UPDATE "Showcase" SET format = '4x5' WHERE id = 'free'`);
    // Une vitrine figée peut garder un format (ignoré)
    await pg.exec(`UPDATE "Showcase" SET format = '16x9' WHERE id = 'fixed'`);
  });

  it("carte d'une vitrine figée : sans géométrie, comme avant", async () => {
    await insert("ShowcaseItem", { showcaseId: "fixed", position: 1, userCardId: "u1" });
    await insert("ShowcaseItem", { showcaseId: "fixed", position: 2, userCardId: "u2" });
    expect((await pg.query(`SELECT x, z, mount FROM "ShowcaseItem" WHERE "showcaseId" = 'fixed'`)).rows).toEqual([
      { x: null, z: null, mount: null },
      { x: null, z: null, mount: null },
    ]);
  });

  it("géométrie tout ou rien, jamais partielle", async () => {
    for (const missing of ["x", "y", "w", "rot", "z", "mount"]) {
      await expect(insert("ShowcaseItem", { ...item(), showcaseId: "fixed", [missing]: null }), missing).rejects.toThrow();
    }
    await insert("ShowcaseItem", { ...item(), showcaseId: "fixed" });
  });

  it("bornes de la toile et motif de la monture", async () => {
    const bads: Row[] = [{ x: -1 }, { x: 10_001 }, { y: 10_001 }, { w: 0 }, { w: 10_001 }, { rot: 181 }, { rot: -181 }, { z: 0 }, { z: 1001 }, { mount: "Cadre doré" }, { mount: "" }];
    for (const bad of bads) {
      await expect(insert("ShowcaseItem", item(bad)), JSON.stringify(bad)).rejects.toThrow();
    }
    await insert("ShowcaseItem", item({ x: 0, y: 10_000, w: 10_000, rot: 180, z: 1000 }));
    await insert("ShowcaseItem", item({ position: 2, userCardId: "u2", rot: -180, z: 2, mount: "gold-leaf" }));
  });

  it("déclencheur : dans une vitrine libre, toute carte a sa géométrie (l'ancien code échoue au lieu de resserrer)", async () => {
    await expect(insert("ShowcaseItem", { showcaseId: "free", position: 1, userCardId: "u1" })).rejects.toThrow(/géométrie/);
    await insert("ShowcaseItem", item());
    // Effacer la géométrie d'une carte d'une vitrine libre : refusé aussi
    await expect(
      pg.exec(`UPDATE "ShowcaseItem" SET x = NULL, y = NULL, w = NULL, rot = NULL, z = NULL, mount = NULL WHERE "showcaseId" = 'free'`),
    ).rejects.toThrow(/géométrie/);
    // Une vitrine redevenue figée reçoit des cartes sans géométrie
    await pg.exec(`UPDATE "Showcase" SET layout = 'GRID_3X2' WHERE id = 'free'`);
    await insert("ShowcaseItem", { showcaseId: "free", position: 2, userCardId: "u2" });
  });

  it("plan z unique dans la vitrine, pour les cartes comme pour les ornements ; une vitrine figée garde ses z nuls", async () => {
    await insert("ShowcaseItem", item());
    await expect(insert("ShowcaseItem", item({ position: 2, userCardId: "u2" }))).rejects.toThrow();
    await insert("ShowcaseItem", item({ position: 2, userCardId: "u2", z: 3 }));
    await insert("ShowcaseOrnament", ornament());
    await expect(insert("ShowcaseOrnament", ornament({ id: "o2" }))).rejects.toThrow();
    await insert("ShowcaseOrnament", ornament({ id: "o2", z: 4 }));
    await insert("ShowcaseItem", { showcaseId: "fixed", position: 1, userCardId: "u1" });
    await insert("ShowcaseItem", { showcaseId: "fixed", position: 2, userCardId: "u2" });
    // Même z dans une autre vitrine : permis
    await pg.exec(`UPDATE "Showcase" SET layout = 'FREE', format = '1x1' WHERE id = 'fixed'`);
    await insert("ShowcaseItem", item({ showcaseId: "fixed", position: 3, userCardId: "u3", z: 1 }));
  });

  it("ornements : genre, texte pour une étiquette ou un sceau seulement, étiquette datée, bornes", async () => {
    await insert("ShowcaseOrnament", ornament());
    await insert("ShowcaseOrnament", ornament({ id: "seal", kind: "SEAL", style: "seal-maru-shu", text: "愛", z: 3, textAt: null }));
    await insert("ShowcaseOrnament", ornament({ id: "washi", kind: "WASHI", style: "washi-asanoha", text: null, z: 4, textAt: null }));
    await expect(insert("ShowcaseOrnament", ornament({ id: "x1", kind: "FRAME", z: 5 }))).rejects.toThrow();
    await expect(insert("ShowcaseOrnament", ornament({ id: "x2", text: null, z: 5 }))).rejects.toThrow();
    await expect(insert("ShowcaseOrnament", ornament({ id: "x3", kind: "SEAL", style: "seal-maru-shu", text: null, z: 5 }))).rejects.toThrow();
    await expect(insert("ShowcaseOrnament", ornament({ id: "x4", kind: "STICKER", style: "sticker-koi", text: "koi", z: 5 }))).rejects.toThrow();
    await expect(insert("ShowcaseOrnament", ornament({ id: "x5", text: "   ", z: 5 }))).rejects.toThrow();
    await expect(insert("ShowcaseOrnament", ornament({ id: "x6", textAt: null, z: 5 }))).rejects.toThrow();
    await expect(insert("ShowcaseOrnament", ornament({ id: "x7", text: "a".repeat(65), z: 5 }))).rejects.toThrow();
    await insert("ShowcaseOrnament", ornament({ id: "x8", text: "é".repeat(64), z: 5 }));
    const bads: Row[] = [{ x: 10_001 }, { w: 0 }, { rot: 200 }, { z: 0 }, { style: "Text Dela" }];
    for (const bad of bads) {
      await expect(insert("ShowcaseOrnament", ornament({ id: "x9", z: 9, ...bad })), JSON.stringify(bad)).rejects.toThrow();
    }
    expect((await pg.query(`SELECT id, flip FROM "ShowcaseOrnament" ORDER BY z`)).rows).toEqual([
      { id: "o1", flip: false },
      { id: "seal", flip: false },
      { id: "washi", flip: false },
      { id: "x8", flip: false },
    ]);
  });

  it("supprimer la vitrine supprime ses ornements", async () => {
    await insert("ShowcaseOrnament", ornament());
    await pg.exec(`DELETE FROM "Showcase" WHERE id = 'free'`);
    expect((await pg.query(`SELECT count(*)::int AS n FROM "ShowcaseOrnament"`)).rows).toEqual([{ n: 0 }]);
  });

  it("index partiel des étiquettes pour la modération", async () => {
    const rows = (await pg.query<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ShowcaseOrnament_text_recent_idx'`)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].indexdef).toMatch(/WHERE \(kind = 'TEXT'/);
  });
});
