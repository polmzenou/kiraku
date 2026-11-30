// Types de boosters en base : lecture validée, pools filtrés et seed. Volontairement sans
// "server-only" ni server/db.ts : le client Prisma est injecté (serveur, scripts, tests).
import type { BoosterType as BoosterTypeRow, PrismaClient, Prisma } from "@/generated/prisma/client";
import { groupByRarity, poolCounts, type CardPool } from "@/lib/boosters/draw";
import { admitsRarity, parseRateOverrides, type RateOverrides } from "@/lib/boosters/events";
import { filterPool, followsBase, isDynamicFilter, parsePoolFilter, type FilterContext, type PoolCandidate } from "@/lib/boosters/pool-filter";
import { isPoolStale } from "@/lib/boosters/pool-freshness";
import {
  BOOSTER_FAMILIES,
  includesCustomByDefault,
  isRarity,
  parseLocalized,
  parseTheme,
  type BoosterFamily,
  type BoosterTypeView,
} from "@/lib/boosters/types";
import type { Rarity } from "@/lib/catalog/rarity";
import type { BoosterSeed } from "@/prisma/seed/booster-types";

type Db = Pick<PrismaClient, "boosterType" | "card" | "$executeRaw"> | Pick<Prisma.TransactionClient, "boosterType" | "card" | "$executeRaw">;

/** Ligne BoosterType → vue validée (thème, noms et filtre contrôlés par Zod). */
export function toBoosterTypeView(row: Omit<BoosterTypeRow, "poolCardIds">): BoosterTypeView {
  const family = (BOOSTER_FAMILIES as readonly string[]).includes(row.family) ? (row.family as BoosterFamily) : "special";
  return {
    id: row.id,
    slug: row.slug,
    kind: row.kind,
    family,
    sortOrder: row.sortOrder,
    name: parseLocalized(row.name, row.slug),
    tagline: parseLocalized(row.tagline),
    emblem: row.emblem,
    shape: row.shape,
    theme: parseTheme(row.theme),
    filter: parsePoolFilter(row.filter),
    slotFloors: row.slotFloors.filter(isRarity),
    usesFreeStock: row.usesFreeStock,
    priceZeni: row.priceZeni,
    countsForPity: row.countsForPity,
    resetsPity: row.resetsPity,
    bonusEligible: row.bonusEligible,
    rateBoost: row.rateBoost,
    rateBoostFrom: row.rateBoostFrom !== null && isRarity(row.rateBoostFrom) ? row.rateBoostFrom : null,
    guaranteed: row.kind === "GUARANTEED" && row.guaranteed !== null && isRarity(row.guaranteed) ? row.guaranteed : null,
    rateOverrides: parseRateOverrides(row.rateOverrides),
    featuredCardIds: row.featuredCardIds,
    featuredRate: row.featuredRate,
    featuredPity: row.featuredPity,
    focusSeriesIds: row.focusSeriesIds,
    focusCardIds: row.focusCardIds,
    includeCustom: row.includeCustom,
    minPoolSize: row.minPoolSize,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    active: row.active,
    activatedAt: row.activatedAt,
  };
}

/** Toutes les cartes classées avec les champs de filtre de leur œuvre principale (rang croissant). */
export async function loadCandidates(db: Pick<PrismaClient, "card">): Promise<PoolCandidate[]> {
  const rows = await db.card.findMany({
    where: { status: "PUBLISHED", dropWeight: { gt: 0 } },
    orderBy: { rank: "asc" },
    select: {
      id: true,
      anilistId: true,
      origin: true,
      boosterIds: true,
      variantOfId: true,
      boosterExclusive: true,
      rarity: true,
      gender: true,
      role: true,
      birthMonth: true,
      birthDay: true,
      series: {
        select: { anilistId: true, type: true, genres: true, tags: true, year: true, season: true, seasonYear: true, studio: true },
      },
    },
  });
  return rows.map((c) => ({
    id: c.id,
    origin: c.origin,
    boosterIds: c.boosterIds,
    variantOfId: c.variantOfId,
    boosterExclusive: c.boosterExclusive,
    anilistId: c.anilistId,
    rarity: c.rarity as Rarity,
    gender: c.gender,
    role: c.role,
    birthMonth: c.birthMonth,
    birthDay: c.birthDay,
    seriesAnilistId: c.series.anilistId,
    mediaType: c.series.type,
    genres: c.series.genres,
    tags: c.series.tags,
    year: c.series.year,
    season: c.series.season,
    seasonYear: c.series.seasonYear,
    studio: c.series.studio,
  }));
}

