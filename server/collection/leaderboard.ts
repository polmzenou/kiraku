import "server-only";
import { unstable_cache } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { decorFromColumns, type PlayerDecor } from "@/lib/profile/decor";
import { prisma } from "../db";
import { decorColumns, type DecorColumns } from "../profile/decor";
import { withoutBanned } from "../social/banned";

// Classement des collectionneurs : prestige (renaissances), puis cartes uniques possédées (exemplaires en vente
// compris), puis XR uniques (tous les exemplaires comptent : cartes Prestige et gravées comprises). Seuls les profils
// publics de joueurs non bannis et non retirés par l'admin y figurent, moins le malus en cartes uniques posé par
// l'admin (`leaderboardMalus`). Le rôle DEV voit les totaux bruts, sans malus. Le calcul lit les exemplaires de chaque joueur
// classable : on le garde en cache quelques minutes (une entrée par vue).
//
// Cartes distinctes comptées joueur par joueur (sous-requête LATERAL sur l'index ownerId, cardId, déjà trié par
// carte) : plus de COUNT(DISTINCT) groupé par joueur sur toute la table, qui triait chaque fois tous les
// exemplaires avec les colonnes du joueur (des dizaines de Mo, au-delà de work_mem) ; en production, la source la
// plus probable des 10 008 fichiers temporaires (129 Go) relevés du 28/10 au 26/11, et une part des parcours
// complets de UserCard.

export const LEADERBOARD_TAG = "leaderboard";
export const LEADERBOARD_SIZE = 50;

export type Collector = {
  rank: number;
  username: string;
  image: string | null;
  isGuest: boolean;
  uniqueCards: number;
  /** XR distinctes possédées, quel que soit l'exemplaire (ordinaire, Prestige, gravé). */
  xr: number;
  decor: PlayerDecor;
};

const loadTopCollectors = unstable_cache(
  async (raw: boolean): Promise<Collector[]> => {
    const malus = raw ? Prisma.sql`0` : Prisma.sql`u."leaderboardMalus"`;
    const rows = await prisma.$queryRaw<(Omit<Collector, "rank" | "decor"> & DecorColumns)[]>`
      SELECT u."username", u."image", u."isGuest", ${decorColumns},
        GREATEST(t.cards - ${malus}, 0)::int AS "uniqueCards",
        t.xr::int AS "xr"
      FROM "User" u
      CROSS JOIN LATERAL (
        -- XR : liste du catalogue lue une fois pour toute la requête (sous-requête sans corrélation)
        SELECT COUNT(*) AS cards,
          COUNT(*) FILTER (WHERE o."cardId" IN (SELECT x.id FROM "Card" x WHERE x."rarityKey" = 'XR')) AS xr
        FROM (SELECT DISTINCT uc."cardId" FROM "UserCard" uc WHERE uc."ownerId" = u."id") o
      ) t
      WHERE u."bannedAt" IS NULL AND u."leaderboardHiddenAt" IS NULL AND u."profileVisibility" = 'PUBLIC'
        -- Prestige d'abord : un joueur reparti de zéro garde sa place devant ceux qui n'ont jamais renaît
        AND (t.cards > 0 OR u."prestige" > 0)
      ORDER BY u."prestige" DESC, "uniqueCards" DESC, "xr" DESC, u."createdAt" ASC
      LIMIT ${LEADERBOARD_SIZE}`;
    return rows.map(({ frameStyle, nameColor, prestige, ...r }, i) => ({ ...r, rank: i + 1, decor: decorFromColumns({ frameStyle, nameColor, prestige }) }));
  },
  ["top-collectors-v6"],
  { tags: [LEADERBOARD_TAG], revalidate: 300 },
);

/** Les `limit` premiers collectionneurs (50 au plus) ; `raw` : sans les malus de l'admin (rôle DEV). */
export async function getTopCollectors(limit = LEADERBOARD_SIZE, { raw = false }: { raw?: boolean } = {}): Promise<Collector[]> {
  // Un joueur banni depuis le calcul en cache sort tout de suite ; les rangs se resserrent derrière lui
  const shown = await withoutBanned(await loadTopCollectors(raw));
  return shown.slice(0, limit).map((c, i) => ({ ...c, rank: i + 1 }));
}
