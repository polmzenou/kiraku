// Parrain attribué par l'équipe (ADMIN ou DEV) : le recours quand un joueur n'a pas pu saisir de code (compte inscrit
// depuis plus de referral.attachWindowDays jours, lien oublié) ou quand il faut corriger un rattachement. L'équipe
// décide : la fenêtre de saisie, le plafond mensuel, les blocages et les empreintes déjà vues ne s'appliquent pas (une
// empreinte déjà vue est seulement notée au journal). Restent refusés : soi-même, un invité, un parrain banni ou gelé,
// et un cycle (le filleul dans la lignée de son futur parrain, même lointaine).
//   - Sans parrainage : un parrainage v2 démarre à l'instant de l'attribution, comme un rattachement (étapes comptées
//     depuis maintenant, grand-parrain et Ennichi figés).
//   - Avec un parrainage : il change de parrain et garde ses étapes. Ce qui a été versé à l'ancien parrain lui reste ;
//     les index uniques des versements (une étape, un grand-parrain par parrainage) empêchent tout second versement.
// Client injecté : serveur ou tests sur base.
import type { PrismaClient } from "@/generated/prisma/client";
import { isFrozen } from "@/lib/account/deletion";
import { canManageReferrals } from "@/lib/admin/roles";
import { snowflakeDate } from "@/lib/discord/snowflake";
import { writeAdminLog } from "../admin/log";
import { lockPlayers } from "../social/lock";
import { fingerprintTaken, recordFingerprints, userFingerprints } from "./fingerprint";

export type AssignSponsorErrorCode =
  | "FORBIDDEN"
  | "DISABLED"
  | "NOT_FOUND"
  | "SELF"
  | "GUEST"
  | "SPONSOR_UNAVAILABLE"
  | "CYCLE"
  | "SAME_SPONSOR"
  | "REVOKED";

export class AssignSponsorError extends Error {
  constructor(readonly code: AssignSponsorErrorCode) {
    super(code);
    this.name = "AssignSponsorError";
  }
}

export type AssignSponsorInput = {
  staffId: string;
  refereeId: string;
  sponsorId: string;
  reason: string;
  now: Date;
  /** referral.v2.enabled : l'attribution crée ou modifie un parrainage v2. */
  enabled: boolean;
  /** Ennichi en cours : édition et multiplicateur figés sur un parrainage créé pendant la fête. */
  ennichiEdition: number | null;
  ennichiMultiplier: number | null;
  fingerprintKey: Buffer;
};

export type AssignSponsorResult = {
  referralId: string;
  created: boolean;
  previousSponsorId: string | null;
};

const TX = { maxWait: 10_000, timeout: 20_000 };

export async function assignSponsorWith(db: PrismaClient, input: AssignSponsorInput): Promise<AssignSponsorResult> {
  if (!input.enabled) throw new AssignSponsorError("DISABLED");
  if (input.refereeId === input.sponsorId) throw new AssignSponsorError("SELF");

  return db.$transaction(async (tx) => {
    const players = await lockPlayers(tx, [input.staffId, input.refereeId, input.sponsorId]);
    // Le rôle est revérifié sous verrou : une session ouverte ne garde pas des droits retirés
    const staff = await tx.user.findUnique({ where: { id: input.staffId }, select: { role: true, bannedAt: true } });
    if (!staff || staff.bannedAt || !canManageReferrals(staff.role)) throw new AssignSponsorError("FORBIDDEN");
    const referee = players.get(input.refereeId);
    const sponsor = players.get(input.sponsorId);
    if (!referee || !sponsor) throw new AssignSponsorError("NOT_FOUND");
    if (referee.isGuest || sponsor.isGuest) throw new AssignSponsorError("GUEST");

    const [sponsorAccount, existing, cycle, prints, discord] = await Promise.all([
      tx.user.findUnique({ where: { id: sponsor.id }, select: { referredById: true, deletionRequestedAt: true, anonymizedAt: true } }),
      tx.referral.findUnique({ where: { refereeId: referee.id }, select: { id: true, referrerId: true, revokedAt: true, status: true } }),
      // Le filleul est-il déjà dans la lignée des parrains du futur parrain ? (cycle A → B → … → A, même lointain)
      tx.$queryRaw<{ found: boolean }[]>`
        WITH RECURSIVE chain(id, depth) AS (
          SELECT "referredById", 1 FROM "User" WHERE id = ${sponsor.id}
          UNION ALL
          SELECT u."referredById", c.depth + 1 FROM "User" u JOIN chain c ON u.id = c.id WHERE c.id IS NOT NULL AND c.depth < 64
        )
        SELECT EXISTS (SELECT 1 FROM chain WHERE id = ${referee.id}) AS found`,
      userFingerprints(tx, referee.id, input.fingerprintKey),
      tx.account.findFirst({ where: { userId: referee.id, provider: "discord" }, select: { providerAccountId: true } }),
    ]);
    if (!sponsorAccount || sponsor.bannedAt || isFrozen(sponsorAccount)) throw new AssignSponsorError("SPONSOR_UNAVAILABLE");
    if (cycle[0]?.found) throw new AssignSponsorError("CYCLE");

    if (existing) {
      if (existing.revokedAt || existing.status === "REVOKED") throw new AssignSponsorError("REVOKED");
      if (existing.referrerId === sponsor.id) throw new AssignSponsorError("SAME_SPONSOR");
      await tx.referral.update({
        where: { id: existing.id },
        data: { referrerId: sponsor.id, grandReferrerId: sponsorAccount.referredById },
        select: { id: true },
      });
      await tx.user.update({ where: { id: referee.id }, data: { referredById: sponsor.id }, select: { id: true } });
      await writeAdminLog(tx, {
        adminId: input.staffId,
        action: "REFERRAL_SPONSOR_ASSIGN",
        targetType: "User",
        targetId: referee.id,
        before: { sponsorId: existing.referrerId, referralId: existing.id },
        after: { sponsorId: sponsor.id, referralId: existing.id, reason: input.reason, created: false },
      });
      return { referralId: existing.id, created: false, previousSponsorId: existing.referrerId };
    }

    const previous = await tx.user.findUnique({ where: { id: referee.id }, select: { referredById: true } });
    const fingerprintReused = await fingerprintTaken(tx, prints);
    const referral = await tx.referral.create({
      data: {
        referrerId: sponsor.id,
        refereeId: referee.id,
        createdAt: input.now,
        version: 2,
        grandReferrerId: sponsorAccount.referredById,
        ennichiEdition: input.ennichiEdition,
        ennichiMultiplier: input.ennichiEdition !== null ? Math.min(10, Math.max(1, input.ennichiMultiplier ?? 1)) : null,
        discordCreatedAt: discord ? snowflakeDate(discord.providerAccountId) : null,
      },
      select: { id: true },
    });
    await tx.user.update({ where: { id: referee.id }, data: { referredById: sponsor.id, referredAt: input.now }, select: { id: true } });
    // Une empreinte déjà connue reste à son parrainage d'origine (ON CONFLICT DO NOTHING)
    await recordFingerprints(tx, prints, referral.id);
    await writeAdminLog(tx, {
      adminId: input.staffId,
      action: "REFERRAL_SPONSOR_ASSIGN",
      targetType: "User",
      targetId: referee.id,
      before: { sponsorId: previous?.referredById ?? null, referralId: null },
      after: { sponsorId: sponsor.id, referralId: referral.id, reason: input.reason, created: true, fingerprintReused },
    });
    return { referralId: referral.id, created: true, previousSponsorId: previous?.referredById ?? null };
  }, TX);
}
