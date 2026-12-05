import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import type { Prisma } from "@/generated/prisma/client";
import { countByRarity, type Rarity } from "@/lib/catalog/rarity";
import { publishedFromCounts, revealedRarities } from "@/lib/catalog/visible-rarities";
import { seriesTitle } from "@/lib/catalog/display";
import type { WikiCatalogParams, WikiFilterOptions } from "@/lib/catalog/wiki-params";
import type { CatalogSearchIndex } from "@/lib/catalog/wiki-state";
import { spoilerKeyOf } from "@/lib/spoiler";
import { getRarities } from "./rarities";
import { readCatalogVersion } from "./version";
import { prisma } from "../db";

// Lectures du catalogue pour le wiki. La CSP à nonce rend les pages dynamiques : on met en cache
// les données. La clé de cache contient la version du catalogue (fin du dernier import finalisé) :
// l'admin invalide CATALOG_TAG tout de suite, un import lancé hors de Next (script) est visible
// en une minute au plus. Les données ne changent qu'avec la version : l'expiration d'un jour
// ne sert qu'à purger les clés ouvertes (recherches, listes d'ids).
export const CATALOG_TAG = "catalog";
const cacheOptions = { tags: [CATALOG_TAG], revalidate: 86_400 };

const loadCatalogVersion = unstable_cache(() => readCatalogVersion(prisma), ["catalog-version"], { tags: [CATALOG_TAG], revalidate: 60 });

/** Version du catalogue : relue au plus une fois par minute, partagée par toute la page. */
export const getCatalogVersion = cache((): Promise<number> => loadCatalogVersion());

const summarySelect = {
  anilistId: true,
  publicId: true,
  status: true,
  appearance: true,
  name: true,
  nameNative: true,
  imageUrl: true,
  rank: true,
  rarity: true,
  power: true,
  ki: true,
  formName: true,
  spoiler: true,
  seriesId: true,
  series: { select: { titleRomaji: true, titleEnglish: true, universeId: true } },
} satisfies Prisma.CardSelect;

type SummaryRow = Prisma.CardGetPayload<{ select: typeof summarySelect }>;
export type CatalogCardSummary = Omit<SummaryRow, "anilistId"> & { anilistId: number; sourceAnilistId: number | null; spoilerKey: string | null };
// Preserve the numeric public view contract used by existing collection clients.
// Clé d'univers d'une carte spoil (mode spoiler) : donnée publique, identique pour tous dans les caches partagés.
function publicCard<T extends { anilistId: number | null; publicId: number; spoiler: boolean; seriesId: string; series: { universeId: string | null } }>(row: T) {
  const spoilerKey = row.spoiler ? spoilerKeyOf({ id: row.seriesId, universeId: row.series.universeId }) : null;
  return { ...row, sourceAnilistId: row.anilistId, anilistId: row.publicId, spoilerKey };
}

const detailSelect = {
  ...summarySelect,
  id: true,
  favorites: true,
  description: true,
  role: true,
  seriesId: true,
  series: { select: { titleRomaji: true, titleEnglish: true, titleNative: true, type: true, universeId: true } },
  // Formes liées : la carte de base d'une variante, ou les variantes publiées d'une base.
  variantOf: { select: summarySelect },
  variants: { where: { status: "PUBLISHED" }, orderBy: { publicId: "asc" }, select: summarySelect },
} satisfies Prisma.CardSelect;

export type CatalogCardDetail = Omit<Prisma.CardGetPayload<{ select: typeof detailSelect }>, "anilistId" | "variantOf" | "variants"> & {
  anilistId: number; sourceAnilistId: number | null; spoilerKey: string | null; variantOf: CatalogCardSummary | null; variants: CatalogCardSummary[];
};

// `_version` ne sert qu'à la clé de cache (unstable_cache y inclut les arguments)
const loadStats = unstable_cache(
  async (_version: number) => {
    void _version; // Part of the cache key.
    const groups = await prisma.card.groupBy({
      by: ["rarity"],
      where: { status: "PUBLISHED" },
      _count: { _all: true },
    });
    const byRarity = countByRarity([]);
    for (const g of groups) byRarity[g.rarity as Rarity] = g._count._all;
    for (const key of await getRarities()) byRarity[key] ??= 0;
    const total = Object.values(byRarity).reduce((sum, n) => sum + n, 0);
    return { total, byRarity };
  },
  ["catalog-stats"],
  cacheOptions,
);

