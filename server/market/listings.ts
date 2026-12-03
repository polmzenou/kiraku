import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { CardView, OpenedCardView } from "@/lib/boosters/view";
import { normalizeSearch, SEARCH_MAX_LENGTH } from "@/lib/catalog/search";
import { ORDINARY_COPY, TRADABLE_COPY } from "@/lib/collection/copies";
import type { ListingFilter } from "@/lib/market/listings";
import type { Possession } from "@/lib/market/possession";
import { cardViews } from "../boosters/display";
import { copyMarksOf, withCopy } from "../prestige/copy-marks";
import { ownedCardIds } from "../collection/owned";
import { promisedCopyWhere, type PromisedCopy } from "../collection/transfer";
import { prisma } from "../db";
import { maskablePlayerSelect, maskedPlayerRefs } from "../collection/masked-players";
import { playerRefSelect as playerSelect, toPlayerRef, type PlayerRef } from "../profile/decor";
import { expireListingsFor } from "./listing-core";
import { possessionCardWhere } from "./possession";

// Lectures des échanges ouverts du Marché : onglets « Échanges » et « Mes échanges » de /marche.
// Seuls des champs publics des autres joueurs sortent d'ici (pseudo, avatar, statut invité).

export const LISTINGS_PAGE_SIZE = 20;
export const WANTABLE_PAGE_SIZE = 24;
const HISTORY_SIZE = 20;
/** Pages lues au plus pour une page d'annonces affichable (les annonces sans exemplaire libre sont tues). */
const MAX_EMPTY_SCANS = 5;

export type ListingWantView = CardView & { /** Le lecteur en a un exemplaire libre (cessible : pas une dormante). */ givable: boolean };

export type ListingView = {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  owner: PlayerRef;
  card: CardView;
  /** Le lecteur possède déjà la carte proposée (jamais sur ses propres annonces). */
  viewerOwns: boolean;
  /** Commentaire public de l'auteur (texte brut). */
  note: string | null;
  wants: ListingWantView[];
  /** Annonce du lecteur. */
  mine: boolean;
  /** Offres en attente (seulement sur ses propres annonces). */
  offerCount: number;
  /** Offre en attente du lecteur sur cette annonce. */
  myOffer: { id: string; card: CardView } | null;
};

export type ListingPage = { items: ListingView[]; nextCursor: string | null };

/** Joueurs bloqués par le lecteur ou qui l'ont bloqué : leurs annonces n'apparaissent pas. */
async function blockedIds(viewerId: string): Promise<string[]> {
  const rows = await prisma.userBlock.findMany({
    where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] },
    select: { blockerId: true, blockedId: true },
  });
  return [...new Set(rows.map((r) => (r.blockerId === viewerId ? r.blockedId : r.blockerId)))];
}

/**
 * Annonces qui peuvent encore conclure (ids) : l'exemplaire épinglé par l'auteur (pièce spéciale) est toujours
 * dans sa collection et cessible, ou, sans épingle, il lui reste un exemplaire ordinaire de la carte. Même règle que
 * l'acceptation.
 */
async function availableListings(rows: readonly ({ id: string } & PromisedCopy)[]): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  const pins = rows.filter((r) => r.userCardId);
  const loose = rows.filter((r) => !r.userCardId);
  const [pinnedLeft, looseLeft] = await Promise.all([
    pins.length > 0 ? prisma.userCard.findMany({ where: { OR: pins.map(promisedCopyWhere) }, select: { id: true } }) : [],
    loose.length > 0 ? prisma.userCard.groupBy({ by: ["ownerId", "cardId"], where: { OR: loose.map(promisedCopyWhere) } }) : [],
  ]);
  const pinned = new Set(pinnedLeft.map((c) => c.id));
  const pairs = new Set(looseLeft.map((c) => `${c.ownerId}:${c.cardId}`));
  return new Set(rows.filter((r) => (r.userCardId ? pinned.has(r.userCardId) : pairs.has(`${r.ownerId}:${r.cardId}`))).map((r) => r.id));
}

