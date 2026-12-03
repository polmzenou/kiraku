import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import type { TradeState } from "@/lib/collection/copies";
import { pairKey } from "@/lib/social/relation";
import { createPgAdapter } from "@/server/pg-adapter";

// La lecture de la fiche wiki (card-owners.ts) passe par le client de ce test
const db = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({
  get prisma() {
    return db.client;
  },
}));
const { getCardOwners } = await import("./card-owners");

// « Ils possèdent… » sur une vraie base (base de test isolée) : sauté sans DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/catalog/card-owners.db.test.ts
// Refonte du prestige, lot 6 : les listes d'échange ne retiennent que les joueurs qui peuvent céder la carte (un
// exemplaire en collection, hors carte Prestige dormante) ; ceux qui ne l'ont qu'en dormante sont listés à part, avec
// les mêmes règles de visibilité. Crée sa rareté, sa série, sa carte et des joueurs jetables, puis les supprime.

const url = process.env.DATABASE_URL_TEST;

type Visibility = "PUBLIC" | "FRIENDS" | "PRIVATE";
type Copy = { state?: Exclude<TradeState, "FREE">; status?: "COLLECTION" | "AUCTION" | "EXPEDITION" };

describe.skipIf(!url)("joueurs qui possèdent une carte, cessible ou en dormante (base réelle)", () => {
  const prisma = new PrismaClient({ adapter: createPgAdapter(url!) });
  db.client = prisma;
  const tag = randomBytes(4).toString("hex");
  const rarity = `TO${tag.toUpperCase()}`;
  const seriesId = `test-series-${tag}`;
  const cardId = `test-owners-${tag}`;
  const users: string[] = [];

  /** Joueur inscrit, avec ses exemplaires de la carte : `{}` un ordinaire, `{ state }` une carte Prestige dans cet état. */
  async function player(copies: Copy[], over: { visibility?: Visibility; showCollection?: boolean; isGuest?: boolean } = {}) {
    const user = await prisma.user.create({
      data: {
        username: `o${tag}${randomBytes(3).toString("hex")}`,
        isGuest: over.isGuest ?? false,
        profileVisibility: over.visibility ?? "PUBLIC",
        showCollection: over.showCollection ?? true,
      },
      select: { id: true, username: true },
    });
    users.push(user.id);
    for (const c of copies) {
      await prisma.userCard.create({
        data: { ownerId: user.id, cardId, status: c.status ?? "COLLECTION", ...(c.state ? { heritage: 2, keptByOwner: 1, tradeState: c.state } : {}) },
      });
    }
    return user;
  }

  const befriend = (a: string, b: string) =>
    prisma.friendship.create({ data: { pairKey: pairKey(a, b), requesterId: a, addresseeId: b, status: "ACCEPTED", acceptedAt: new Date() } });
  const names = (list: { username: string }[]) => list.map((p) => p.username).sort();

  beforeAll(async () => {
    await prisma.rarityDefinition.create({ data: { key: rarity, nameFr: "Test", nameEn: "Test", sortOrder: 9_002, seal: "試" } });
    await prisma.series.create({ data: { id: seriesId, type: "ANIME", titleRomaji: "Détenteurs" } });
    await prisma.card.create({
      // Statut fixé par l'admin : sans rang, le déclencheur catalog_sync_card_identity archiverait cette carte AniList
      data: { id: cardId, name: "Carte", imageUrl: "", favorites: 0, power: 10, ki: 10, seriesId, searchText: "carte", rarity, adminOverrides: ["status"], status: "PUBLISHED" },
    });
  }, 30_000);

  afterAll(async () => {
    await prisma.$transaction([
      prisma.friendship.deleteMany({ where: { OR: [{ requesterId: { in: users } }, { addresseeId: { in: users } }] } }),
      prisma.userBlock.deleteMany({ where: { OR: [{ blockerId: { in: users } }, { blockedId: { in: users } }] } }),
      prisma.userCard.deleteMany({ where: { ownerId: { in: users } } }),
      prisma.user.deleteMany({ where: { id: { in: users } } }),
      prisma.card.deleteMany({ where: { id: cardId } }),
      prisma.series.deleteMany({ where: { id: seriesId } }),
      prisma.rarityDefinition.deleteMany({ where: { key: rarity } }),
    ]);
    await prisma.$disconnect();
  }, 30_000);

  it("sépare ceux qui peuvent la céder de ceux qui ne l'ont qu'en dormante, amis compris", async () => {
    const viewer = await player([]);
    // Listes d'échange : un ordinaire, une active, une libérée ; une dormante à côté d'une cessible n'y change rien
    const ordinary = await player([{}]);
    const active = await player([{ state: "ACTIVE" }]);
    const released = await player([{ state: "RELEASED" }, { state: "DORMANT" }]);
    // Seulement des dormantes en collection (et un ordinaire en vente, qui ne se cède pas d'ici) : la liste à part
    const sleeper = await player([{ state: "DORMANT" }, { state: "DORMANT" }]);
    const selling = await player([{ status: "AUCTION" }, { state: "DORMANT" }]);
    // Amis au profil réservé aux amis : l'un peut la céder, l'autre ne l'a qu'en dormante
    const friend = await player([{}], { visibility: "FRIENDS" });
    const friendSleeper = await player([{ state: "DORMANT" }], { visibility: "FRIENDS" });
    await befriend(viewer.id, friend.id);
    await befriend(friendSleeper.id, viewer.id);
    // Personne d'autre : une dormante en expédition n'est pas en collection
    await player([{ state: "DORMANT", status: "EXPEDITION" }]);

    const owners = await getCardOwners(viewer.id, cardId);
    expect(names(owners.friends)).toEqual(names([friend]));
    expect(names(owners.others)).toEqual(names([ordinary, active, released]));
    expect(owners.othersTotal).toBe(3);
    expect(names(owners.dormant)).toEqual(names([sleeper, selling, friendSleeper]));
    expect(owners.dormantTotal).toBe(3);
    // Personne n'est dans deux listes
    const all = [...owners.friends, ...owners.others, ...owners.dormant].map((p) => p.id);
    expect(new Set(all).size).toBe(all.length);
  });

  it("mêmes règles de visibilité pour la liste des dormantes", async () => {
    const viewer = await player([]);
    const shown = await player([{ state: "DORMANT" }]);
    // Profil privé, réservé aux amis sans l'être, collection cachée, invité, bloqué dans un sens ou dans l'autre
    await player([{ state: "DORMANT" }], { visibility: "PRIVATE" });
    await player([{ state: "DORMANT" }], { visibility: "FRIENDS" });
    await player([{ state: "DORMANT" }], { showCollection: false });
    await player([{ state: "DORMANT" }], { isGuest: true });
    const blocked = await player([{ state: "DORMANT" }]);
    const blocker = await player([{ state: "DORMANT" }]);
    await prisma.userBlock.create({ data: { blockerId: viewer.id, blockedId: blocked.id } });
    await prisma.userBlock.create({ data: { blockerId: blocker.id, blockedId: viewer.id } });
    // Le lecteur lui-même n'est jamais listé
    await prisma.userCard.create({ data: { ownerId: viewer.id, cardId, heritage: 1, keptByOwner: 1, tradeState: "DORMANT" } });

    const forViewer = await getCardOwners(viewer.id, cardId);
    const dormantIds = forViewer.dormant.map((p) => p.id);
    expect(dormantIds).toContain(shown.id);
    expect(dormantIds).not.toContain(viewer.id);
    expect(dormantIds).not.toContain(blocked.id);
    expect(dormantIds).not.toContain(blocker.id);
    // Sans session : les profils publics seulement (le bloqué redevient visible, l'ami réservé aux amis non)
    const anonymous = await getCardOwners(null, cardId);
    expect(anonymous.friends).toEqual([]);
    const anonymousIds = anonymous.dormant.map((p) => p.id);
    expect(anonymousIds).toContain(shown.id);
    expect(anonymousIds).toContain(blocked.id);
    for (const p of anonymous.dormant) {
      const u = await prisma.user.findUniqueOrThrow({ where: { id: p.id }, select: { profileVisibility: true, showCollection: true, isGuest: true } });
      expect(u).toEqual({ profileVisibility: "PUBLIC", showCollection: true, isGuest: false });
    }
  });
});
