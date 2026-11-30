import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { isFrozen } from "@/lib/account/deletion";
import { profileAccess, type ProfileVisibility } from "@/lib/collection/visibility";

// Image de partage d'une vitrine : qui y a droit. Seule la vitrine principale d'un joueur inscrit, actif (ni banni ni
// compte gelé), au profil public pour un visiteur anonyme, a la sienne. Base passée en paramètre (testé sur une vraie
// base : showcase-access.db.test.ts).

type Db = Pick<PrismaClient, "showcase">;

/** Vitrine dont l'image de partage peut être montrée à tous. */
export type ShareableShowcase = { id: string; ownerId: string; owner: string; name: string | null; theme: string };

/**
 * Vitrine partageable, ou null : inconnue, pas la principale de son joueur (la première dans son ordre), joueur invité,
 * banni, au compte gelé ou au profil qui n'est pas public pour un visiteur anonyme.
 */
export async function readShareableWith(db: Db, showcaseId: string): Promise<ShareableShowcase | null> {
  const row = await db.showcase.findUnique({
    where: { id: showcaseId },
    select: {
      id: true,
      name: true,
      theme: true,
      user: {
        select: {
          id: true,
          username: true,
          isGuest: true,
          bannedAt: true,
          deletionRequestedAt: true,
          anonymizedAt: true,
          profileVisibility: true,
          showCollection: true,
        },
      },
    },
  });
  if (!row) return null;
  const u = row.user;
  if (u.isGuest || u.bannedAt || isFrozen(u)) return null;
  const owner = { id: u.id, profileVisibility: u.profileVisibility as ProfileVisibility, showCollection: u.showCollection, bannedAt: u.bannedAt };
  if (!profileAccess(null, owner, { friends: false }).profile) return null;
  // Même ordre que listShowcases : seule la première vitrine est publique
  const main = await db.showcase.findFirst({ where: { userId: u.id }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true } });
  if (main?.id !== row.id) return null;
  return { id: row.id, ownerId: u.id, owner: u.username, name: row.name, theme: row.theme };
}