const loadCard = unstable_cache(
  async (anilistId: number, _version: number): Promise<CatalogCardDetail | null> => {
    void _version;
    const row = await prisma.card.findUnique({ where: { publicId: anilistId, status: { not: "DRAFT" } }, select: detailSelect });
    if (!row) return null;
    const { variantOf, variants, ...card } = row;
    return { ...publicCard(card), variantOf: variantOf && variantOf.status !== "DRAFT" ? publicCard(variantOf) : null, variants: variants.map(publicCard) };
  },
  ["catalog-card"],
  cacheOptions,
);

const loadSitemapCards = unstable_cache(
  async (_version: number) => {
    void _version;
    const rows = await prisma.card.findMany({
      where: { status: "PUBLISHED" },
      orderBy: { publicId: "asc" },
      select: { publicId: true, updatedAt: true },
    });
    return rows.map((row) => ({ id: row.publicId, updatedAt: row.updatedAt.toISOString() }));
  },
  ["catalog-sitemap"],
  cacheOptions,
);

/** Fiches publiées du wiki pour le sitemap : identifiant public et dernière modification. */
export async function getSitemapCards() {
  return loadSitemapCards(await getCatalogVersion());
}

/** Taille du catalogue actif et nombre de cartes par rareté. */
export async function getCatalogStats() {
  return loadStats(await getCatalogVersion());
}

/**
 * Raretés qui ont au moins une carte publiée, dans l'ordre du registre : seules celles-ci sont proposées dans les
 * filtres par rareté. Même cache que les statistiques (invalidé par chaque écriture du catalogue).
 */
export async function getPublishedRarities(): Promise<string[]> {
  const [{ byRarity }, order] = await Promise.all([getCatalogStats(), getRarities()]);
  return publishedFromCounts(order, byRarity);
}

// Raretés qui ont au moins une carte sortie (publiée ou archivée) : `_version` ne sert qu'à la clé de cache
const loadReleasedRarities = unstable_cache(
  async (_version: number): Promise<string[]> => {
    void _version;
    const groups = await prisma.card.groupBy({ by: ["rarity"], where: { status: { not: "DRAFT" } }, _count: { _all: true } });
    return groups.filter((g) => g._count._all > 0).map((g) => g.rarity);
  },
  ["catalog-released-rarities"],
  cacheOptions,
);

/**
 * Anti-spoil : raretés visibles côté joueur, dans l'ordre du registre (lib/catalog/visible-rarities.ts). Invalidé par
 * chaque écriture du catalogue, comme les statistiques : publier la première carte d'une rareté la révèle.
 */
export async function getRevealedRarities(): Promise<string[]> {
  const [released, order] = await Promise.all([loadReleasedRarities(await getCatalogVersion()), getRarities()]);
  return revealedRarities(order, released);
}

/** Liste de raretés d'un réglage (dons, échanges, ultimes…) réduite aux raretés révélées, pour l'affichage joueur. */
export async function keepRevealed<T extends string>(keys: readonly T[]): Promise<T[]> {
  const revealed = await getRevealedRarities().catch(() => null);
  return revealed ? keys.filter((k) => revealed.includes(k)) : [...keys];
}

/** Fiche d'un personnage, y compris s'il est sorti du catalogue (des joueurs peuvent le posséder). */
export async function getCatalogCard(anilistId: number) {
  return loadCard(anilistId, await getCatalogVersion());
}

