import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { ALBUM_PAGE_SIZE, likePattern, type Album, type AlbumPage, type AlbumParams } from "@/lib/collection/albums";
import { seriesTitle } from "@/lib/catalog/display";
import { spoilerKeyOf } from "@/lib/spoiler";
import { prisma } from "../db";

type AlbumRow = {
  id: string;
  titleRomaji: string;
  titleEnglish: string | null;
  universeId: string | null;
  cover: string | null;
  coverSpoiler: boolean | null;
  owned: number;
  total: number;
  fullCount: number;
  byRarity: Album["byRarity"];
};

/**
 * Cartes d'un joueur qui comptent dans ses albums : celles qu'il possède, plus celles qu'il possédait lors d'un passage
 * (`Discovery.albumAt`, posé par le passage). Une carte possédée au moment d'un passage reste dans son album pour de
 * bon, même recyclée. Ensemble sans doublon (UNION), à placer dans un `WITH`.
 */
export function albumOwnedSql(userId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT "cardId" FROM "UserCard" WHERE "ownerId" = ${userId}
    UNION
    SELECT "cardId" FROM "Discovery" WHERE "userId" = ${userId} AND "albumAt" IS NOT NULL`;
}

/**
 * Albums de la collection : une ligne par série du catalogue (cartes classées), avec le total et
 * les cartes distinctes de l'album par rareté (albumOwnedSql). Couverture : la meilleure carte réellement
 * possédée, sinon la meilleure carte de l'album (gardée d'un passage), sinon la plus populaire de la série.
 */
export async function getAlbumPage(ownerId: string, params: AlbumParams, offset: number, locale: string): Promise<AlbumPage> {
  const search = params.q
    ? Prisma.sql`AND (s."titleRomaji" ILIKE ${likePattern(params.q)} OR s."titleEnglish" ILIKE ${likePattern(params.q)})`
    : Prisma.empty;
  const started = params.all ? Prisma.empty : Prisma.sql`HAVING COUNT(o."cardId") > 0`;
  const title = locale === "en" ? Prisma.sql`COALESCE(s."titleEnglish", s."titleRomaji")` : Prisma.sql`s."titleRomaji"`;
  const order =
    params.sort === "az"
      ? Prisma.sql`ORDER BY ${title} ASC`
      : params.sort === "progress"
        ? Prisma.sql`ORDER BY COUNT(o."cardId")::float / COUNT(*) DESC, COUNT(o."cardId") DESC, ${title} ASC`
        : Prisma.sql`ORDER BY COUNT(o."cardId") DESC, COUNT(*) DESC, ${title} ASC`;

  const rows = await prisma.$queryRaw<AlbumRow[]>`
    WITH owned AS (${albumOwnedSql(ownerId)}),
    -- Cartes réellement possédées : la couverture en vient d'abord
    held AS (SELECT DISTINCT "cardId" FROM "UserCard" WHERE "ownerId" = ${ownerId})
    SELECT s.id, s."titleRomaji", s."titleEnglish", s."universeId",
      COALESCE(
        (array_agg(c."imageUrl" ORDER BY rd."sortOrder" DESC, c.rank ASC, c.id) FILTER (WHERE h."cardId" IS NOT NULL))[1],
        (array_agg(c."imageUrl" ORDER BY rd."sortOrder" DESC, c.rank ASC, c.id) FILTER (WHERE o."cardId" IS NOT NULL))[1],
        (array_agg(c."imageUrl" ORDER BY c.rank ASC, c.id))[1]
      ) AS cover,
      -- Même carte que la couverture (mêmes tris, départagés par l'id) : illustration floutée en mode spoiler
      COALESCE(
        (array_agg(c.spoiler ORDER BY rd."sortOrder" DESC, c.rank ASC, c.id) FILTER (WHERE h."cardId" IS NOT NULL))[1],
        (array_agg(c.spoiler ORDER BY rd."sortOrder" DESC, c.rank ASC, c.id) FILTER (WHERE o."cardId" IS NOT NULL))[1],
        (array_agg(c.spoiler ORDER BY c.rank ASC, c.id))[1]
      ) AS "coverSpoiler",
      COUNT(o."cardId")::int AS owned,
      COUNT(*)::int AS total,
      (COUNT(*) OVER ())::int AS "fullCount",
      (SELECT jsonb_object_agg(x.rarity, jsonb_build_object('owned', x.owned, 'total', x.total)) FROM (
        SELECT c2."rarityKey" AS rarity, COUNT(*)::int AS total, COUNT(o2."cardId")::int AS owned
        FROM "Card" c2 LEFT JOIN owned o2 ON o2."cardId" = c2.id
        JOIN "RarityDefinition" rd2 ON rd2.key = c2."rarityKey"
        WHERE c2."seriesId" = s.id AND c2.status = 'PUBLISHED'
        GROUP BY c2."rarityKey", rd2."sortOrder" ORDER BY rd2."sortOrder", c2."rarityKey"
      ) x) AS "byRarity"
    FROM "Card" c
    JOIN "Series" s ON s.id = c."seriesId"
    JOIN "RarityDefinition" rd ON rd.key = c."rarityKey"
    LEFT JOIN owned o ON o."cardId" = c.id
    LEFT JOIN held h ON h."cardId" = c.id
    WHERE c.status = 'PUBLISHED' ${search}
    GROUP BY s.id
    ${started}
    ${order}
    LIMIT ${ALBUM_PAGE_SIZE} OFFSET ${offset}`;

  const items: Album[] = rows.map((r) => ({
    seriesId: r.id,
    title: seriesTitle(r, locale),
    cover: r.cover,
    coverSpoiler: r.coverSpoiler === true,
    // Album = une série : la clé d'univers de la couverture est celle de la série (mode spoiler)
    coverSpoilerKey: r.coverSpoiler === true ? spoilerKeyOf({ id: r.id, universeId: r.universeId }) : null,
    owned: r.owned,
    total: r.total,
    byRarity: r.byRarity,
  }));
  const total = rows[0]?.fullCount ?? 0;
  const next = offset + items.length;
  return { items, total, nextOffset: items.length === ALBUM_PAGE_SIZE && next < total ? next : null };
}