/** Annonces ouvertes, les plus récentes d'abord, filtrées et paginées par id (curseur). */
export async function listListings(input: {
  viewerId: string;
  q: string;
  filter: ListingFilter;
  /** Acquises ou non acquises : se combine avec `filter`. */
  possession?: Possession;
  cursor: string | null;
  locale: string;
  /** Lien direct depuis Discord : cible une annonce sans contourner les filtres d'accès. */
  listingId?: string;
  now?: Date;
}): Promise<ListingPage> {
  const now = input.now ?? new Date();
  const q = normalizeSearch(input.q.slice(0, SEARCH_MAX_LENGTH));
  const blocked = await blockedIds(input.viewerId);
  const possession = possessionCardWhere(input.possession ?? "all", input.viewerId);
  // Filtres tournés vers les annonces des autres : les siennes en sortent
  const others = possession !== null || input.filter === "canAccept";
  const excluded = others ? [...blocked, input.viewerId] : blocked;
  const and: Prisma.TradeListingWhereInput[] = [];
  // Pseudo cherché tel quel (un « _ » ou un « - » y est permis), et seulement parmi les profils publics : un profil
  // privé ou réservé aux amis ne se retrouve pas par son pseudo
  const name = input.q.trim().slice(0, SEARCH_MAX_LENGTH);
  if (q || name) {
    and.push({
      OR: [
        ...(q ? [{ card: { searchText: { contains: q } } }] : []),
        ...(name ? [{ owner: { username: { contains: name, mode: "insensitive" as const }, profileVisibility: "PUBLIC" as const } }] : []),
      ],
    });
  }
  if (possession) and.push({ card: possession });
  // « Je peux répondre » : le lecteur a une carte demandée qu'il peut céder (une dormante ne se propose pas)
  if (input.filter === "canAccept") {
    and.push({ wants: { some: { card: { copies: { some: { ownerId: input.viewerId, status: "COLLECTION", ...TRADABLE_COPY } } } } } });
  }
  if (input.filter === "mine") and.push({ offers: { some: { bidderId: input.viewerId, status: "PENDING" } } });
  const where: Prisma.TradeListingWhereInput = {
    ...(input.listingId && { id: input.listingId }),
    status: "OPEN",
    expiresAt: { gt: now },
    owner: { bannedAt: null },
    ...(excluded.length ? { ownerId: { notIn: excluded } } : {}),
    ...(and.length ? { AND: and } : {}),
  };

  const select = {
    id: true,
    createdAt: true,
    expiresAt: true,
    cardId: true,
    userCardId: true,
    note: true,
    owner: { select: maskablePlayerSelect },
    wants: { select: { cardId: true } },
    // L'écran ne montre que l'offre en attente du lecteur, et à l'auteur leur nombre : pas toutes les offres
    offers: { where: { status: "PENDING" as const, bidderId: input.viewerId }, take: 1, select: { id: true, cardId: true, userCardId: true } },
    _count: { select: { offers: { where: { status: "PENDING" as const } } } },
  } satisfies Prisma.TradeListingSelect;

  // Une annonce dont l'auteur n'a plus d'exemplaire libre ne peut pas conclure : on la tait. Si toute une page l'est,
  // on lit la suivante (quelques pages au plus) plutôt que de renvoyer une page vide avec « Voir plus »
  let cursor = input.cursor;
  let page: Prisma.TradeListingGetPayload<{ select: typeof select }>[] = [];
  let nextCursor: string | null = null;
  for (let scan = 0; scan < MAX_EMPTY_SCANS; scan++) {
    const rows = await prisma.tradeListing.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: LISTINGS_PAGE_SIZE + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select,
    });
    const batch = rows.slice(0, LISTINGS_PAGE_SIZE);
    nextCursor = rows.length > LISTINGS_PAGE_SIZE ? (batch[batch.length - 1]?.id ?? null) : null;
    const free = await availableListings(batch.map((r) => ({ id: r.id, ownerId: r.owner.id, cardId: r.cardId, userCardId: r.userCardId })));
    page = batch.filter((r) => free.has(r.id));
    if (page.length > 0 || !nextCursor) break;
    cursor = nextCursor;
  }

  const wantIds = [...new Set(page.flatMap((r) => r.wants.map((w) => w.cardId)))];
  // Tableau public : auteur masqué comme sur le reste du site (profil privé, réservé aux amis, banni, supprimé)
  const owners = await maskedPlayerRefs(input.viewerId, page.map((r) => r.owner));
  const [viewerFree, views, viewerOwned, marks] = await Promise.all([
    wantIds.length
      ? prisma.userCard.groupBy({ by: ["cardId"], where: { ownerId: input.viewerId, status: "COLLECTION", cardId: { in: wantIds }, ...TRADABLE_COPY } })
      : Promise.resolve([]),
    cardViews(
      page.flatMap((r) => [r.cardId, ...r.wants.map((w) => w.cardId), ...r.offers.map((o) => o.cardId)]),
      input.locale,
    ),
    ownedCardIds(input.viewerId, page.map((r) => r.cardId)),
    // Exemplaire désigné (héritière ou gravée) : l'annonce montre l'exemplaire, pas seulement la carte
    copyMarksOf(page.flatMap((r) => [r.userCardId, ...r.offers.map((o) => o.userCardId)])),
  ]);
  const givable = new Set(viewerFree.map((r) => r.cardId));
  const owned = new Set(viewerOwned);

  const items = page.flatMap((r): ListingView[] => {
    const card = views.get(r.cardId);
    if (!card) return [];
    const mine = r.owner.id === input.viewerId;
    const myOffer = r.offers[0];
    const myOfferView = myOffer ? views.get(myOffer.cardId) : undefined;
    const myOfferCard = myOffer && myOfferView ? withCopy(myOfferView, myOffer.userCardId, marks) : undefined;
    return [
      {
        id: r.id,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
        owner: owners.get(r.owner.id) ?? toPlayerRef(r.owner),
        card: withCopy(card, r.userCardId, marks),
        viewerOwns: !mine && owned.has(r.cardId),
        note: r.note,
        wants: r.wants.flatMap((w) => {
          const view = views.get(w.cardId);
          return view ? [{ ...view, givable: !mine && givable.has(w.cardId) }] : [];
        }),
        mine,
        offerCount: mine ? r._count.offers : 0,
        myOffer: myOffer && myOfferCard ? { id: myOffer.id, card: myOfferCard } : null,
      },
    ];
  });
  return { items, nextCursor };
}

