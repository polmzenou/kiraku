import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { RARITIES } from "@/lib/catalog/rarity";
import type { ListingRules } from "@/lib/market/listings";
import { createPgAdapter } from "@/server/pg-adapter";
import { acceptOfferWith, cancelListingWith, createListingWith, declineOfferWith, expireListingsFor, ListingError, makeOfferWith } from "./listing-core";

// Concurrence des échanges ouverts du Marché sur une vraie base (base de test isolée) : sauté sans
// DATABASE_URL_TEST.
//   DATABASE_URL_TEST="postgresql://…" npx vitest run server/market/listings.db.test.ts
// Les joueurs jetables sont supprimés à la fin (leurs cartes, annonces et notifications partent en cascade).

const url = process.env.DATABASE_URL_TEST;
const OLD = new Date(Date.now() - 30 * 86_400_000);
const rules: ListingRules = {
  expiryHours: 48,
  maxWants: 5,
  maxActive: 10,
  perDay: 20,
  maxPendingOffers: 20,
  allowOther: true,
  allowedRarities: [...RARITIES],
  minAccountAgeHours: 0,
};

describe.skipIf(!url)("échanges ouverts atomiques (base réelle)", () => {
  const prisma = new PrismaClient({ adapter: createPgAdapter(url!) });
  const ids: string[] = [];
  let cards: string[] = [];

  async function player() {
    const user = await prisma.user.create({
      data: { username: `test-${randomBytes(4).toString("hex")}`, isGuest: false, coins: 0, createdAt: OLD },
    });
    ids.push(user.id);
    return user.id;
  }

  const give = (ownerId: string, cardId: string) => prisma.userCard.create({ data: { ownerId, cardId } });
  const owned = (ownerId: string, cardId: string) => prisma.userCard.count({ where: { ownerId, cardId } });
  const total = (ownerId: string) => prisma.userCard.count({ where: { ownerId } });

  beforeAll(async () => {
    const rows = await prisma.card.findMany({ where: { status: "PUBLISHED", rank: { not: null } }, select: { id: true }, take: 4 });
    if (rows.length < 4) throw new Error("Catalogue vide : lance d'abord npm run catalog:import");
    cards = rows.map((r) => r.id);
  }, 30_000);

  afterAll(async () => {
    if (ids.length > 0) await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  }, 30_000);

  it("échange les deux exemplaires et prévient l'offrant", async () => {
    const [owner, bidder] = [await player(), await player()];
    const [listed, wanted, other] = cards;
    await give(owner, listed);
    await give(bidder, wanted);
    await give(bidder, other);

    const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [wanted], rules });
    const { offerId } = await makeOfferWith(prisma, { bidderId: bidder, listingId, cardId: other, rules }); // hors liste
    const res = await acceptOfferWith(prisma, { userId: owner, offerId, allowedRarities: rules.allowedRarities });

    expect(res).toMatchObject({ ok: true, received: { cardId: other } });
    expect(await owned(owner, other)).toBe(1);
    expect(await owned(bidder, listed)).toBe(1);
    expect(await owned(bidder, wanted)).toBe(1); // la carte non proposée reste à l'offrant
    expect(await total(owner)).toBe(1);
    expect(await total(bidder)).toBe(2);
    const notif = await prisma.notification.findFirst({ where: { userId: bidder, type: "LISTING_ACCEPTED", refId: offerId } });
    expect(notif).not.toBeNull();
    const listing = await prisma.tradeListing.findUniqueOrThrow({ where: { id: listingId }, select: { status: true } });
    expect(listing.status).toBe("TRADED");
  }, 60_000);

  it("garde le commentaire de l'annonce et le motif d'un refus", async () => {
    const [owner, bidder] = [await player(), await player()];
    const [listed, wanted] = cards;
    await give(owner, listed);
    await give(bidder, wanted);
    const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [wanted], note: "La première de préférence", rules });
    const { offerId } = await makeOfferWith(prisma, { bidderId: bidder, listingId, cardId: wanted, rules });
    await declineOfferWith(prisma, { userId: owner, offerId, note: "Déjà en double" });

    expect((await prisma.tradeListing.findUniqueOrThrow({ where: { id: listingId }, select: { note: true } })).note).toBe("La première de préférence");
    const offer = await prisma.listingOffer.findUniqueOrThrow({ where: { id: offerId }, select: { status: true, declineNote: true } });
    expect(offer).toEqual({ status: "DECLINED", declineNote: "Déjà en double" });
  });

  it("refuse une annonce qui demande une carte déjà possédée, et une offre sur sa propre annonce", async () => {
    const owner = await player();
    const [listed, wanted] = cards;
    await give(owner, listed);
    await give(owner, wanted);
    await expect(createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [wanted], rules })).rejects.toMatchObject({
      code: "ALREADY_OWNED",
    });

    const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [cards[2]], rules });
    await expect(makeOfferWith(prisma, { bidderId: owner, listingId, cardId: wanted, rules })).rejects.toBeInstanceOf(ListingError);
  }, 60_000);

  it("deux offres acceptées en même temps : un seul échange, aucune carte dupliquée", async () => {
    const [owner, b1, b2] = [await player(), await player(), await player()];
    const [listed, w1, w2] = cards;
    await give(owner, listed);
    await give(b1, w1);
    await give(b2, w2);
    const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [w1, w2], rules });
    const o1 = await makeOfferWith(prisma, { bidderId: b1, listingId, cardId: w1, rules });
    const o2 = await makeOfferWith(prisma, { bidderId: b2, listingId, cardId: w2, rules });

    const results = await Promise.allSettled([
      acceptOfferWith(prisma, { userId: owner, offerId: o1.offerId, allowedRarities: rules.allowedRarities }),
      acceptOfferWith(prisma, { userId: owner, offerId: o2.offerId, allowedRarities: rules.allowedRarities }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled" && r.value.ok)).toHaveLength(1);
    // L'unique exemplaire de la carte de l'annonce n'existe qu'une fois
    expect((await owned(owner, listed)) + (await owned(b1, listed)) + (await owned(b2, listed))).toBe(1);
    // Chacun garde le même nombre de cartes
    expect([await total(owner), await total(b1), await total(b2)]).toEqual([1, 1, 1]);
    // L'offre perdante est fermée et son auteur prévenu
    const offers = await prisma.listingOffer.findMany({ where: { listingId }, select: { status: true } });
    expect(offers.map((o) => o.status).sort()).toEqual(["ACCEPTED", "CLOSED"]);
  }, 60_000);

  it("carte de l'offrant partie entre-temps : l'offre échoue, l'annonce reste ouverte", async () => {
    const [owner, bidder] = [await player(), await player()];
    const [listed, wanted] = cards;
    await give(owner, listed);
    const copy = await give(bidder, wanted);
    const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [wanted], rules });
    const { offerId } = await makeOfferWith(prisma, { bidderId: bidder, listingId, cardId: wanted, rules });
    await prisma.userCard.delete({ where: { id: copy.id } }); // recyclée

    const res = await acceptOfferWith(prisma, { userId: owner, offerId, allowedRarities: rules.allowedRarities });
    expect(res).toEqual({ ok: false, code: "OFFER_GONE" });
    expect(await owned(owner, listed)).toBe(1);
    const [offer, listing] = await Promise.all([
      prisma.listingOffer.findUniqueOrThrow({ where: { id: offerId }, select: { status: true } }),
      prisma.tradeListing.findUniqueOrThrow({ where: { id: listingId }, select: { status: true } }),
    ]);
    expect(offer.status).toBe("FAILED");
    expect(listing.status).toBe("OPEN");
  }, 60_000);

  it("retrait de l'annonce contre acceptation simultanée : une seule issue", async () => {
    const [owner, bidder] = [await player(), await player()];
    const [listed, wanted] = cards;
    await give(owner, listed);
    await give(bidder, wanted);
    const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [wanted], rules });
    const { offerId } = await makeOfferWith(prisma, { bidderId: bidder, listingId, cardId: wanted, rules });
    const [cancel, accept] = await Promise.allSettled([
      cancelListingWith(prisma, { userId: owner, listingId }),
      acceptOfferWith(prisma, { userId: owner, offerId, allowedRarities: rules.allowedRarities }),
    ]);
    const [listing, offer] = await Promise.all([
      prisma.tradeListing.findUniqueOrThrow({ where: { id: listingId }, select: { status: true } }),
      prisma.listingOffer.findUniqueOrThrow({ where: { id: offerId }, select: { status: true } }),
    ]);
    if (listing.status === "TRADED") {
      expect(cancel.status).toBe("rejected");
      expect(offer.status).toBe("ACCEPTED");
      expect(await owned(bidder, listed)).toBe(1);
    } else {
      expect(listing.status).toBe("CANCELLED");
      expect(accept.status).toBe("rejected");
      expect(offer.status).toBe("CLOSED");
      expect(await owned(owner, listed)).toBe(1);
      expect(await owned(bidder, wanted)).toBe(1);
    }
  }, 60_000);

  it("annonce échue : le balayage paresseux la clôt avec ses offres, et elle ne conclut plus", async () => {
    const [owner, bidder] = [await player(), await player()];
    const [listed, wanted] = cards;
    await give(owner, listed);
    await give(bidder, wanted);
    const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [wanted], rules });
    const { offerId } = await makeOfferWith(prisma, { bidderId: bidder, listingId, cardId: wanted, rules });
    await prisma.tradeListing.update({ where: { id: listingId }, data: { expiresAt: new Date(Date.now() - 1_000) } });
    // Deux balayages simultanés (les deux joueurs ouvrent « Mes échanges ») : l'annonce n'est close qu'une fois
    await Promise.all([expireListingsFor(prisma, owner), expireListingsFor(prisma, bidder)]);
    const [listing, offer] = await Promise.all([
      prisma.tradeListing.findUniqueOrThrow({ where: { id: listingId }, select: { status: true } }),
      prisma.listingOffer.findUniqueOrThrow({ where: { id: offerId }, select: { status: true } }),
    ]);
    expect(listing.status).toBe("EXPIRED");
    expect(offer.status).toBe("CLOSED");
    await expect(acceptOfferWith(prisma, { userId: owner, offerId, allowedRarities: rules.allowedRarities })).rejects.toMatchObject({ code: "CLOSED" });
    expect(await owned(owner, listed)).toBe(1);
  }, 60_000);

  it("offrant rattaché à un parrain après son offre : l'acceptation est refusée, l'offre reste en attente", async () => {
    const [owner, bidder, sponsor] = [await player(), await player(), await player()];
    const [listed, wanted] = cards;
    await give(owner, listed);
    await give(bidder, wanted);
    const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [wanted], rules });
    const { offerId } = await makeOfferWith(prisma, { bidderId: bidder, listingId, cardId: wanted, rules });
    await prisma.user.update({ where: { id: bidder }, data: { referredById: sponsor, referredAt: new Date() } });
    await expect(acceptOfferWith(prisma, { userId: owner, offerId, allowedRarities: rules.allowedRarities })).rejects.toMatchObject({ code: "PARTNER_LOCKED" });
    expect((await prisma.listingOffer.findUniqueOrThrow({ where: { id: offerId }, select: { status: true } })).status).toBe("PENDING");
    expect(await owned(owner, listed)).toBe(1);
    expect(await owned(bidder, wanted)).toBe(1);
  }, 60_000);

  describe("cartes Prestige actives, dormantes et libérées", () => {
    /** Carte Prestige (niveau 2, gardée une fois) dans l'état donné, ou gravée améliorée (toujours FREE). */
    async function special(ownerId: string, cardId: string, kind: "ACTIVE" | "DORMANT" | "RELEASED" | "ENGRAVED") {
      if (kind === "ENGRAVED") {
        await prisma.cardPrinting.upsert({ where: { cardId_printing: { cardId, printing: 1 } }, create: { cardId, printing: 1, size: 999 }, update: {} });
        return (await prisma.userCard.create({ data: { ownerId, cardId, heritage: 1, keptByOwner: 1, printing: 1, serial: randomInt(1, 1_000_000_000) } })).id;
      }
      return (await prisma.userCard.create({ data: { ownerId, cardId, heritage: 2, keptByOwner: 1, tradeState: kind } })).id;
    }
    const copy = (id: string) => prisma.userCard.findUniqueOrThrow({ where: { id }, select: { ownerId: true, status: true, keptByOwner: true, tradeState: true } });

    it("une dormante ne s'annonce pas et ne se propose pas : rien n'est créé", async () => {
      const [owner, bidder, other] = [await player(), await player(), await player()];
      const [listed, wanted, extra] = cards;
      const dormant = await special(owner, listed, "DORMANT");
      await expect(createListingWith(prisma, { ownerId: owner, cardId: listed, userCardId: dormant, wantedCardIds: [wanted], rules })).rejects.toMatchObject({
        code: "DORMANT",
      });
      // Sans désignation, il ne reste que des dormantes
      await expect(createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [wanted], rules })).rejects.toMatchObject({ code: "DORMANT" });
      expect(await prisma.tradeListing.count({ where: { ownerId: owner } })).toBe(0);

      // Offre : la dormante désignée de l'offrant est refusée, l'annonce reste sans offre
      await give(other, extra);
      const { listingId } = await createListingWith(prisma, { ownerId: other, cardId: extra, wantedCardIds: [wanted], rules });
      const bidderDormant = await special(bidder, wanted, "DORMANT");
      await expect(makeOfferWith(prisma, { bidderId: bidder, listingId, cardId: wanted, userCardId: bidderDormant, rules })).rejects.toMatchObject({
        code: "DORMANT",
      });
      await expect(makeOfferWith(prisma, { bidderId: bidder, listingId, cardId: wanted, rules })).rejects.toMatchObject({ code: "DORMANT" });
      expect(await prisma.listingOffer.count({ where: { listingId } })).toBe(0);
      expect(await copy(dormant)).toEqual({ ownerId: owner, status: "COLLECTION", keptByOwner: 1, tradeState: "DORMANT" });
      expect(await copy(bidderDormant)).toEqual({ ownerId: bidder, status: "COLLECTION", keptByOwner: 1, tradeState: "DORMANT" });
    }, 60_000);

    it("une active annoncée et une libérée proposée arrivent dormantes ; une gravée reste libre", async () => {
      const [owner, bidder] = [await player(), await player()];
      const [listed, wanted, third] = cards;
      const active = await special(owner, listed, "ACTIVE");
      const released = await special(bidder, wanted, "RELEASED");
      const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, userCardId: active, wantedCardIds: [wanted], rules });
      const { offerId } = await makeOfferWith(prisma, { bidderId: bidder, listingId, cardId: wanted, userCardId: released, rules });
      expect(await acceptOfferWith(prisma, { userId: owner, offerId, allowedRarities: rules.allowedRarities })).toMatchObject({ ok: true });
      expect(await copy(active)).toEqual({ ownerId: bidder, status: "COLLECTION", keptByOwner: 0, tradeState: "DORMANT" });
      expect(await copy(released)).toEqual({ ownerId: owner, status: "COLLECTION", keptByOwner: 0, tradeState: "DORMANT" });

      // Gravée contre ordinaire : la gravée reste libre des deux côtés
      const [owner2, bidder2] = [await player(), await player()];
      const engraved = await special(owner2, third, "ENGRAVED");
      await give(bidder2, wanted);
      const second = await createListingWith(prisma, { ownerId: owner2, cardId: third, userCardId: engraved, wantedCardIds: [wanted], rules });
      expect(await copy(engraved)).toMatchObject({ tradeState: "FREE" });
      const offer2 = await makeOfferWith(prisma, { bidderId: bidder2, listingId: second.listingId, cardId: wanted, rules });
      expect(await acceptOfferWith(prisma, { userId: owner2, offerId: offer2.offerId, allowedRarities: rules.allowedRarities })).toMatchObject({ ok: true });
      expect(await copy(engraved)).toEqual({ ownerId: bidder2, status: "COLLECTION", keptByOwner: 0, tradeState: "FREE" });
    }, 60_000);

    it("une carte qu'on n'a qu'en carte Prestige ou en gravée reste demandable ; en exemplaire ordinaire, non", async () => {
      const owner = await player();
      const [listed, prestigeOnly, engravedOnly, second] = cards;
      await give(owner, listed);
      await special(owner, prestigeOnly, "DORMANT");
      await special(owner, engravedOnly, "ENGRAVED");
      const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, wantedCardIds: [prestigeOnly, engravedOnly], rules });
      const listing = await prisma.tradeListing.findUniqueOrThrow({ where: { id: listingId }, select: { wants: { select: { cardId: true } } } });
      expect(listing.wants.map((w) => w.cardId).sort()).toEqual([prestigeOnly, engravedOnly].sort());

      // Un exemplaire ordinaire de la carte demandée : refusée comme avant
      await give(owner, second);
      await give(owner, prestigeOnly);
      await expect(createListingWith(prisma, { ownerId: owner, cardId: second, wantedCardIds: [prestigeOnly], rules })).rejects.toMatchObject({ code: "ALREADY_OWNED" });
      expect(await prisma.tradeListing.count({ where: { ownerId: owner } })).toBe(1);
    }, 60_000);

    it("une active épinglée redevenue dormante : l'annonce échoue à l'acceptation, rien ne change de main", async () => {
      const [owner, bidder] = [await player(), await player()];
      const [listed, wanted] = cards;
      const active = await special(owner, listed, "ACTIVE");
      await give(bidder, wanted);
      const { listingId } = await createListingWith(prisma, { ownerId: owner, cardId: listed, userCardId: active, wantedCardIds: [wanted], rules });
      const { offerId } = await makeOfferWith(prisma, { bidderId: bidder, listingId, cardId: wanted, rules });
      await prisma.userCard.update({ where: { id: active }, data: { tradeState: "DORMANT" } }); // ajustement de l'admin
      expect(await acceptOfferWith(prisma, { userId: owner, offerId, allowedRarities: rules.allowedRarities })).toEqual({ ok: false, code: "CARD_GONE" });
      expect((await prisma.tradeListing.findUniqueOrThrow({ where: { id: listingId }, select: { status: true } })).status).toBe("FAILED");
      expect(await copy(active)).toEqual({ ownerId: owner, status: "COLLECTION", keptByOwner: 1, tradeState: "DORMANT" });
      expect(await owned(bidder, wanted)).toBe(1);
    }, 60_000);
  });
});
