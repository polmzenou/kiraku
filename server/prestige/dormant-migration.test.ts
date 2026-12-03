import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { copyStateAfter, type TradeState } from "@/lib/collection/copies";
import { moveCopy } from "../collection/transfer";

// Refonte du prestige, lot 1 : migrations 20261203120000_prestige_dormantes (A) et …120100_validation (B), rejouées
// dans un Postgres isolé en mémoire. Toutes les migrations d'avant A, puis des données comme en prod (héritières
// gardées ou reçues, en vente, misées, promises, gravées, cycles, découvertes, réglage), puis A et B : la reprise,
// le déclencheur usercard_copy_state, la CHECK, la barrière de PrestigeCycle.seals, les sceaux et moveCopy.

const A = "20261203120000_prestige_dormantes";
const B = "20261203120100_prestige_dormantes_validation";
const root = resolve("prisma/migrations");
const migration = (folder: string) => readFileSync(resolve(root, folder, "migration.sql"), "utf8");

let pg: PGlite;
const NOW = new Date("2026-12-03T12:00:00.000Z");
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

// Le template balisé de Prisma devient une requête paramétrée PGlite ($1, $2…) ; la provenance, un INSERT
const sql = (strings: TemplateStringsArray, values: unknown[]) => strings.reduce((text, part, i) => text + part + (i < values.length ? `$${i + 1}` : ""), "");
const tx = {
  $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => (await pg.query(sql(strings, values), values.map(iso))).rows,
  userCardOwner: {
    create: async ({ data }: { data: { userCardId: string; ownerId: string; via: string; at: Date } }) =>
      pg.query(`INSERT INTO "UserCardOwner" (id, "userCardId", "ownerId", via, at) VALUES ($1, $2, $3, $4::"OwnershipVia", $5)`, [
        randomUUID(),
        data.userCardId,
        data.ownerId,
        data.via,
        iso(data.at),
      ]),
  },
} as unknown as Prisma.TransactionClient;

const day = (n: number) => `'2026-10-${String(n).padStart(2, "0")} 12:00'`;
/** Exemplaire d'avant la migration : id, propriétaire, niveau, gardée par le propriétaire, date d'obtention, colonnes en plus. */
const before = (id: string, owner: string, heritage: number, kept: number, obtained: number, extra: Record<string, string> = {}) => {
  const cols = ["id", '"ownerId"', '"cardId"', "heritage", '"keptByOwner"', '"obtainedAt"', ...Object.keys(extra)];
  const values = [`'${id}'`, `'${owner}'`, "'k1'", heritage, kept, day(obtained), ...Object.values(extra)];
  return `INSERT INTO "UserCard" (${cols.join(", ")}) VALUES (${values.join(", ")});`;
};