export type ReceivedOfferView = { id: string; createdAt: Date; fromWants: boolean; bidder: PlayerRef; card: CardView; /** Le lecteur possède déjà la carte offerte. */ viewerOwns: boolean };

export type MyListingView = {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  card: CardView;
  note: string | null;
  wants: CardView[];
  offers: ReceivedOfferView[];
};

export type SentOfferView = {
  id: string;
  createdAt: Date;
  card: CardView;
  listing: { id: string; expiresAt: Date; owner: PlayerRef; card: CardView; /** Le lecteur possède déjà la carte qu'il recevrait. */ viewerOwns: boolean; note: string | null };
};

export type ExchangeHistoryView = {
  id: string;
  kind: "listing" | "offer";
  status: string;
  resolvedAt: Date | null;
  gave: CardView;
  got: CardView | null;
  other: PlayerRef | null;
  /** Motif écrit par l'auteur de l'annonce quand il a refusé l'offre du lecteur. */
  declineNote: string | null;
};

export type MyExchanges = {
  listings: MyListingView[];
  sent: SentOfferView[];
  history: ExchangeHistoryView[];
  /** Cartes reçues en tant qu'offrant dont la révélation n'a pas encore été vue. */
  reveals: { offerIds: string[]; cards: OpenedCardView[] };
};