/**
 * Création originale admise d'office par un type qui inclut les créations : toute création sauf une
 * variante exclusive, réservée aux types cochés sur sa fiche. Elle doit encore passer le filtre.
 */
export function autoCustom(card: Pick<PoolCandidate, "origin" | "boosterExclusive">, type: Pick<BoosterTypeView, "includeCustom">): boolean {
  return card.origin === "CUSTOM" && type.includeCustom && !card.boosterExclusive;
}

/**
 * Cartes du pool d'un type : celles qui passent le filtre (créations originales comprises si le type les
 * inclut d'office), les créations cochées pour ce type, les variantes (AR, Gold) dont la carte de base est
 * dans le pool (sauf variante exclusive), plus les vedettes d'une bannière (toujours tirables, même hors
 * filtre). Un filtre invalide donne un pool vide. Une carte d'événement (Noël, Halloween, Pâques) n'entre par
 * aucune de ces voies dans un type qui ne donne pas de poids propre à sa rareté.
 */
export function computePoolCards(
  type: Pick<BoosterTypeView, "filter" | "featuredCardIds" | "includeCustom"> & { id?: string; rateOverrides?: RateOverrides },
  all: readonly PoolCandidate[],
  ctx: FilterContext,
): PoolCandidate[] {
  if (!type.filter) return [];
  const candidates = all.filter((c) => admitsRarity(c.rarity, type.rateOverrides));
  const ticked = (c: PoolCandidate) => Boolean(type.id && c.boosterIds?.includes(type.id));
  const filtered = filterPool(candidates.filter((c) => c.origin !== "CUSTOM" || autoCustom(c, type)), type.filter, ctx);
  const passed = new Set(filtered.map((c) => c.id));
  const chosen = candidates.filter((c) => c.origin === "CUSTOM" && ticked(c) && !passed.has(c.id));
  const base = [...filtered, ...chosen];
  // Une variante suit sa carte de base : pas besoin de la cocher dans chaque nouveau booster
  const inBase = new Set(base.map((c) => c.id));
  const followers = candidates.filter((c) => followsBase(c, (id) => inBase.has(id)) && !inBase.has(c.id));
  const kept = [...base, ...followers];
  if (type.featuredCardIds.length === 0) return kept;
  const ids = new Set(kept.map((c) => c.id));
  const featured = new Set(type.featuredCardIds);
  return [...kept, ...candidates.filter((c) => featured.has(c.id) && !ids.has(c.id) && (c.origin !== "CUSTOM" || autoCustom(c, type) || ticked(c)))];
}

/** Focus série : cartes du pool qui appartiennent aux œuvres mises en avant (ordre du pool). */
export function focusCards(cards: readonly Pick<PoolCandidate, "id" | "seriesAnilistId">[], focusSeriesIds: readonly number[]): string[] {
  if (focusSeriesIds.length === 0) return [];
  const wanted = new Set(focusSeriesIds);
  return cards.filter((c) => c.seriesAnilistId !== null && wanted.has(c.seriesAnilistId)).map((c) => c.id);
}

export function computePool(
  type: Pick<BoosterTypeView, "filter" | "featuredCardIds" | "includeCustom"> & { id?: string; rateOverrides?: RateOverrides },
  candidates: readonly PoolCandidate[],
  ctx: FilterContext,
): CardPool {
  return groupByRarity(computePoolCards(type, candidates, ctx));
}

export type PoolReport = { slug: string; size: number; counts: Record<Rarity, number> };

/**
 * Recalcule et enregistre le pool de chaque type (ou des slugs donnés). Avec `onlyStale`, seuls les
 * pools périmés sont refaits, et le catalogue n'est pas lu s'il n'y en a aucun. `candidates` : catalogue
 * déjà chargé par l'appelant (loadCandidates), à jour, pour ne pas le relire.
 */
