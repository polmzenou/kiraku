import { describe, expect, it } from "vitest";
import { buildDataExport, EXPORT_FIELDS, exportFileName, type ExportInput } from "./export";

const now = new Date("2026-10-16T12:00:00Z");

function input(over: Partial<ExportInput> = {}): ExportInput {
  const empty = Object.fromEntries(Object.keys(EXPORT_FIELDS).map((k) => [k, []])) as unknown as ExportInput;
  return {
    ...empty,
    profile: { id: "u1", username: "Kaito", email: "k@exemple.fr", createdAt: now },
    review: null,
    ...over,
  };
}

describe("export des données", () => {
  it("ne laisse jamais sortir un secret, même sélectionné par erreur", () => {
    const out = buildDataExport(
      input({
        profile: { id: "u1", username: "Kaito", passwordHash: "$argon2id$...", createdAt: now },
        linkedAccounts: [{ provider: "discord", providerAccountId: "123", access_token: "SECRET-ACCESS", refresh_token: "SECRET-REFRESH", id_token: "SECRET-JWT" }],
        pushSubscriptions: [{ endpoint: "https://push.example/abc", p256dh: "SECRET-P256", auth: "SECRET-AUTH", createdAt: now }],
        battles: [{ id: "b1", mode: "RANKED", seed: 424242, setup: { secret: "SECRET-SETUP" }, state: {} }],
      }),
      now,
    );
    const text = JSON.stringify(out);
    for (const secret of ["argon2id", "SECRET-", "424242", '"seed"', '"state"', '"passwordHash"']) {
      expect(text).not.toContain(secret);
    }
    expect(out.linkedAccounts).toEqual([{ provider: "discord", providerAccountId: "123" }]);
  });

  it("garde les champs utiles et convertit les dates", () => {
    const out = buildDataExport(input({ ledger: [{ amount: -200, reason: "BOOSTER", refId: "o1", balanceAfter: 300, createdAt: now }] }), now);
    expect(out.profile).toEqual({ id: "u1", username: "Kaito", email: "k@exemple.fr", createdAt: now.toISOString() });
    expect(out.ledger).toEqual([{ amount: -200, reason: "BOOSTER", refId: "o1", balanceAfter: 300, createdAt: now.toISOString() }]);
    expect(out).toMatchObject({ format: "kiraku-data-export", version: 1, generatedAt: now.toISOString(), review: null });
  });

  it("exporte les bans réseau venus du compte, sans la raison de l'équipe ni son auteur", () => {
    const out = buildDataExport(
      input({ networkBans: [{ kind: "IP", value: "86.245.12.3", source: "MANUAL", reason: "triche", createdById: "admin", createdAt: now, expiresAt: null }] }),
      now,
    );
    expect(out.networkBans).toEqual([{ kind: "IP", value: "86.245.12.3", source: "MANUAL", createdAt: now.toISOString(), expiresAt: null }]);
  });

  it("exporte les achats de l'atelier et les kits choisis", () => {
    const out = buildDataExport(
      input({
        abilityPurchases: [{ id: "p1", userId: "u1", cardId: "c1", kind: "KEYWORD", ability: "FLURRY", price: 3650, createdAt: now }],
        cardLoadouts: [{ userId: "u1", cardId: "c1", keywords: ["FLURRY", "POISON"], technique: "ISSEN", updatedAt: now }],
      }),
      now,
    );
    expect(out.abilityPurchases).toEqual([{ cardId: "c1", kind: "KEYWORD", ability: "FLURRY", price: 3650, createdAt: now.toISOString() }]);
    expect(out.cardLoadouts).toEqual([{ cardId: "c1", keywords: ["FLURRY", "POISON"], technique: "ISSEN", updatedAt: now.toISOString() }]);
  });

  it("exporte les expéditions sans la photo interne", () => {
    const row = { id: "e1", typeSlug: "col-des-brumes", dayKey: "2026-11-16", cardIds: ["a", "b", "c"], status: "COMPLETED", outcome: "SUCCESS", startedAt: now, endsAt: now, settledAt: now, abandonedAt: null };
    const out = buildDataExport(input({ expeditions: [{ ...row, roll: 4242, snapshot: { secret: true } }] }), now);
    expect(out.expeditions).toEqual([{ ...row, startedAt: now.toISOString(), endsAt: now.toISOString(), settledAt: now.toISOString() }]);
  });

  it("exporte les decks du joueur", () => {
    const out = buildDataExport(input({ decks: [{ id: "d1", name: "Deck CSM", cardIds: ["a", "b", "c"], userId: "u1", createdAt: now, updatedAt: now }] }), now);
    expect(out.decks).toEqual([{ id: "d1", name: "Deck CSM", cardIds: ["a", "b", "c"], createdAt: now.toISOString(), updatedAt: now.toISOString() }]);
  });

  it("exporte la bio, les messages privés et les cadeaux de l'équipe, sans le motif interne", () => {
    const out = buildDataExport(
      input({
        profile: { id: "u1", username: "Kaito", bio: "Fan de Naruto", createdAt: now },
        chatMessages: [{ direction: "SENT", otherUsername: "Aiko", body: "Salut", createdAt: now, readAt: null, senderId: "u1" }],
        lotGrants: [{ lotId: "l1", message: "Merci !", reason: "compensation du bug", createdAt: now }],
        ennichiTierGrants: [{ edition: 1, tier: 2, granted: { zeni: 100 }, ipHash: "abc", createdAt: now }],
      }),
      now,
    );
    expect(out.profile).toMatchObject({ bio: "Fan de Naruto" });
    expect(out.chatMessages).toEqual([{ direction: "SENT", otherUsername: "Aiko", body: "Salut", createdAt: now.toISOString(), readAt: null }]);
    expect(out.lotGrants).toEqual([{ lotId: "l1", message: "Merci !", createdAt: now.toISOString() }]);
    expect(out.ennichiTierGrants).toEqual([{ edition: 1, tier: 2, granted: { zeni: 100 }, createdAt: now.toISOString() }]);
  });

  it("exporte les vitrines libres : format, version, géométrie des cartes, ornements et textes, composition de l'event", () => {
    const cards = [{ position: 1, userCardId: "uc1", x: 5000, y: 4000, w: 2600, rot: -8, z: 2, mount: "kakejiku" }];
    const ornaments = [{ kind: "TEXT", style: "text-dela-shu", text: "Mes favoris", x: 5000, y: 900, w: 4200, rot: 0, z: 1, flip: false, createdAt: now.toISOString(), textAt: now.toISOString() }];
    const showcase = { id: "s1", name: null, layout: "FREE", format: "3x4", version: 7, theme: "tokonoma", sortOrder: 0, cards, ornaments, frescoId: null, createdAt: now, updatedAt: now };
    const composition = { format: "3x4", nodes: [{ kind: "card", cardId: "k1", x: 5000, y: 4000, w: 2600, rot: -8, mount: "kakejiku" }] };
    const entry = { id: "e1", edition: "vitrines-2", showcaseId: "s1", name: null, layout: "FREE", theme: "none", cards: [{ position: 1, cardId: "k1" }], composition, createdAt: now };
    const out = buildDataExport(input({ showcases: [{ ...showcase, userId: "u1" }], showcaseEventEntries: [{ ...entry, userId: "u1" }] }), now);
    expect(out.showcases).toEqual([{ ...showcase, createdAt: now.toISOString(), updatedAt: now.toISOString() }]);
    expect(out.showcaseEventEntries).toEqual([{ ...entry, createdAt: now.toISOString() }]);
  });

  it("exporte le prestige : état des cartes Prestige, sceaux, albums gardés, sceaux des passages et parcours consacrés", () => {
    const out = buildDataExport(
      input({
        profile: { id: "u1", username: "Kaito", prestige: 2, releaseSeals: 3, createdAt: now },
        cards: [
          { id: "uc1", cardId: "c1", cardName: "Gojo", rarity: "MYTHIC", status: "COLLECTION", obtainedAt: now, heritage: 2, keptByOwner: 2, printing: null, serial: null, tradeState: "DORMANT" },
        ],
        discoveries: [{ cardId: "c2", cardName: "Luffy", createdAt: now, regainedAt: null, albumAt: now, imported: false }],
        prestigeCycles: [{ number: 1, globalRank: 4, uniqueCards: 900, zeni: 50_000, heirs: [], seals: 2, createdAt: now, userId: "u1" }],
        consecrated: [{ id: "uc9", cardId: "c3", cardName: "Kaiji", heritage: 5, printing: null, serial: null, size: null, cycles: [], kept: 1, consecratedAt: now, journey: { owners: [{ ownerId: "autre" }] } }],
      }),
      now,
    );
    expect(out.profile).toMatchObject({ prestige: 2, releaseSeals: 3 });
    expect(out.cards[0]).toMatchObject({ heritage: 2, keptByOwner: 2, tradeState: "DORMANT" });
    expect(out.discoveries[0]).toMatchObject({ albumAt: now.toISOString(), regainedAt: null });
    expect(out.prestigeCycles).toEqual([{ number: 1, globalRank: 4, uniqueCards: 900, zeni: 50_000, heirs: [], seals: 2, createdAt: now.toISOString() }]);
    // Les autres propriétaires du parcours ne sortent pas
    expect(out.consecrated[0]).toMatchObject({ cycles: [], kept: 1 });
    expect(JSON.stringify(out.consecrated)).not.toContain("autre");
  });

  it("nomme le fichier par la date", () => {
    expect(exportFileName(now)).toBe("kiraku-donnees-2026-10-16.json");
  });
});