/** Tout ce que « Mes échanges » affiche, après le balayage paresseux des annonces échues. */
export async function listMyExchanges(userId: string, locale: string, now = new Date()): Promise<MyExchanges> {
  await expireListingsFor(prisma, userId, now);
  const [open, sent, pastListings, pastOffers, unseen] = await Promise.all([
    prisma.tradeListing.findMany({
      where: { ownerId: userId, status: "OPEN", expiresAt: { gt: now } },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        createdAt: true,
        expiresAt: true,
        cardId: true,
        userCardId: true,
        note: true,
        wants: { select: { cardId: true } },
        offers: {
          where: { status: "PENDING", bidder: { bannedAt: null } },
          orderBy: { createdAt: "asc" },
          select: { id: true, createdAt: true, fromWants: true, cardId: true, userCardId: true, bidder: { select: playerSelect } },
        },
      },
    }),
    prisma.listingOffer.findMany({
      where: { bidderId: userId, status: "PENDING", listing: { status: "OPEN", expiresAt: { gt: now } } },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        createdAt: true,
        cardId: true,
        userCardId: true,
        listing: { select: { id: true, expiresAt: true, cardId: true, userCardId: true, note: true, owner: { select: playerSelect } } },
      },
    }),
    prisma.tradeListing.findMany({
      where: { ownerId: userId, status: { not: "OPEN" } },
      orderBy: { resolvedAt: "desc" },
      take: HISTORY_SIZE,
      select: {
        id: true,
        status: true,
        resolvedAt: true,
        cardId: true,
        offers: { where: { status: "ACCEPTED" }, take: 1, select: { cardId: true, bidder: { select: playerSelect } } },
      },
    }),
    prisma.listingOffer.findMany({
      where: { bidderId: userId, status: { not: "PENDING" } },
      orderBy: { resolvedAt: "desc" },
      take: HISTORY_SIZE,
      select: { id: true, status: true, resolvedAt: true, cardId: true, declineNote: true, listing: { select: { cardId: true, owner: { select: playerSelect } } } },
    }),
    prisma.listingOffer.findMany({
      where: { bidderId: userId, status: "ACCEPTED", bidderSeenAt: null },
      take: 20,
      select: { id: true, bidderNew: true, listing: { select: { cardId: true } } },
    }),
  ]);

  const [views, ownedIds, marks] = await Promise.all([
    cardViews(
      [
        ...open.flatMap((l) => [l.cardId, ...l.wants.map((w) => w.cardId), ...l.offers.map((o) => o.cardId)]),
        ...sent.flatMap((o) => [o.cardId, o.listing.cardId]),
        ...pastListings.flatMap((l) => [l.cardId, ...l.offers.map((o) => o.cardId)]),
        ...pastOffers.flatMap((o) => [o.cardId, o.listing.cardId]),
        ...unseen.map((o) => o.listing.cardId),
      ],
      locale,
    ),
    ownedCardIds(userId, [...open.flatMap((l) => l.offers.map((o) => o.cardId)), ...sent.map((o) => o.listing.cardId)]),
    copyMarksOf([
      ...open.flatMap((l) => [l.userCardId, ...l.offers.map((o) => o.userCardId)]),
      ...sent.flatMap((o) => [o.userCardId, o.listing.userCardId]),
    ]),
  ]);
  const owned = new Set(ownedIds);

  const history: ExchangeHistoryView[] = [
    ...pastListings.flatMap((l): ExchangeHistoryView[] => {
      const gave = views.get(l.cardId);
      const accepted = l.offers[0];
      return gave
        ? [{ id: l.id, kind: "listing", status: l.status, resolvedAt: l.resolvedAt, gave, got: accepted ? (views.get(accepted.cardId) ?? null) : null, other: accepted ? toPlayerRef(accepted.bidder) : null, declineNote: null }]
        : [];
    }),
    ...pastOffers.flatMap((o): ExchangeHistoryView[] => {
      const gave = views.get(o.cardId);
      return gave
        ? [{ id: o.id, kind: "offer", status: o.status, resolvedAt: o.resolvedAt, gave, got: views.get(o.listing.cardId) ?? null, other: toPlayerRef(o.listing.owner), declineNote: o.declineNote }]
        : [];
    }),
  ]
    .sort((a, b) => (b.resolvedAt?.getTime() ?? 0) - (a.resolvedAt?.getTime() ?? 0))
    .slice(0, HISTORY_SIZE);

  return {
    listings: open.flatMap((l): MyListingView[] => {
      const card = views.get(l.cardId);
      if (!card) return [];
      return [
        {
          id: l.id,
          createdAt: l.createdAt,
          expiresAt: l.expiresAt,
          card: withCopy(card, l.userCardId, marks),
          note: l.note,
          wants: l.wants.flatMap((w) => views.get(w.cardId) ?? []),
          offers: l.offers.flatMap((o) => {
            const offered = views.get(o.cardId);
            return offered
              ? [{ id: o.id, createdAt: o.createdAt, fromWants: o.fromWants, bidder: toPlayerRef(o.bidder), card: withCopy(offered, o.userCardId, marks), viewerOwns: owned.has(o.cardId) }]
              : [];
          }),
        },
      ];
    }),
    sent: sent.flatMap((o): SentOfferView[] => {
      const card = views.get(o.cardId);
      const listingCard = views.get(o.listing.cardId);
      return card && listingCard
        ? [{
            id: o.id,
            createdAt: o.createdAt,
            card: withCopy(card, o.userCardId, marks),
            listing: { id: o.listing.id, expiresAt: o.listing.expiresAt, owner: toPlayerRef(o.listing.owner), card: withCopy(listingCard, o.listing.userCardId, marks), viewerOwns: owned.has(o.listing.cardId), note: o.listing.note },
          }]
        : [];
    }),
    history,
    reveals: {
      offerIds: unseen.map((o) => o.id),
      cards: unseen.flatMap((o) => {
        const view = views.get(o.listing.cardId);
        return view ? [{ ...view, userCardId: `listing-${o.id}`, isNew: o.bidderNew, featured: false }] : [];
      }),
    },
  };
}