export async function recomputeBoosterPools(
  db: Db,
  ctx: FilterContext,
  opts: { slugs?: string[]; now?: Date; onlyStale?: { catalogVersion: number; timeZone: string }; candidates?: readonly PoolCandidate[] } = {},
): Promise<PoolReport[]> {
  const now = opts.now ?? new Date();
  // Requêtes l'une après l'autre : `db` peut être une transaction, qui n'a qu'une connexion.
  const all = await db.boosterType.findMany({ where: opts.slugs ? { slug: { in: opts.slugs } } : undefined, omit: { poolCardIds: true } });
  const stale = opts.onlyStale;
  const rows = stale
    ? all.filter((row) => {
        const view = toBoosterTypeView(row);
        const dynamic = view.filter !== null && isDynamicFilter(view.filter);
        return isPoolStale({ poolComputedAt: row.poolComputedAt, updatedAt: row.updatedAt, dynamic }, stale.catalogVersion, now, stale.timeZone);
      })
    : all;
  if (rows.length === 0) return [];
  const candidates = opts.candidates ?? (await loadCandidates(db));
  const reports: PoolReport[] = [];
  for (const row of rows) {
    const view = toBoosterTypeView(row);
    const cards = computePoolCards(view, candidates, ctx);
    const counts = poolCounts(groupByRarity(cards));
    const ids = cards.map((c) => c.id);
    const focus = focusCards(cards, view.focusSeriesIds);
    // Pool inchangé (le cas courant d'une retouche du catalogue) : seule la date du calcul avance. Le tableau
    // (~250 Ko par type) n'est ni réécrit ni renvoyé, et updatedAt ne bouge pas (types gardés en cache).
    const unchanged = await db.$executeRaw`
      UPDATE "BoosterType" SET "poolComputedAt" = ${now}
      WHERE id = ${row.id} AND "poolCardIds" = ${ids}::text[] AND "focusCardIds" = ${focus}::text[]`;
    if (unchanged === 0) {
      await db.boosterType.update({
        where: { id: row.id },
        select: { id: true },
        // updatedAt explicite : sinon Prisma le pose un instant après poolComputedAt, et le pool
        // paraîtrait toujours plus ancien que son type.
        data: { poolCardIds: ids, poolCounts: counts, focusCardIds: focus, poolComputedAt: now, updatedAt: now },
      });
    }
    reports.push({ slug: row.slug, size: cards.length, counts });
  }
  return reports;
}

/**
 * Charge les boosters de départ : crée ceux qui manquent ; un type déjà en base n'est réécrit
 * qu'avec `force` (sinon les réglages faits dans l'admin seraient perdus).
 */
export async function upsertBoosterSeeds(
  db: Pick<PrismaClient, "boosterType">,
  seeds: readonly BoosterSeed[],
  opts: { force?: boolean; slugs?: readonly string[] } = {},
): Promise<{ created: string[]; updated: string[]; kept: string[] }> {
  const existing = new Set((await db.boosterType.findMany({ select: { slug: true } })).map((r) => r.slug));
  const order = new Map<string, number>();
  const result = { created: [] as string[], updated: [] as string[], kept: [] as string[] };

  for (const seed of seeds) {
    const sortOrder = order.get(seed.family) ?? 0;
    order.set(seed.family, sortOrder + 1);
    if (opts.slugs && !opts.slugs.includes(seed.slug)) continue;
    const data = {
      kind: seed.kind,
      family: seed.family,
      sortOrder,
      name: seed.name,
      tagline: seed.tagline,
      emblem: seed.emblem,
      shape: seed.shape ?? "SACHET",
      theme: seed.theme,
      filter: seed.filter ?? {},
      slotFloors: seed.slotFloors ?? [],
      usesFreeStock: seed.usesFreeStock ?? true,
      priceZeni: seed.priceZeni ?? null,
      countsForPity: seed.countsForPity ?? true,
      resetsPity: seed.resetsPity ?? true,
      bonusEligible: seed.bonusEligible ?? true,
      includeCustom: includesCustomByDefault(seed.kind),
      rateBoost: seed.rateBoost ?? 10_000,
      rateBoostFrom: seed.rateBoostFrom ?? null,
      guaranteed: seed.guaranteed ?? null,
      minPoolSize: seed.minPoolSize ?? null,
      active: seed.active ?? true,
      // Champs des sachets de fête, écrits seulement quand la graine les donne : un --force ne remet pas à zéro la
      // pitié ou les dates réglées dans l'admin d'une autre bannière
      ...(seed.rateOverrides !== undefined && { rateOverrides: seed.rateOverrides }),
      ...(seed.featuredPity !== undefined && { featuredPity: seed.featuredPity }),
      ...(seed.featuredRate !== undefined && { featuredRate: seed.featuredRate }),
      ...(seed.startsAt !== undefined && { startsAt: seed.startsAt }),
      ...(seed.endsAt !== undefined && { endsAt: seed.endsAt }),
    };
    if (!existing.has(seed.slug)) {
      await db.boosterType.create({ data: { slug: seed.slug, ...data }, select: { id: true } });
      result.created.push(seed.slug);
    } else if (opts.force) {
      await db.boosterType.update({ where: { slug: seed.slug }, data, select: { id: true } });
      result.updated.push(seed.slug);
    } else {
      result.kept.push(seed.slug);
    }
  }
  return result;
}