beforeAll(async () => {
  pg = new PGlite({ extensions: { pg_trgm } });
  for (const folder of readdirSync(root).filter((f) => /^\d/.test(f) && f < A).sort()) await pg.exec(migration(folder));

  // p : prestige I, 21 héritières gardées (une de niveau 2, la plus récente), une reçue, deux gravées, une ordinaire.
  // q : prestige II, 20 gardées puis 8 au-delà : en vente, misée, promises (annonce, offre, échange), promesses
  // closes, en expédition, au repos. n : jamais passé.
  const seed = [
    `INSERT INTO "Series" (id, type, "titleRomaji", genres, tags) VALUES ('s', 'ANIME', 'Série', '{}', '{}');`,
    `INSERT INTO "Card" (id, name, "imageUrl", favorites, "rarityKey", power, ki, "seriesId", "searchText", "updatedAt") VALUES
      ('k1', 'Un', 'x', 1, 'MYTHIC', 1, 1, 's', 'un', now()), ('k2', 'Deux', 'x', 1, 'MYTHIC', 1, 1, 's', 'deux', now()),
      ('k3', 'Trois', 'x', 1, 'MYTHIC', 1, 1, 's', 'trois', now());`,
    `INSERT INTO "CardPrinting" ("cardId", printing, size) VALUES ('k1', 1, 100);`,
    `INSERT INTO "User" (id, username, "battleTeam", prestige, "prestigedAt") VALUES
      ('p', 'p', '{}', 1, '2026-11-20 10:00'), ('q', 'q', '{}', 2, '2026-11-25 10:00'), ('n', 'n', '{}', 0, NULL);`,
    ...Array.from({ length: 20 }, (_, i) => before(`p${String(i + 1).padStart(2, "0")}`, "p", 1, 1, i + 1)),
    before("top", "p", 2, 1, 30),
    before("recv", "p", 3, 0, 1),
    before("g0", "p", 0, 0, 1, { printing: "1", serial: "1" }),
    before("g2", "p", 2, 1, 1, { printing: "1", serial: "2" }),
    before("o1", "p", 0, 0, 1),
    ...Array.from({ length: 20 }, (_, i) => before(`q${String(i + 1).padStart(2, "0")}`, "q", 1, 2, i + 1)),
    before("qAuction", "q", 1, 1, 21, { status: "'AUCTION'" }),
    before("qCasino", "q", 1, 1, 22, { status: "'CASINO'" }),
    before("qListing", "q", 1, 1, 23),
    before("qOffer", "q", 1, 1, 24),
    before("qTrade", "q", 1, 1, 25),
    before("qClosed", "q", 1, 1, 26),
    before("qTrip", "q", 1, 1, 27, { status: "'EXPEDITION'" }),
    before("qRest", "q", 1, 1, 28),
    // Promesses ouvertes qui désignent un exemplaire, et les mêmes déjà closes
    `INSERT INTO "TradeListing" (id, "ownerId", "cardId", "userCardId", status, "expiresAt") VALUES
      ('l0', 'p', 'k2', NULL, 'OPEN', now() + interval '1 day'),
      ('l1', 'q', 'k1', 'qListing', 'OPEN', now() + interval '1 day'),
      ('l2', 'q', 'k1', 'qClosed', 'CANCELLED', now() + interval '1 day');`,
    `INSERT INTO "ListingOffer" (id, "listingId", "bidderId", "cardId", "userCardId", "fromWants", status) VALUES
      ('lo1', 'l0', 'q', 'k1', 'qOffer', false, 'PENDING'), ('lo2', 'l0', 'q', 'k3', 'qClosed', false, 'DECLINED');`,
    `INSERT INTO "Trade" (id, "proposerId", "recipientId", "wantedCardId", status, "expiresAt") VALUES
      ('t1', 'q', 'p', 'k2', 'PENDING', now() + interval '1 day'), ('t2', 'q', 'p', 'k2', 'DECLINED', now() + interval '1 day');`,
    `INSERT INTO "TradeOffer" ("tradeId", "cardId", "userCardId") VALUES ('t1', 'k1', 'qTrade'), ('t2', 'k1', 'qClosed');`,
    `INSERT INTO "PrestigeCycle" (id, "userId", number, "globalRank", "uniqueCards", zeni, heirs, stats) VALUES
      ('c1', 'p', 1, 1, 10, 5, '[]', '{}'), ('c2', 'q', 1, 2, 10, 5, '[]', '{}'), ('c3', 'q', 2, 3, 10, 5, '[]', '{}');`,
    // Découvertes : avant, au moment même et après le dernier passage du joueur
    `INSERT INTO "Discovery" ("userId", "cardId", "createdAt") VALUES
      ('p', 'k1', '2026-10-01 10:00'), ('p', 'k2', '2026-11-21 10:00'), ('p', 'k3', '2026-11-20 10:00'),
      ('q', 'k1', '2026-11-01 10:00'), ('n', 'k1', '2026-10-01 10:00');`,
    `DELETE FROM "GameSetting" WHERE key IN ('prestige.keepSlots', 'prestige.upgradeSlots');
     INSERT INTO "GameSetting" (key, value, "updatedAt") VALUES ('prestige.keepSlots', '18', now());`,
  ];
  await pg.exec(seed.join("\n"));
  await pg.exec(migration(A));
  await pg.exec(migration(B));
}, 120_000);
afterAll(async () => pg.close());

const rows = async <T>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows;
const states = async (owner: string) =>
  Object.fromEntries(
    (await rows<{ id: string; s: string }>(`SELECT id, "tradeState"::text AS s FROM "UserCard" WHERE "ownerId" = $1`, [owner])).map((r) => [r.id, r.s]),
  );
const copy = async (id: string) =>
  (await rows<{ ownerId: string; tradeState: string; keptByOwner: number; heritage: number; status: string }>(
    `SELECT "ownerId", "tradeState"::text AS "tradeState", "keptByOwner", heritage, status::text AS status FROM "UserCard" WHERE id = $1`,
    [id],
  ))[0];

