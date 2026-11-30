// Vitrine libre : modération des étiquettes de texte saisies par les joueurs (/admin/vitrines/textes). Le client Prisma
// est injecté (serveur ou test sur base réelle).
// Liste : les étiquettes les plus récentes d'abord (date de leur texte, index partiel de la migration), avec leur auteur,
// leur vitrine et « publique » quand elle est la vitrine principale du joueur (la seule que voient les autres).
// Retrait : sous le verrou de la ligne User du joueur, le même que toute écriture de ses vitrines (le compositeur ne
// réécrit pas l'ornement en même temps) ; la vitrine change de version (un compositeur ouvert tombe sur le conflit), la
// même étiquette quitte ses inscriptions à l'event et l'action s'inscrit au journal admin.
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { withoutEntryLabel } from "@/lib/event/showcase";
import { writeAdminLog } from "../admin/log";
import { bumpVersion } from "./core";

export type ShowcaseText = {
  id: string;
  text: string;
  style: string;
  /** Date du texte : sa pose ou sa dernière retouche. */
  textAt: Date;
  showcase: { id: string; name: string | null; main: boolean };
  author: { id: string; username: string; image: string | null; bannedAt: Date | null };
};

type TextRow = {
  id: string;
  text: string;
  style: string;
  textAt: Date;
  showcaseId: string;
  showcaseName: string | null;
  main: boolean;
  userId: string;
  username: string;
  image: string | null;
  bannedAt: Date | null;
};

/**
 * Page `page` (0-basée) des étiquettes, de la plus récente à la plus ancienne. Le genre est écrit en clair dans la
 * requête (pas en paramètre) : le planificateur reconnaît le prédicat de l'index partiel des textes. Vitrine
 * principale : la première du joueur, dans l'ordre de son profil (rang, puis création).
 */
export async function listShowcaseTextsWith(db: PrismaClient, { page, pageSize }: { page: number; pageSize: number }): Promise<{ items: ShowcaseText[]; hasMore: boolean }> {
  const rows = await db.$queryRaw<TextRow[]>`
    SELECT o."id", o."text", o."style", o."textAt", o."showcaseId", s."name" AS "showcaseName",
      s."id" = (
        SELECT m."id" FROM "Showcase" m WHERE m."userId" = s."userId" ORDER BY m."sortOrder" ASC, m."createdAt" ASC LIMIT 1
      ) AS "main",
      u."id" AS "userId", u."username", u."image", u."bannedAt"
    FROM "ShowcaseOrnament" o
    JOIN "Showcase" s ON s."id" = o."showcaseId"
    JOIN "User" u ON u."id" = s."userId"
    WHERE o."kind" = 'TEXT'
    ORDER BY o."textAt" DESC, o."id" ASC
    LIMIT ${pageSize + 1} OFFSET ${page * pageSize}`;
  const items = rows.slice(0, pageSize).map((r) => ({
    id: r.id,
    text: r.text,
    style: r.style,
    textAt: r.textAt,
    showcase: { id: r.showcaseId, name: r.showcaseName, main: r.main === true },
    author: { id: r.userId, username: r.username, image: r.image, bannedAt: r.bannedAt },
  }));
  return { items, hasMore: rows.length > pageSize };
}

export type ShowcaseModerationCode = "NOT_FOUND" | "CHANGED";

export class ShowcaseModerationError extends Error {
  constructor(readonly code: ShowcaseModerationCode) {
    super(code);
  }
}

/** Ce qu'un retrait a changé : version de la vitrine, inscriptions à l'event retouchées. */
export type TextRemoval = { userId: string; showcaseId: string; version: number; entries: number };

/**
 * Retire une étiquette de texte, dans une transaction : l'ornement supprimé, la version de sa vitrine relevée, la même
 * étiquette (même id, ou même texte) retirée des compositions engagées à l'event par le joueur, et une ligne
 * SHOWCASE_ORNAMENT_REMOVE au journal (le texte dans `before`, effacé à l'anonymisation du joueur). Joueur banni
 * compris. NOT_FOUND si l'étiquette n'existe plus (le joueur l'a retirée, ou un autre membre de l'équipe) ; CHANGED si
 * son texte n'est plus `expectedText`, celui que l'équipe a lu (le joueur l'a retouché entre-temps).
 */
export async function removeShowcaseTextWith(
  db: PrismaClient,
  { adminId, ornamentId, expectedText }: { adminId: string; ornamentId: string; expectedText: string },
): Promise<TextRemoval> {
  return db.$transaction(async (tx) => {
    // Auteur d'abord, sans verrou : sa ligne User se verrouille avant l'ornement, dans l'ordre des autres écritures
    const found = await tx.showcaseOrnament.findUnique({ where: { id: ornamentId }, select: { showcase: { select: { userId: true } } } });
    if (!found) throw new ShowcaseModerationError("NOT_FOUND");
    const userId = found.showcase.userId;
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;

    // Relu sous le verrou : le compositeur a pu le retirer entre-temps, ou changer son texte
    const ornament = await tx.showcaseOrnament.findUnique({
      where: { id: ornamentId },
      select: { id: true, kind: true, style: true, text: true, showcaseId: true, showcase: { select: { userId: true } } },
    });
    if (!ornament || ornament.kind !== "TEXT" || ornament.text === null || ornament.showcase.userId !== userId) {
      throw new ShowcaseModerationError("NOT_FOUND");
    }
    if (ornament.text !== expectedText) throw new ShowcaseModerationError("CHANGED");
    await tx.showcaseOrnament.delete({ where: { id: ornament.id } });
    const version = await bumpVersion(tx, ornament.showcaseId);

    // Inscriptions de l'event du joueur (toutes éditions) : la composition photographiée perd la même étiquette
    const label = { id: ornament.id, text: ornament.text };
    const entries = await tx.showcaseEventEntry.findMany({ where: { userId, composition: { not: Prisma.DbNull } }, select: { id: true, composition: true } });
    let touched = 0;
    for (const entry of entries) {
      const next = withoutEntryLabel(entry.composition, label);
      if (!next) continue;
      await tx.showcaseEventEntry.update({ where: { id: entry.id }, data: { composition: next.value as Prisma.InputJsonObject } });
      touched += 1;
    }

    await writeAdminLog(tx, {
      adminId,
      action: "SHOWCASE_ORNAMENT_REMOVE",
      targetType: "ShowcaseOrnament",
      targetId: ornament.id,
      before: { userId, showcaseId: ornament.showcaseId, style: ornament.style, text: ornament.text },
      after: { version, entries: touched },
    });
    return { userId, showcaseId: ornament.showcaseId, version, entries: touched };
  });
}