// Numeric tuples stay below the 2 MB cache-entry limit even at 50,000 characters.
const loadSearchIndex = unstable_cache(
  async (params: WikiCatalogParams, _version: number): Promise<CatalogSearchIndex> => {
    void _version;
    const { terms, rarities, series, demographic, genre, gender, sort, dir } = params;
    // À rang égal, une variante (Black Edition) passe au-dessus de sa rareté de base, et deux raretés de même
    // rang (AR et VR) restent chacune en bloc au lieu de s'entremêler par numéro, comme dans compareRarities.
    const orderBy: Prisma.CardOrderByWithRelationInput[] = sort === "rarity"
      ? [{ rarityDefinition: { sortOrder: dir } }, { rarityDefinition: { variantRequired: dir } }, { rarity: dir }]
      : [{ [sort === "number" ? "rank" : sort]: dir }];
    // Le rang est unique et départage les égalités pour que la pagination reste stable.
    if (sort !== "number") orderBy.push({ rank: "asc" });
    orderBy.push({ publicId: "asc" });
    const rows = await prisma.card.findMany({
      where: {
        status: "PUBLISHED",
        ...(rarities.length > 0 && { rarity: { in: rarities } }),
        ...(series && { seriesId: series }),
        ...((demographic || genre) && {
          series: {
            ...(demographic && { tags: { has: demographic } }),
            ...(genre && { genres: { has: genre } }),
          },
        }),
        ...(gender && (gender === "unknown" ? { OR: [{ gender: null }, { gender: "" }] } : { gender })),
        AND: terms.map((term) => ({ searchText: { contains: term } })),
      },
      orderBy,
      select: { publicId: true },
    });
    return rows.map((row, index) => [row.publicId, index + 1] as const);
  },
  ["catalog-search-index"],
  cacheOptions,
);

const loadFilterOptions = unstable_cache(
  async (locale: string, _version: number): Promise<WikiFilterOptions> => {
    void _version;
    const rows = await prisma.series.findMany({
      where: { cards: { some: { status: "PUBLISHED" } } },
      select: {
        id: true,
        titleRomaji: true,
        titleEnglish: true,
        genres: true,
        _count: { select: { cards: { where: { status: "PUBLISHED" } } } },
      },
    });
    return {
      series: rows.map((row) => ({ id: row.id, title: seriesTitle(row, locale), cards: row._count.cards }))
        .sort((a, b) => a.title.localeCompare(b.title, locale)),
      genres: [...new Set(rows.flatMap((row) => row.genres))].sort(),
    };
  },
  ["catalog-filter-options"],
  cacheOptions,
);

async function readSummaries(ids: number[]): Promise<CatalogCardSummary[]> {
  return (await prisma.card.findMany({ where: { publicId: { in: ids }, status: { not: "DRAFT" } }, select: summarySelect })).map(publicCard);
}

const loadSummaries = unstable_cache(
  async (ids: number[], _version: number): Promise<CatalogCardSummary[]> => {
    void _version;
    return readSummaries(ids);
  },
  ["catalog-summaries"],
  cacheOptions,
);

const loadRelated = unstable_cache(
  async (seriesId: string, exclude: number, _version: number): Promise<CatalogCardSummary[]> => {
    void _version;
    return (await prisma.card.findMany({
      where: { seriesId, status: "PUBLISHED", publicId: { not: exclude } },
      orderBy: { rank: "asc" },
      take: 6,
      select: summarySelect,
    })).map(publicCard);
  },
  ["catalog-related"],
  cacheOptions,
);

export async function getCatalogSearchIndex({ terms, rarities, series, demographic, genre, gender, sort, dir }: WikiCatalogParams) {
  return loadSearchIndex({ terms, rarities, series, demographic, genre, gender, sort, dir }, await getCatalogVersion());
}

/** Options publiques, limitées aux séries et genres présents dans le catalogue actif. */
export async function getCatalogFilterOptions(locale: string) {
  return loadFilterOptions(locale, await getCatalogVersion());
}

/**
 * Public summaries only; selected IDs may vary, but no collection data is cached. `shared: false` : liste propre à un
 * joueur (filtre « possédées » ou « manquantes » du wiki, tirée de sa collection), lue sans le cache de Next. Sa clé
 * (les ids de sa page) ne servirait qu'à lui : une entrée et un fichier de plus par page vue, jamais relus par un autre,
 * pour une lecture de 48 cartes par leur clé unique.
 */
export async function getCatalogSummaries(ids: readonly number[], { shared = true }: { shared?: boolean } = {}) {
  if (ids.length === 0) return [];
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  const rows = shared ? await loadSummaries(sorted, await getCatalogVersion()) : await readSummaries(sorted);
  const byId = new Map(rows.map((r) => [r.anilistId, r]));
  return ids.flatMap((id) => {
    const card = byId.get(id);
    return card ? [card] : [];
  });
}

export async function getRelatedCatalogCards(seriesId: string, exclude: number) {
  return loadRelated(seriesId, exclude, await getCatalogVersion());
}