describe("migration prestige_dormantes : reprise", () => {
  it("les 20 premières gardées de chaque joueur sont actives, par niveau puis ancienneté ; la suivante dort", async () => {
    const p = await states("p");
    const active = Object.keys(p).filter((id) => p[id] === "ACTIVE").sort();
    // « top » est la plus récente, mais de niveau 2 : elle passe avant ; p20 est la 21e
    expect(active).toEqual([...Array.from({ length: 19 }, (_, i) => `p${String(i + 1).padStart(2, "0")}`), "top"].sort());
    expect(p.p20).toBe("DORMANT");
    // Reçue d'un autre joueur : libérée, hors du compte des 20 (sinon, de niveau 3, elle aurait poussé p19 dehors)
    expect(p.recv).toBe("RELEASED");
    // Gravées (niveau 0 ou 2) et ordinaire : FREE, hors du compte des 20
    expect([p.g0, p.g2, p.o1]).toEqual(["FREE", "FREE", "FREE"]);
  });

  it("au-delà de 20 : libérées si en vente, misées ou promises ; dormantes sinon, même en expédition", async () => {
    const q = await states("q");
    expect(Object.keys(q).filter((id) => /^q\d\d$/.test(id)).every((id) => q[id] === "ACTIVE")).toBe(true);
    expect([q.qAuction, q.qCasino, q.qListing, q.qOffer, q.qTrade]).toEqual(["RELEASED", "RELEASED", "RELEASED", "RELEASED", "RELEASED"]);
    // Promesses closes (annonce retirée, offre refusée, échange refusé) : rien ne l'engage plus
    expect([q.qClosed, q.qTrip, q.qRest]).toEqual(["DORMANT", "DORMANT", "DORMANT"]);
    const counts = await rows<{ ownerId: string; n: number }>(
      `SELECT "ownerId", count(*)::int AS n FROM "UserCard" WHERE "tradeState" = 'ACTIVE' GROUP BY 1 ORDER BY 1`,
    );
    expect(counts).toEqual([
      { ownerId: "p", n: 20 },
      { ownerId: "q", n: 20 },
    ]);
  });

  it("sceaux rétroactifs : 2 par prestige, 2 par cycle déjà passé", async () => {
    expect(await rows(`SELECT id, "releaseSeals" FROM "User" WHERE id IN ('n', 'p', 'q') ORDER BY id`)).toEqual([
      { id: "n", releaseSeals: 0 },
      { id: "p", releaseSeals: 2 },
      { id: "q", releaseSeals: 4 },
    ]);
    expect(await rows(`SELECT id, seals FROM "PrestigeCycle" ORDER BY id`)).toEqual([
      { id: "c1", seals: 2 },
      { id: "c2", seals: 2 },
      { id: "c3", seals: 2 },
    ]);
  });

  it("albums : seules les découvertes d'avant le dernier passage du joueur (au plus tard à sa date) restent", async () => {
    const found = await rows<{ userId: string; cardId: string; kept: boolean }>(
      `SELECT d."userId", d."cardId", (d."albumAt" IS NOT DISTINCT FROM u."prestigedAt" AND d."albumAt" IS NOT NULL) AS kept
       FROM "Discovery" d JOIN "User" u ON u.id = d."userId" ORDER BY 1, 2`,
    );
    expect(found).toEqual([
      { userId: "n", cardId: "k1", kept: false },
      { userId: "p", cardId: "k1", kept: true },
      { userId: "p", cardId: "k2", kept: false },
      { userId: "p", cardId: "k3", kept: true },
      { userId: "q", cardId: "k1", kept: true },
    ]);
    expect(await rows(`SELECT "cardId" FROM "Discovery" WHERE "albumAt" IS NULL ORDER BY 1`)).toEqual([{ cardId: "k1" }, { cardId: "k2" }]);
  });

  it("le nombre de places gardées devient celui des améliorations ; l'ancien réglage reste", async () => {
    expect(await rows(`SELECT key, value FROM "GameSetting" WHERE key IN ('prestige.keepSlots', 'prestige.upgradeSlots') ORDER BY key`)).toEqual([
      { key: "prestige.keepSlots", value: 18 },
      { key: "prestige.upgradeSlots", value: 18 },
    ]);
  });

  it("la CHECK est validée, l'ancien déclencheur remplacé", async () => {
    expect(await rows(`SELECT convalidated FROM pg_constraint WHERE conname = 'UserCard_trade_state_check'`)).toEqual([{ convalidated: true }]);
    const triggers = (await rows<{ name: string }>(`SELECT tgname AS name FROM pg_trigger WHERE tgrelid = '"UserCard"'::regclass AND NOT tgisinternal`)).map(
      (r) => r.name,
    );
    expect(triggers).toContain("usercard_copy_state");
    expect(triggers).not.toContain("usercard_reset_kept");
    expect(await rows(`SELECT proname FROM pg_proc WHERE proname = 'usercard_reset_kept'`)).toEqual([]);
  });
});