/** Offres reçues encore ouvertes (pastille de l'onglet « Mes échanges »). */
export function countIncomingOffers(userId: string, now = new Date()) {
  return prisma.listingOffer.count({
    where: { status: "PENDING", bidder: { bannedAt: null }, listing: { ownerId: userId, status: "OPEN", expiresAt: { gt: now } } },
  });
}

/**
 * Cartes du catalogue que le joueur ne possède pas en exemplaire ordinaire, pour choisir les cartes demandées d'une
 * annonce (même règle que le refus ALREADY_OWNED : une carte qu'il n'a qu'en carte Prestige ou en gravée reste
 * demandable). Les plus populaires d'abord (rang AniList), recherche sur le nom et la série.
 */
export async function searchWantableCards(input: { userId: string; q: string; offset: number; locale: string }) {
  const q = normalizeSearch(input.q.slice(0, SEARCH_MAX_LENGTH));
  const rows = await prisma.card.findMany({
    where: { status: "PUBLISHED", copies: { none: { ownerId: input.userId, ...ORDINARY_COPY } }, ...(q ? { searchText: { contains: q } } : {}) },
    orderBy: [{ rank: { sort: "asc", nulls: "last" } }, { id: "asc" }],
    skip: input.offset,
    take: WANTABLE_PAGE_SIZE + 1,
    select: { id: true },
  });
  const ids = rows.slice(0, WANTABLE_PAGE_SIZE).map((r) => r.id);
  const views = await cardViews(ids, input.locale);
  return {
    items: ids.flatMap((id) => views.get(id) ?? []),
    nextOffset: rows.length > WANTABLE_PAGE_SIZE ? input.offset + WANTABLE_PAGE_SIZE : null,
  };
}

/**
 * Visuels d'une notification d'échange ouvert (offre reçue, acceptée ou refusée) : la carte de
 * l'annonce, la carte proposée, et si l'offre attend encore une réponse.
 */
export async function listingOfferNotices(offerIds: readonly string[], locale: string, now = new Date()) {
  if (offerIds.length === 0) return new Map<string, { pending: boolean; own: CardView; offered: CardView }>();
  const rows = await prisma.listingOffer.findMany({
    where: { id: { in: [...offerIds] } },
    select: { id: true, status: true, cardId: true, listing: { select: { status: true, expiresAt: true, cardId: true } } },
  });
  const views = await cardViews(rows.flatMap((r) => [r.cardId, r.listing.cardId]), locale);
  const out = new Map<string, { pending: boolean; own: CardView; offered: CardView }>();
  for (const r of rows) {
    const own = views.get(r.listing.cardId);
    const offered = views.get(r.cardId);
    if (!own || !offered) continue;
    out.set(r.id, { pending: r.status === "PENDING" && r.listing.status === "OPEN" && r.listing.expiresAt > now, own, offered });
  }
  return out;
}