describe("migration prestige_dormantes : règles en base", () => {
  beforeAll(async () => {
    await pg.exec(`
      INSERT INTO "User" (id, username, "battleTeam") VALUES ('x', 'x', '{}'), ('y', 'y', '{}');
      INSERT INTO "CardPrinting" ("cardId", printing, size) VALUES ('k2', 1, 100);
    `);
  });
  /** Nouvel exemplaire du joueur x, colonnes en plus au choix. */
  const insert = (id: string, extra: Record<string, string | number> = {}) => {
    const cols = ["id", '"ownerId"', '"cardId"', ...Object.keys(extra)];
    const values = [`'${id}'`, "'x'", "'k2'", ...Object.values(extra).map((v) => (typeof v === "number" ? String(v) : `'${v}'`))];
    return pg.exec(`INSERT INTO "UserCard" (${cols.join(", ")}) VALUES (${values.join(", ")})`);
  };
  const set = (id: string, assignments: string) => pg.exec(`UPDATE "UserCard" SET ${assignments} WHERE id = '${id}'`);

  it("une carte Prestige naît dormante, sauf état choisi ; ordinaires et gravées sont FREE", async () => {
    await insert("n1", { heritage: 1 });
    await insert("n2", { heritage: 1, '"tradeState"': "ACTIVE" });
    await insert("n3", { heritage: 2, '"tradeState"': "RELEASED" });
    await insert("n4", { '"tradeState"': "ACTIVE" });
    await insert("n5", { heritage: 2, printing: 1, serial: 5, '"tradeState"': "DORMANT" });
    expect((await Promise.all(["n1", "n2", "n3", "n4", "n5"].map(copy))).map((c) => c.tradeState)).toEqual(["DORMANT", "ACTIVE", "RELEASED", "FREE", "FREE"]);
  });

  it("l'état suit le niveau : une ordinaire qui en prend un dort, revenue à 0 elle est FREE ; un état choisi reste", async () => {
    await insert("u1");
    await set("u1", "heritage = 1");
    expect((await copy("u1")).tradeState).toBe("DORMANT");
    await set("u1", "heritage = 0");
    expect((await copy("u1")).tradeState).toBe("FREE");

    await insert("u2", { heritage: 1 });
    await set("u2", `"tradeState" = 'ACTIVE'`);
    await set("u2", "heritage = 2");
    expect((await copy("u2")).tradeState).toBe("ACTIVE");
    // Une carte Prestige n'est jamais FREE
    await set("u2", `"tradeState" = 'FREE'`);
    expect((await copy("u2")).tradeState).toBe("DORMANT");
    // Une gravée qui prend un niveau reste libre
    await insert("u3", { printing: 1, serial: 6 });
    await set("u3", "heritage = 3");
    expect((await copy("u3")).tradeState).toBe("FREE");
  });

  it("changement de main : une active ou une libérée arrive dormante, « gardée » repart de zéro ; une gravée reste FREE", async () => {
    await insert("m1", { heritage: 2, '"keptByOwner"': 3, '"tradeState"': "ACTIVE" });
    await insert("m2", { heritage: 1, '"tradeState"': "RELEASED" });
    await insert("m3", { heritage: 2, '"keptByOwner"': 1, printing: 1, serial: 7 });
    await insert("m4");
    // Même si l'écriture tente de garder l'état et le compteur, le déclencheur les remplace
    for (const id of ["m1", "m2", "m3", "m4"]) await set(id, `"ownerId" = 'y', "tradeState" = 'ACTIVE', "keptByOwner" = "keptByOwner"`);
    expect(await copy("m1")).toMatchObject({ ownerId: "y", tradeState: "DORMANT", keptByOwner: 0, heritage: 2 });
    expect(await copy("m2")).toMatchObject({ ownerId: "y", tradeState: "DORMANT" });
    expect(await copy("m3")).toMatchObject({ ownerId: "y", tradeState: "FREE", keptByOwner: 0 });
    expect(await copy("m4")).toMatchObject({ ownerId: "y", tradeState: "FREE" });
  });

  it("une dormante ne change jamais de main, quel que soit le chemin", async () => {
    await insert("d1", { heritage: 3, '"keptByOwner"': 2 });
    const error = await set("d1", `"ownerId" = 'y'`).then(
      () => null,
      (e: { code?: string; message: string }) => e,
    );
    expect(error).toMatchObject({ code: "23514", message: expect.stringMatching(/dormante/) });
    expect(await copy("d1")).toMatchObject({ ownerId: "x", tradeState: "DORMANT", keptByOwner: 2 });
  });

  it("CHECK : une dormante n'est ni en vente ni misée ; une active ou une libérée peut l'être", async () => {
    await insert("c1", { heritage: 1 });
    await expect(set("c1", `status = 'AUCTION'`)).rejects.toThrow(/UserCard_trade_state_check/);
    await expect(set("c1", `status = 'CASINO'`)).rejects.toThrow(/UserCard_trade_state_check/);
    await expect(insert("c2", { heritage: 1, status: "CASINO" })).rejects.toThrow(/UserCard_trade_state_check/);
    // Combat et expédition restent permis
    await set("c1", `status = 'EXPEDITION'`);
    await insert("c3", { heritage: 1, '"tradeState"': "ACTIVE", status: "AUCTION" });
    await insert("c4", { heritage: 1, '"tradeState"': "RELEASED", status: "CASINO" });
    // Endormir une carte en vente : refusé
    await expect(set("c3", `"tradeState" = 'DORMANT'`)).rejects.toThrow(/UserCard_trade_state_check/);
  });

  it("CHECK, sans le déclencheur : FREE exactement pour les ordinaires et les gravées", async () => {
    await pg.exec(`ALTER TABLE "UserCard" DISABLE TRIGGER usercard_copy_state`);
    try {
      await expect(insert("f1", { heritage: 1, '"tradeState"': "FREE" })).rejects.toThrow(/UserCard_trade_state_check/);
      await expect(insert("f2", { '"tradeState"': "ACTIVE" })).rejects.toThrow(/UserCard_trade_state_check/);
      await expect(insert("f3", { heritage: 1, printing: 1, serial: 8, '"tradeState"': "RELEASED" })).rejects.toThrow(/UserCard_trade_state_check/);
      await insert("f4", { heritage: 1, '"tradeState"': "DORMANT" });
      await insert("f5", { heritage: 1, printing: 1, serial: 9 });
    } finally {
      await pg.exec(`ALTER TABLE "UserCard" ENABLE TRIGGER usercard_copy_state`);
    }
  });

  it("l'état prévu par la fiche admin (copyStateAfter) est celui que pose le déclencheur, pour chaque réécriture", async () => {
    // Exemplaire de départ (niveau, gravé, état), puis réécriture (niveau, gravé, état écrit ; null : inchangé)
    const starts: [number, boolean, TradeState][] = [
      [0, false, "FREE"], [2, false, "ACTIVE"], [2, false, "DORMANT"], [2, false, "RELEASED"], [0, true, "FREE"], [2, true, "FREE"],
    ];
    const edits: [number | null, boolean | null, TradeState | null][] = [
      [0, null, null], [3, null, null], [null, false, null], [null, true, null], [null, null, "ACTIVE"], [null, null, "DORMANT"], [null, null, "RELEASED"],
    ];
    let n = 0;
    let serial = 40;
    const mismatches: string[] = [];
    for (const [heritage, engraved, state] of starts) {
      for (const [nextHeritage, nextEngraved, nextState] of edits) {
        const id = `adm${++n}`;
        await insert(id, { heritage, '"tradeState"': state, ...(engraved ? { printing: 1, serial: ++serial } : {}) });
        const assignments = [
          ...(nextHeritage === null ? [] : [`heritage = ${nextHeritage}`]),
          ...(nextEngraved === null ? [] : nextEngraved ? [`printing = 1, serial = ${++serial}`] : ["printing = NULL, serial = NULL"]),
          ...(nextState === null ? [] : [`"tradeState" = '${nextState}'`]),
        ];
        await set(id, assignments.join(", "));
        const expected = copyStateAfter({
          heritage: nextHeritage ?? heritage,
          printing: (nextEngraved ?? engraved) ? 1 : null,
          tradeState: nextState ?? state,
        });
        const actual = (await copy(id)).tradeState;
        if (actual !== expected) mismatches.push(`${heritage}/${engraved}/${state} → ${assignments.join(", ")} : ${actual} au lieu de ${expected}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("un passage sans ses sceaux échoue (barrière de l'ancien code) ; jamais de sceaux négatifs", async () => {
    const cycle = (id: string, number: number, rank: number, seals?: number) =>
      pg.exec(
        `INSERT INTO "PrestigeCycle" (id, "userId", number, "globalRank", "uniqueCards", zeni, heirs, stats${seals === undefined ? "" : ", seals"})
         VALUES ('${id}', 'x', ${number}, ${rank}, 10, 5, '[]', '{}'${seals === undefined ? "" : `, ${seals}`})`,
      );
    await expect(cycle("old", 1, 10)).rejects.toThrow(/null value in column "seals"/);
    await expect(cycle("neg", 1, 11, -1)).rejects.toThrow(/PrestigeCycle_seals_check/);
    await cycle("new", 1, 12, 2);
    await expect(pg.exec(`UPDATE "User" SET "releaseSeals" = -1 WHERE id = 'x'`)).rejects.toThrow(/User_releaseSeals_check/);
    await pg.exec(`UPDATE "User" SET "releaseSeals" = "releaseSeals" + 2 WHERE id = 'x'`);
    expect(await rows(`SELECT "releaseSeals" FROM "User" WHERE id = 'x'`)).toEqual([{ releaseSeals: 2 }]);
  });
});

describe("moveCopy sur la base migrée (server/collection/transfer.ts)", () => {
  beforeAll(async () => {
    await pg.exec(`
      INSERT INTO "User" (id, username, "battleTeam") VALUES ('v', 'v', '{}'), ('w', 'w', '{}');
      INSERT INTO "UserCard" (id, "ownerId", "cardId", heritage, "keptByOwner", "tradeState") VALUES
        ('mvDormant', 'v', 'k3', 2, 1, 'DORMANT'), ('mvActive', 'v', 'k3', 2, 1, 'ACTIVE'), ('mvReleased', 'v', 'k3', 1, 0, 'RELEASED');
      INSERT INTO "UserCard" (id, "ownerId", "cardId", status) VALUES ('mvPlain', 'v', 'k3', 'COLLECTION');
      INSERT INTO "UserCard" (id, "ownerId", "cardId", heritage, printing, serial, status) VALUES ('mvEngraved', 'v', 'k1', 2, 1, 3, 'CASINO');
    `);
  });
  const move = (userCardId: string, fromStatus: "COLLECTION" | "CASINO" = "COLLECTION") =>
    moveCopy(tx, { userCardId, fromId: "v", fromStatus, toId: "w", via: "TRADE", now: NOW });
  const provenance = async (id: string) => rows(`SELECT "ownerId", via::text AS via FROM "UserCardOwner" WHERE "userCardId" = $1`, [id]);

  it("refuse une dormante sans rien toucher", async () => {
    expect(await move("mvDormant")).toBe(false);
    expect(await copy("mvDormant")).toMatchObject({ ownerId: "v", tradeState: "DORMANT", keptByOwner: 1, status: "COLLECTION" });
    expect(await provenance("mvDormant")).toEqual([]);
  });

  it("une active ou une libérée cédée arrive dormante, avec sa provenance", async () => {
    expect(await move("mvActive")).toBe(true);
    expect(await copy("mvActive")).toMatchObject({ ownerId: "w", tradeState: "DORMANT", keptByOwner: 0, heritage: 2 });
    expect(await provenance("mvActive")).toEqual([{ ownerId: "w", via: "TRADE" }]);
    expect(await move("mvReleased")).toBe(true);
    expect(await copy("mvReleased")).toMatchObject({ ownerId: "w", tradeState: "DORMANT" });
  });

  it("une ordinaire et une gravée (même avec un niveau) restent FREE", async () => {
    expect(await move("mvPlain")).toBe(true);
    expect(await copy("mvPlain")).toMatchObject({ ownerId: "w", tradeState: "FREE" });
    expect(await move("mvEngraved", "CASINO")).toBe(true);
    expect(await copy("mvEngraved")).toMatchObject({ ownerId: "w", tradeState: "FREE", status: "COLLECTION" });
  });
});
